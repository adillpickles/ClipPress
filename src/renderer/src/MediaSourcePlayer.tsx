import type { CSSProperties, RefObject, ReactEventHandler, FocusEventHandler } from 'react';
import { useEffect, useRef, useState, useCallback, useMemo, memo } from 'react';
import invariant from 'tiny-invariant';
import debounce from 'lodash/debounce.js';
import { FaVideo } from 'react-icons/fa';

import isDev from './isDev';
import lazyRemote from './lazyRemote';
import type { ChromiumHTMLVideoElement } from './types';
import type { FFprobeStream } from '../../common/ffprobe';
import { getFrameDuration } from './util';
import { normalizeRotation } from './textOverlays';
import type { FfmpegHwAccel } from '../../common/types';
import usePreviewAudioGain from './hooks/usePreviewAudioGain';
import type { PreviewClipVolume } from './hooks/usePreviewAudioGain';

const { createMediaSourceStream } = lazyRemote(() => window.require('@electron/remote').require('./index.js').compatPlayer);


async function startPlayback({ path, slaveVideo, masterVideo, videoStreamIndex, audioStreamIndexes, audioGainByStreamId, seekTo, signal, size, fps, rotate, onCanPlay, onResetNeeded, onWaiting, ffmpegHwaccel }: {
  path: string,
  slaveVideo: ChromiumHTMLVideoElement,
  masterVideo: ChromiumHTMLVideoElement,
  videoStreamIndex?: number | undefined,
  audioStreamIndexes: number[],
  audioGainByStreamId: Record<number, number>,
  seekTo: number,
  signal: AbortSignal,
  size?: number | undefined,
  fps?: number | undefined,
  rotate: number | undefined,
  onCanPlay: () => void,
  onResetNeeded: () => void,
  onWaiting: () => void,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  signal.throwIfAborted();
  let canPlay = false;
  let bufferEndTime: number | undefined;
  let bufferStartTime = seekTo;
  let mediaSourceProcess: ReturnType<typeof createMediaSourceStream> | undefined;
  let interval: NodeJS.Timeout | undefined;
  let interval2: NodeJS.Timeout | undefined;
  let objectUrl: string | undefined;
  let processChunkTimeout: NodeJS.Timeout;

  signal.addEventListener('abort', () => {
    console.log('Cleanup');
    slaveVideo.pause();
    if (interval != null) clearInterval(interval);
    if (interval2 != null) clearInterval(interval2);
    if (processChunkTimeout != null) clearTimeout(processChunkTimeout);
    mediaSourceProcess?.abort();
    if (objectUrl != null) URL.revokeObjectURL(objectUrl);
    slaveVideo.removeAttribute('src');
    slaveVideo.load();
  }, { once: true });

  // See chrome://media-internals

  let streamTimestamp: number | undefined;
  let lastRemoveTimestamp = seekTo;

  const setPlaybackRate = (r: number) => {
    const maxAllowedPlaybackRate = 16; // or else we get an error in Chromium
    const newAdjustedRate = Math.min(maxAllowedPlaybackRate, r * masterVideo.playbackRate);
    if (slaveVideo.playbackRate === newAdjustedRate) {
      return false;
    }

    // eslint-disable-next-line no-param-reassign
    slaveVideo.playbackRate = newAdjustedRate;
    return true;
  };

  // set it a bit faster, so that we don't easily fall behind (better too fast than too slow)
  const setStandardPlaybackRate = () => setPlaybackRate(1.05);

  setStandardPlaybackRate();

  const codecs: string[] = [];
  if (videoStreamIndex != null) codecs.push('avc1.42C01F');
  if (audioStreamIndexes.length > 0) codecs.push('mp4a.40.2');
  const codecTag = codecs.join(', ');

  const mimeCodec = `video/mp4; codecs="${codecTag}"`;

  // mp4info sample-file.mp4 | grep Codec
  // https://developer.mozilla.org/en-US/docs/Web/API/Media_Source_Extensions_API/Transcoding_assets_for_MSE
  // https://stackoverflow.com/questions/16363167/html5-video-tag-codecs-attribute
  // https://cconcolato.github.io/media-mime-support/
  // https://github.com/cconcolato/media-mime-support
  // const mimeCodec = 'video/mp4; codecs="avc1.42C01E"'; // Video only
  // const mimeCodec = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'; // Video+audio

  if (!MediaSource.isTypeSupported(mimeCodec)) {
    throw new Error(`Unsupported MIME type or codec: ${mimeCodec}`);
  }

  mediaSourceProcess = createMediaSourceStream({ path, videoStreamIndex, audioStreamIndexes, audioGainByStreamId, seekTo, size, fps, rotate, ffmpegHwaccel });
  console.log('Waiting for media source process to emit first data...');
  const readChunk = await mediaSourceProcess.promise;
  if (signal.aborted) return;
  if (readChunk == null) {
    if (signal.aborted) return;
    throw new Error('Media source process did not initialize');
  }
  console.log('Media source process emitted first data');

  const mediaSource = new MediaSource();

  // console.log(mediaSource.readyState); // closed
  objectUrl = URL.createObjectURL(mediaSource);
  // eslint-disable-next-line no-param-reassign
  slaveVideo.src = objectUrl;

  const opened = await new Promise<boolean>((resolve) => {
    const finish = (value: boolean) => {
      // Both callbacks are installed before either can run.
      // eslint-disable-next-line no-use-before-define
      mediaSource.removeEventListener('sourceopen', onOpen);
      // eslint-disable-next-line no-use-before-define
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onOpen = () => finish(true);
    const onAbort = () => finish(false);
    mediaSource.addEventListener('sourceopen', onOpen, { once: true });
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  if (!opened || signal.aborted) return;
  // console.log(mediaSource.readyState); // open

  const sourceBuffer = mediaSource.addSourceBuffer(mimeCodec);
  sourceBuffer.timestampOffset = seekTo - getFrameDuration(fps); // subtract 1 frame in order to attempt to avoid this issue: https://github.com/mifi/lossless-cut/issues/2591#issuecomment-3478018458

  signal.addEventListener('abort', () => {
    if (mediaSource.readyState === 'open' && mediaSource.sourceBuffers.length > 0) sourceBuffer.abort();
  }, { once: true });

  const getBufferEndTime = () => {
    if (mediaSource.readyState !== 'open') {
      console.log('mediaSource.readyState was not open, but:', mediaSource.readyState);
      // else we will get: Uncaught DOMException: Failed to execute 'end' on 'TimeRanges': The index provided (0) is greater than or equal to the maximum bound (0).
      return undefined;
    }

    if (sourceBuffer.buffered.length === 0) {
      return undefined;
    }

    // https://developer.mozilla.org/en-US/docs/Web/API/TimeRanges/start
    return sourceBuffer.buffered.end(0);
  };

  let firstChunkReceived = false;

  const processChunk = async () => {
    if (signal.aborted) return;
    try {
      const chunk = await readChunk();
      if (chunk == null) {
        console.log('End of stream');
        return;
      }

      if (signal.aborted) return;

      if (!firstChunkReceived) {
        firstChunkReceived = true;
        console.log('First chunk received');
      }

      sourceBuffer.appendBuffer(chunk as BufferSource);
    } catch (err) {
      if (signal.aborted) return;
      console.error('processChunk failed', err);
      processChunkTimeout = setTimeout(processChunk, 1000);
    }
  };

  sourceBuffer.addEventListener('error', (err) => console.error('sourceBuffer error, check DevTools > More Tools > Media', err));

  const handleCanPlay = () => {
    console.log('canplay');
    canPlay = true;
    onCanPlay();
  };
  slaveVideo.addEventListener('canplay', handleCanPlay);

  const handleEnded = () => {
    console.log('ended');
  };
  slaveVideo.addEventListener('ended', handleEnded);

  const handleStalled = () => {
    console.log('stalled');
  };
  slaveVideo.addEventListener('stalled', handleStalled);

  const handleWaiting = () => {
    if (slaveVideo.paused || slaveVideo.ended) return; // we don't care if paused
    console.log('waiting');
    onWaiting();
  };

  slaveVideo.addEventListener('waiting', handleWaiting);

  const handlePlaying = () => {
    console.log('playing');
  };
  slaveVideo.addEventListener('playing', handlePlaying);

  signal.addEventListener('abort', () => {
    slaveVideo.removeEventListener('canplay', handleCanPlay);
    slaveVideo.removeEventListener('ended', handleEnded);
    slaveVideo.removeEventListener('stalled', handleStalled);
    slaveVideo.removeEventListener('waiting', handleWaiting);
    slaveVideo.removeEventListener('playing', handlePlaying);
  });

  sourceBuffer.addEventListener('updateend', ({ timeStamp }) => {
    if (signal.aborted) return;

    streamTimestamp = timeStamp; // apparently this timestamp cannot be trusted much

    const bufferThrottleSec = isDev ? 5 : 10; // how many seconds ahead of playback we want to buffer
    const bufferMaxSec = bufferThrottleSec + (isDev ? 5 : 60); // how many seconds we want to buffer in total (ahead of playback and behind)

    bufferEndTime = getBufferEndTime();

    if (bufferEndTime != null) {
      const bufferedDuration = bufferEndTime - lastRemoveTimestamp;

      if (bufferedDuration > bufferMaxSec && !sourceBuffer.updating) {
        try {
          lastRemoveTimestamp = bufferEndTime;
          const removeTo = bufferEndTime - bufferMaxSec;
          bufferStartTime = removeTo;
          console.log('sourceBuffer remove', 0, removeTo);
          sourceBuffer.remove(0, removeTo); // updateend will be emitted again when this is done
          return;
        } catch (err) {
          console.error('sourceBuffer remove failed', err);
        }
      }

      const bufferAheadSec = bufferEndTime - masterVideo.currentTime;
      if (bufferAheadSec > bufferThrottleSec) {
        console.debug(`buffer ahead by ${bufferAheadSec}, throttling stream read`);
        processChunkTimeout = setTimeout(processChunk, 1000);
        return;
      }
    }

    // make sure we always process the next chunk
    processChunk();
  });

  if (isDev) {
    interval = setInterval(() => {
      if (!canPlay) return;

      if (mediaSource.readyState !== 'open') {
        console.warn('mediaSource.readyState was not open, but:', mediaSource.readyState);
        // else we will get: Uncaught DOMException: Failed to execute 'end' on 'TimeRanges': The index provided (0) is greater than or equal to the maximum bound (0).
        return;
      }

      console.log(`bufferStartTime: ${bufferStartTime}, bufferEndTime: ${bufferEndTime}, master time: ${masterVideo.currentTime}, slave time: ${slaveVideo.currentTime} (diff: ${masterVideo.currentTime - slaveVideo.currentTime}), streamTimestamp: ${streamTimestamp}`);
      // console.log(sourceBuffer.buffered.length, sourceBuffer.buffered.start(0), sourceBuffer.buffered.end(0))

      if (sourceBuffer.buffered.length !== 1) {
      // not sure why this would happen or how to handle this
        console.warn('sourceBuffer.buffered.length was', sourceBuffer.buffered.length);
      }
    }, 1000);
  }

  // Synchronize state between the two video elements
  interval2 = setInterval(async () => {
    try {
      const maxSecAfterBufferToWaitFor = 5;
      if (masterVideo.currentTime < bufferStartTime || (bufferEndTime != null && masterVideo.currentTime - bufferEndTime > maxSecAfterBufferToWaitFor)) {
        console.log('Seeked before/after buffered range, resetting playback');
        onResetNeeded();
        return;
      }

      if (masterVideo.paused || masterVideo.ended) {
        const resolution = 1000;
        if (Math.round(slaveVideo.currentTime * resolution) !== Math.round(masterVideo.currentTime * resolution)) {
          // eslint-disable-next-line no-param-reassign
          slaveVideo.currentTime = masterVideo.currentTime;
        }
      } else { // playing
        // make sure the playback keeps up while playing
        // or when seeking while playing
        // https://stackoverflow.com/questions/23301496/how-to-keep-a-live-mediasource-video-stream-in-sync
        const playbackDiff = masterVideo.currentTime - slaveVideo.currentTime;
        if (Math.abs(playbackDiff) > 1) {
          console.log(`Playback ${playbackDiff > 0 ? 'behind' : 'ahead'} master player time by ${playbackDiff}s, jumping to desired time`);
          // eslint-disable-next-line no-param-reassign
          slaveVideo.currentTime = masterVideo.currentTime;
          setStandardPlaybackRate();
        } else if (playbackDiff != null && playbackDiff > 0.3) {
          // eslint-disable-next-line no-param-reassign
          if (setPlaybackRate(1.5)) {
            console.warn(`Playback behind by ${playbackDiff}s, speeding up playback`);
          }
        } else {
          setStandardPlaybackRate();
        }
      }

      if (slaveVideo.volume !== masterVideo.volume) {
        // eslint-disable-next-line no-param-reassign
        slaveVideo.volume = masterVideo.volume;
      }

      const masterStopped = masterVideo.paused || masterVideo.ended;
      const slaveStopped = slaveVideo.paused || slaveVideo.ended;

      if (slaveStopped && !masterStopped) {
        await slaveVideo.play();
      } else if (!slaveStopped && masterStopped) {
        slaveVideo.pause();
      }
    } catch (err) {
      console.error('play/pause failed', err);
    }
  }, 30); // todo requestAnimationFrame?

  // OK, everything initialized and ready to stream!
  processChunk();
}

function MediaSourcePlayer({ rotate, filePath, videoStream, audioStreams, audioGainByStreamId, clipVolumes, masterVideoRef, mediaSourceQuality, ffmpegHwaccel, onFailedChange }: {
  rotate: number | undefined,
  filePath: string,
  videoStream: FFprobeStream | undefined,
  audioStreams: FFprobeStream[],
  audioGainByStreamId: Record<number, number>,
  /** Clip volumes, applied to what this player plays (track volumes are already in FFmpeg's mix). */
  clipVolumes?: PreviewClipVolume[] | undefined,
  masterVideoRef: RefObject<HTMLVideoElement>,
  mediaSourceQuality: number,
  ffmpegHwaccel: FfmpegHwAccel,
  /** The parent shows what went wrong, outside the video area, which can be hidden or cropped. */
  onFailedChange?: ((failed: boolean) => void) | undefined,
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // This video is kept at the source's time (see the sync above), so clip edges line up as in the native player.
  usePreviewAudioGain(videoRef, undefined, filePath, clipVolumes);
  const [loading, setLoading] = useState(true);
  const [showCanvas, setShowCanvas] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    onFailedChange?.(failed);
  }, [failed, onFailedChange]);

  useEffect(() => () => onFailedChange?.(false), [onFailedChange]);

  const onVideoError = useCallback<ReactEventHandler<HTMLVideoElement>>((error) => {
    console.error('video error', error);
  }, []);

  const audioStreamIndexes = useMemo(() => audioStreams.map((s) => s.index), [audioStreams]);

  useEffect(() => {
    const video = videoRef.current;
    invariant(video != null);

    const masterVideo = masterVideoRef.current;
    invariant(masterVideo != null);

    const canvas = canvasRef.current;
    invariant(canvas != null);

    let abortController: AbortController | undefined;
    let disposed = false;
    let startDebounced: ReturnType<typeof debounce>;
    let failedAt: number | undefined;
    // Seeks while FFmpeg is still starting up aren't followed yet, so a failed start retries from there.
    let startingController: AbortController | undefined;
    let seekedWhileStarting = false;

    const start = async () => {
      if (disposed) return;
      abortController?.abort();
      const controller = new AbortController();
      abortController = controller;
      startingController = controller;
      seekedWhileStarting = false;
      failedAt = undefined;
      setFailed(false);

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx?.drawImage(video, 0, 0, canvas.width, canvas.height);
      setShowCanvas(true);
      setLoading(true);

      const seekTo = masterVideo.currentTime;

      try {
        let size: number | undefined;
        if (videoStream != null) {
          if (mediaSourceQuality === 0) size = 800;
          else if (mediaSourceQuality === 1) size = 420;
        }

        let fps: number | undefined;
        if (mediaSourceQuality === 0) fps = 30;
        else if (mediaSourceQuality === 1) fps = 15;

        await startPlayback({
          signal: controller.signal,
          path: filePath,
          slaveVideo: video,
          masterVideo,
          videoStreamIndex: videoStream?.index,
          audioStreamIndexes,
          audioGainByStreamId,
          seekTo,
          size,
          fps,
          rotate,
          onCanPlay: () => {
            setLoading(false);
            setShowCanvas(false);
          },
          onResetNeeded: () => {
            controller.abort();
            startDebounced();
          },
          onWaiting: () => {
            setLoading(true);
          },
          ffmpegHwaccel,
        });
        if (startingController === controller) startingController = undefined;
      } catch (err) {
        if (startingController === controller) startingController = undefined;
        if (!controller.signal.aborted) {
          console.error('Preview failed', err);
          if (seekedWhileStarting) {
            controller.abort();
            startDebounced();
            return;
          }
          failedAt = seekTo;
          setLoading(false);
          // There may simply be no frames left to decode at the very end, so don't call that a failure.
          if (!(masterVideo.duration - seekTo < 1)) setFailed(true);
        }
        controller.abort();
      }
    };

    startDebounced = debounce(start, 500, { leading: true, trailing: true });

    // A failed start no longer follows the playhead, so try again from wherever the user seeks to.
    // Some recordings only fail to decode from certain points, such as the very start (#68).
    const onMasterSeeked = () => {
      if (startingController != null) seekedWhileStarting = true;
      if (failedAt == null || masterVideo.currentTime === failedAt) return;
      startDebounced();
    };
    masterVideo.addEventListener('seeked', onMasterSeeked);

    startDebounced();

    return () => {
      masterVideo.removeEventListener('seeked', onMasterSeeked);
      disposed = true;
      startDebounced.cancel();
      abortController?.abort();
    };
    // Important that we also have eventId in the deps, so that we can restart the preview when the eventId changes
  }, [audioGainByStreamId, audioStreamIndexes, ffmpegHwaccel, filePath, masterVideoRef, mediaSourceQuality, rotate, videoStream]);

  const onFocus = useCallback<FocusEventHandler<HTMLVideoElement>>((e) => {
    // prevent video element from stealing focus in fullscreen mode https://github.com/mifi/lossless-cut/issues/543#issuecomment-1868167775
    e.target.blur();
  }, []);

  const videoStyle = useMemo<CSSProperties>(() => {
    const normalizedRotation = normalizeRotation(rotate);
    const quarterTurn = normalizedRotation === 90 || normalizedRotation === 270;
    const sourceAspect = videoStream?.width != null && videoStream.height != null ? videoStream.width / videoStream.height : 1;
    return {
      position: 'absolute',
      left: '50%',
      top: '50%',
      display: 'block',
      width: quarterTurn ? `${sourceAspect * 100}%` : '100%',
      height: quarterTurn ? `${100 / sourceAspect}%` : '100%',
      objectFit: 'contain',
      transform: `translate(-50%, -50%) rotate(${normalizedRotation}deg)`,
    };
  }, [rotate, videoStream]);

  return (
    <div style={{ width: '100%', height: '100%', left: 0, right: 0, top: 0, bottom: 0, position: 'absolute', overflow: 'hidden', background: 'black', pointerEvents: 'none' }}>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <video style={{ ...videoStyle, visibility: showCanvas ? 'hidden' : 'initial' }} ref={videoRef} playsInline onError={onVideoError} tabIndex={-1} onFocusCapture={onFocus} />
      <canvas style={{ ...videoStyle, display: showCanvas ? 'initial' : 'none' }} ref={canvasRef} />

      {loading && (
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <FaVideo className="loading-animation" style={{ padding: '1em', background: 'rgba(0,0,0,0.2)', borderRadius: '50%' }} />
        </div>
      )}
    </div>
  );
}

export default memo(MediaSourcePlayer);
