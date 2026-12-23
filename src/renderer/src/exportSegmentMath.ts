import type { AllFilesMeta, CopyfileStreams, CustomTagsByFile, DefiniteSegmentBase, OverlayClip, ParamsByStreamId } from './types';
import { getAudioTempoFilter, getSegmentOutputDuration, getSegmentPlaybackRate, getVideoTimingFilter } from './segmentSpeed';
import { getGpuFramesFilter } from './gpuEncoders';
import { getSegmentCropFilter } from './segmentCrop';
import { getSizeLimitedRotationArgs } from './sizeLimitedFfmpegArgs';
import { combineAudioGain, getVolumeFilter, isClipVolumeChanged, isNeutralAudioGain } from './util/audioGain';

export function getRelativeSegmentOverlapWindow({
  overlayStart,
  overlayEnd,
  segmentStart,
  segmentEnd,
  outputPlaybackRate,
  timelineOffset = 0,
}: {
  overlayStart: number,
  overlayEnd: number,
  segmentStart: number,
  segmentEnd: number,
  outputPlaybackRate: number,
  timelineOffset?: number,
}) {
  if (!(overlayStart < segmentEnd && overlayEnd > segmentStart)) return undefined;

  return {
    start: timelineOffset + ((Math.max(overlayStart, segmentStart) - segmentStart) / outputPlaybackRate),
    end: timelineOffset + ((Math.min(overlayEnd, segmentEnd) - segmentStart) / outputPlaybackRate),
  };
}

/** A sound that stops this little before the clip's end (an AAC frame or two at the end of a recording) is left as is. */
const reachTolerance = 0.1;

const parseSeconds = (value: string | undefined) => {
  const seconds = value != null ? Number.parseFloat(value) : Number.NaN;
  return Number.isFinite(seconds) ? seconds : undefined;
};

/** Matroska's per-track DURATION tag, "HH:MM:SS.fraction". */
const parseTagDuration = (value: string | undefined) => {
  const match = value != null ? /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(value.trim()) : null;
  if (match == null) return undefined;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
};

/** Where a stream's own media ends (seconds from its file's start), when the stream says. */
function getStreamOwnEnd({ stream, format }: {
  stream: { start_time?: string | undefined, duration?: string | undefined, tags?: Record<string, string> | undefined },
  format: { start_time?: string | undefined } | undefined,
}) {
  const fileStart = parseSeconds(format?.start_time) ?? 0;
  const duration = parseSeconds(stream.duration) ?? parseTagDuration(stream.tags?.['DURATION']);
  return duration != null ? (parseSeconds(stream.start_time) ?? fileStart) - fileStart + duration : undefined;
}

/**
 * Whether a stream has media up to `end` (seconds from its file's start, as the clip's times are). From its own
 * duration, else Matroska's DURATION tag (OBS's MKV recordings have no stream duration), else the file's. Unknown counts
 * as not reaching it, so the caller pads to be safe.
 */
export function streamReachesTime({ stream, format, end }: {
  stream: { start_time?: string | undefined, duration?: string | undefined, tags?: Record<string, string> | undefined },
  format: { start_time?: string | undefined, duration?: string | undefined } | undefined,
  end: number,
}) {
  const streamEnd = getStreamOwnEnd({ stream, format }) ?? parseSeconds(format?.duration);
  return streamEnd != null && streamEnd >= end - reachTolerance;
}

/**
 * Read each text image once. `overlay` repeats a finished input's last frame by default,
 * while `-loop 1` would decode the PNG again for every video frame and slow exports down.
 */
export function buildOverlayImageInputArgs(imagePaths: string[]) {
  return imagePaths.flatMap((imagePath) => ['-i', imagePath]);
}

export function buildConcatSegmentInputArgs({
  filePath,
  segments,
  rotation,
  decodeArgs = [],
}: {
  filePath: string,
  segments: DefiniteSegmentBase[],
  rotation?: number | undefined,
  /** Input options such as hardware decoding, repeated for every segment input. */
  decodeArgs?: string[] | undefined,
}) {
  return segments.flatMap((segment) => [
    ...decodeArgs,
    '-ss', segment.start.toFixed(5),
    '-t', (segment.end - segment.start).toFixed(5),
    ...getSizeLimitedRotationArgs(rotation),
    '-i', filePath,
  ]);
}

/** A Magnify (Beta 7) in the exported picture's pixels: the part enlarged (`crop`) and where its copy goes (`box`). */
export interface MagnifyAsset {
  start: number,
  end: number,
  crop: { x: number, y: number, width: number, height: number },
  box: { x: number, y: number, width: number, height: number },
}

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** The Magnifies among the overlays, in pixels of the exported picture (`frame`), kept inside it. */
export function getMagnifyAssets(overlayClips: readonly OverlayClip[] | undefined, frame: { width: number, height: number }): MagnifyAsset[] {
  return (overlayClips ?? []).flatMap((clip) => {
    if (clip.type !== 'magnify') return [];
    const rect = (box: { x: number, y: number, width: number, height: number }) => {
      const width = Math.min(even(box.width * frame.width), even(frame.width) - 2);
      const height = Math.min(even(box.height * frame.height), even(frame.height) - 2);
      const x = Math.min(Math.max(0, Math.round(box.x * frame.width)), frame.width - width);
      const y = Math.min(Math.max(0, Math.round(box.y * frame.height)), frame.height - height);
      return { x: Math.max(0, x), y: Math.max(0, y), width, height };
    };
    return [{ start: clip.start, end: clip.end, crop: rect(clip.source), box: rect(clip.box) }];
  });
}

/** A filter step from one picture label to the next. */
export type FilterStep = (from: string, to: string) => string[];

/**
 * The filters that lay the Magnifies over a picture while they show: for each, a copy of the picture cropped to its part
 * and scaled to its box. Every copy is taken from the picture as it comes in, as the preview draws them from the
 * video: one Magnify's part never shows another's copy. Each `window` is one stretch (output seconds) a Magnify shows in.
 */
export function buildMagnifySteps(assets: readonly MagnifyAsset[], windows: readonly { assetIndex: number, start: number, end: number }[], labelPrefix: string): FilterStep[] {
  if (windows.length === 0) return [];
  return [(inputLabel: string, outputLabel: string) => {
    const parts = windows.map((_window, index) => `[${labelPrefix}part${index}]`);
    const graph = [`${inputLabel}split=${windows.length + 1}[${labelPrefix}base]${parts.join('')}`];
    let under = `[${labelPrefix}base]`;
    windows.forEach(({ assetIndex, start, end }, index) => {
      const { crop, box } = assets[assetIndex]!;
      const big = `[${labelPrefix}big${index}]`;
      const over = index === windows.length - 1 ? outputLabel : `[${labelPrefix}over${index}]`;
      graph.push(
        `${parts[index]}crop=${crop.width}:${crop.height}:${crop.x}:${crop.y},scale=${box.width}:${box.height}${big}`,
        `${under}${big}overlay=${box.x}:${box.y}:enable='between(t,${start.toFixed(5)},${end.toFixed(5)})'${over}`,
      );
      under = over;
    });
    return graph;
  }];
}

/** Where each Magnify shows in one clip's own file (output seconds from its start). */
export function getSegmentMagnifyWindows(assets: readonly MagnifyAsset[], segmentStart: number, segmentEnd: number, outputPlaybackRate: number) {
  return assets.flatMap((asset, assetIndex) => {
    const overlap = getRelativeSegmentOverlapWindow({ overlayStart: asset.start, overlayEnd: asset.end, segmentStart, segmentEnd, outputPlaybackRate });
    return overlap != null ? [{ assetIndex, ...overlap }] : [];
  });
}

/** Chains filter steps from one label to another; with none, nothing (the input label stays the picture). */
export function chainSteps(steps: readonly FilterStep[], inputLabel: string, outputLabel: string, labelPrefix: string) {
  const graph: string[] = [];
  let currentLabel = inputLabel;
  steps.forEach((step, index) => {
    const nextLabel = index === steps.length - 1 ? outputLabel : `[${labelPrefix}${index}]`;
    graph.push(...step(currentLabel, nextLabel));
    currentLabel = nextLabel;
  });
  return { graph, outputLabel: currentLabel };
}

/** Reuse each image input across its occurrences, including repeated source ranges. Magnifies go under the texts. */
export function buildMergedOverlayFilters({ overlayAssets, magnifyAssets = [], segments, outputPlaybackRate, imageInputStartIndex, videoInputLabel, videoOutputLabel }: {
  overlayAssets: { start: number, end: number, x: number, y: number }[],
  magnifyAssets?: readonly MagnifyAsset[] | undefined,
  segments: DefiniteSegmentBase[],
  outputPlaybackRate: number,
  imageInputStartIndex: number,
  videoInputLabel: string,
  videoOutputLabel: string,
}) {
  const magnifyWindows: { assetIndex: number, start: number, end: number }[] = [];
  const occurrences: { start: number, end: number, x: number, y: number, assetIndex: number }[] = [];
  let cursor = 0;
  for (const segment of segments) {
    const segmentOffset = cursor;
    overlayAssets.forEach((asset, assetIndex) => {
      const overlap = getRelativeSegmentOverlapWindow({
        overlayStart: asset.start,
        overlayEnd: asset.end,
        segmentStart: segment.start,
        segmentEnd: segment.end,
        outputPlaybackRate: getSegmentPlaybackRate(segment, outputPlaybackRate),
        timelineOffset: segmentOffset,
      });
      if (overlap != null) occurrences.push({ ...overlap, x: asset.x, y: asset.y, assetIndex });
    });
    magnifyAssets.forEach((asset, assetIndex) => {
      const overlap = getRelativeSegmentOverlapWindow({
        overlayStart: asset.start,
        overlayEnd: asset.end,
        segmentStart: segment.start,
        segmentEnd: segment.end,
        outputPlaybackRate: getSegmentPlaybackRate(segment, outputPlaybackRate),
        timelineOffset: segmentOffset,
      });
      if (overlap != null) magnifyWindows.push({ assetIndex, ...overlap });
    });
    cursor += getSegmentOutputDuration(segment, outputPlaybackRate);
  }

  const graph: string[] = [];
  const imageLabels = occurrences.map((occurrence) => `[${imageInputStartIndex + occurrence.assetIndex}:v]`);
  overlayAssets.forEach((_asset, assetIndex) => {
    const indexes = occurrences.flatMap((occurrence, index) => (occurrence.assetIndex === assetIndex ? [index] : []));
    if (indexes.length < 2) return;
    for (const index of indexes) imageLabels[index] = `[overlayImage${index}]`;
    graph.push(`[${imageInputStartIndex + assetIndex}:v]split=${indexes.length}${indexes.map((index) => imageLabels[index]).join('')}`);
  });

  const textSteps = occurrences.map((occurrence, index) => (inputLabel: string, outputLabel: string) => [
    `${inputLabel}${imageLabels[index]}overlay=${occurrence.x}:${occurrence.y}:enable='between(t,${occurrence.start.toFixed(5)},${occurrence.end.toFixed(5)})'${outputLabel}`,
  ]);
  const chained = chainSteps([...buildMagnifySteps(magnifyAssets, magnifyWindows, 'magnify'), ...textSteps], videoInputLabel, videoOutputLabel, 'overlayVideo');
  graph.push(...chained.graph);
  return { graph, videoOutputLabel: chained.outputLabel };
}

/**
 * An audio track mixed into an export's one track, at its own volume (dB; undefined for as recorded). `added`: from the
 * file added at that place in the export's list of added files (its own input), not from the recording.
 */
export interface MixedAudioTrack { index: number, gainDb: number | undefined, added?: number | undefined, mono?: boolean | undefined }

/** A mono sound in both speakers as loud as players play it: FFmpeg's own way to stereo makes it 3 dB quieter. */
export const monoToStereoFilter = 'pan=stereo|c0=c0|c1=c0';

/** Tracks that have to be mixed: two or more, or any from an added file (another input). */
export function isAudioMix(tracks: readonly MixedAudioTrack[] | undefined): tracks is readonly MixedAudioTrack[] {
  return tracks != null && (tracks.length > 1 || tracks.some(({ added }) => added != null));
}

/**
 * Each added file's input for each clip, cut at the clip's times as the recording is (an added file lines up with the
 * recording from its start). For clip `c` and file `f` the input comes at `first + c * files.length + f`.
 */
export function buildAddedAudioInputArgs({ files, segments }: { files: readonly string[], segments: readonly Pick<DefiniteSegmentBase, 'start' | 'end'>[] }) {
  return segments.flatMap((segment) => files.flatMap((path) => [
    '-ss', segment.start.toFixed(5),
    '-t', (segment.end - segment.start).toFixed(5),
    '-i', path,
  ]));
}

/**
 * Every audio track of a recording mixed into one (game and mic on separate tracks, as OBS can record them, each at
 * its own volume): a Discord export has one track, and players only play the first. Added together as they'd be heard
 * (not averaged, which would make both quieter), with a limiter that only touches peaks above full scale (its delay
 * compensated). Each track first starts where it starts in the clip (a mic track that begins late keeps its silence:
 * `amix` alone would pull it to the start). `after` runs on the mix; the graph ends at `outputLabel`.
 */
export function buildAudioMixFilter({ inputIndex, tracks, after = [], outputLabel, getAddedInputIndex }: {
  inputIndex: number,
  tracks: readonly MixedAudioTrack[],
  after?: readonly string[] | undefined,
  outputLabel: string,
  /** The input of an added file's track, by its place in the added files. */
  getAddedInputIndex?: ((added: number) => number) | undefined,
}) {
  const stereo = tracks.some(({ mono }) => !mono);
  const graph = tracks.map(({ index, gainDb, added, mono }, track) => `[${added != null && getAddedInputIndex != null ? getAddedInputIndex(added) : inputIndex}:${index}]${['aresample=async=1:first_pts=0', ...(mono && stereo ? [monoToStereoFilter] : []), ...(isNeutralAudioGain(gainDb) ? [] : [getVolumeFilter(gainDb!)])].join(',')}[mix${inputIndex}t${track}]`);
  const mix = [`amix=inputs=${tracks.length}:duration=longest:normalize=0`, 'alimiter=limit=1:level=0:latency=1', ...after.filter(Boolean)];
  graph.push(`${tracks.map((_, track) => `[mix${inputIndex}t${track}]`).join('')}${mix.join(',')}${outputLabel}`);
  return graph;
}

export function buildSegmentConcatFilters({ segments, videoStreamIndex, audioStreamIndex, outputPlaybackRate, videoWidth, videoHeight, gpuFrames, mixedAudioTracks, addedInputs, exactClipLengths }: {
  segments: DefiniteSegmentBase[],
  videoStreamIndex: number,
  audioStreamIndex: number | undefined,
  outputPlaybackRate: number,
  videoWidth?: number | undefined,
  videoHeight?: number | undefined,
  /** The inputs' frames stay on the GPU (`getHardwareDecodeArgs`); see `getGpuFramesFilter`. */
  gpuFrames?: { downloadFormat: string, outputFps: number | undefined } | undefined,
  /** Two or more audio tracks, each with its track volume, mixed into one before the clip's speed and volume. */
  mixedAudioTracks?: readonly MixedAudioTrack[] | undefined,
  /** Where the added files' inputs start, and how many files (buildAddedAudioInputArgs). */
  addedInputs?: { first: number, files: number } | undefined,
  /**
   * Each clip made exactly its length before the join, on a regular frame grid: the concat filter takes a clip's length from
   * its frames (the mean gap between them), so a pause in a screen recording or a frame too many would move everything after it.
   */
  exactClipLengths?: boolean | undefined,
}) {
  const graph: string[] = [];
  const labels = segments.map((segment, index) => {
    const rate = getSegmentPlaybackRate(segment, outputPlaybackRate);
    const videoLabel = `[segmentv${index}]`;
    const clipEnd = exactClipLengths ? getSegmentOutputDuration(segment, outputPlaybackRate).toFixed(5) : undefined;
    const cropFilter = videoWidth != null && videoHeight != null ? getSegmentCropFilter(segment, videoWidth, videoHeight) : undefined;
    const gpuFramesFilter = gpuFrames != null ? getGpuFramesFilter({ rate, ...gpuFrames }) : undefined;
    graph.push(`[${index}:${videoStreamIndex}]${[getVideoTimingFilter(rate), gpuFramesFilter, cropFilter, clipEnd != null ? `fps=source_fps,trim=end=${clipEnd}` : undefined].filter(Boolean).join(',')}${videoLabel}`);
    if (audioStreamIndex == null) return videoLabel;
    const audioLabel = `[segmenta${index}]`;
    const tempo = getAudioTempoFilter(rate);
    if (isAudioMix(mixedAudioTracks)) {
      // Mixed: the clip's volume goes into each track's, before the mix and its limiter (as for one clip).
      const tracks = mixedAudioTracks.map((track) => ({ ...track, gainDb: combineAudioGain(track.gainDb, segment) }));
      const getAddedInputIndex = addedInputs != null ? (added: number) => addedInputs.first + index * addedInputs.files + added : undefined;
      graph.push(...buildAudioMixFilter({ inputIndex: index, tracks, after: ['asetpts=PTS-STARTPTS', tempo], outputLabel: audioLabel, getAddedInputIndex }));
      return `${videoLabel}${audioLabel}`;
    }
    // The clip's own volume; the track volume is applied once, after the concat.
    const clipVolume = isClipVolumeChanged(segment) ? getVolumeFilter(combineAudioGain(undefined, segment)) : undefined;
    graph.push(`[${index}:${audioStreamIndex}]${['asetpts=PTS-STARTPTS', tempo, clipVolume, clipEnd != null ? `atrim=end=${clipEnd}` : undefined].filter(Boolean).join(',')}${audioLabel}`);
    return `${videoLabel}${audioLabel}`;
  });
  return { graph, labels: labels.join('') };
}

/** More clips than this at once would mean as many decoders open together. */
const maxOneRunJoinClips = 8;
/** Below this, a clip's length rounds to a whole frame by enough to move the texts after it. */
const minOneRunJoinFps = 20;

const parseFrameRate = (rate: string | undefined) => {
  const [numerator, denominator] = (rate ?? '').split('/').map(Number);
  return denominator ? numerator! / denominator : numerator ?? 0;
};

/**
 * Whether clips that are encoded anyway (text, speed or zoom) can be joined in one FFmpeg run and come out as they do
 * encoded one by one and then joined. Only the plain case: one picture and at most one sound, both from the recording, with
 * nothing that's written per clip. Resolves with that sound; undefined takes the clip-by-clip route, which handles the rest.
 */
export function planOneRunJoin({ filePath, videoStream, outputPlaybackRate, segments, copyFileStreams, allFilesMeta, outFormat, preserveMetadataOnMerge, customTagsByFile, paramsByStreamId }: {
  filePath: string,
  outputPlaybackRate: number,
  videoStream: { avg_frame_rate?: string | undefined, start_time?: string | undefined, duration?: string | undefined, tags?: Record<string, string> | undefined },
  segments: DefiniteSegmentBase[],
  copyFileStreams: CopyfileStreams,
  allFilesMeta: AllFilesMeta,
  outFormat: string | undefined,
  preserveMetadataOnMerge: boolean,
  customTagsByFile: CustomTagsByFile,
  paramsByStreamId: ParamsByStreamId,
}) {
  if (segments.length < 2 || segments.length > maxOneRunJoinClips || preserveMetadataOnMerge) return undefined;
  const fps = parseFrameRate(videoStream.avg_frame_rate);
  if (fps < minOneRunJoinFps) return undefined;
  // A clip of one frame has no length for the concat filter, so the next clip would land on top of it. Counted in the
  // picture it really has: at the end of a recording whose sound outlasts its picture, a clip holds fewer frames
  // than its length says.
  const pictureEnd = getStreamOwnEnd({ stream: videoStream, format: allFilesMeta[filePath]?.format }) ?? Infinity;
  if (segments.some((segment) => {
    const frames = getSegmentOutputDuration(segment, outputPlaybackRate) * fps;
    const withPicture = segment.end > segment.start ? Math.max(0, Math.min(segment.end, pictureEnd) - segment.start) / (segment.end - segment.start) : 0;
    return frames * withPicture < 2;
  })) return undefined;
  // MP4 and MOV play at a constant frame rate, as the join makes its clips. Matroska keeps every frame, which is the old route's way.
  if (outFormat !== 'mp4' && outFormat !== 'mov') return undefined;
  const sources = copyFileStreams.filter(({ streamIds }) => streamIds.length > 0);
  const meta = allFilesMeta[filePath];
  if (sources.length !== 1 || sources[0]!.path !== filePath || meta == null) return undefined;
  const kept = sources[0]!.streamIds.map((id) => meta.streams.find((stream) => stream.index === id));
  // The picture is the one the export was asked for; a second sound, subtitles or data are mapped per clip.
  const others = kept.filter((stream) => stream?.codec_type !== 'video');
  if (others.length > 1 || others.some((stream) => stream?.codec_type !== 'audio')) return undefined;
  const [audioStream] = others;
  // A sound that ends before its clip does is padded with silence per clip.
  if (audioStream != null && !segments.every(({ end }) => streamReachesTime({ stream: audioStream, format: meta.format, end }))) return undefined;
  if (Object.keys(customTagsByFile[filePath] ?? {}).length > 0) return undefined;
  const trackEdits = [...(paramsByStreamId.get(filePath)?.values() ?? [])];
  if (trackEdits.some(({ disposition, tag, customTags }) => disposition != null || tag != null || customTags != null)) return undefined;
  return { audioStream };
}

/**
 * A sound file's type for a sound copied as it is (Original quality with the picture left out): its codec's own file,
 * as a player expects it; AAC in .m4a. Anything else goes in Matroska audio.
 */
export function getSoundOnlyCopyFormat(codecName: string | undefined): { format: string, ext: string } {
  if (codecName === 'aac') return { format: 'ipod', ext: 'm4a' };
  if (codecName === 'mp3') return { format: 'mp3', ext: 'mp3' };
  // Discord plays .ogg, not .opus.
  if (codecName === 'opus' || codecName === 'vorbis') return { format: 'ogg', ext: 'ogg' };
  if (codecName === 'flac') return { format: 'flac', ext: 'flac' };
  if (codecName?.startsWith('pcm_') === true) return { format: 'wav', ext: 'wav' };
  return { format: 'matroska', ext: 'mka' };
}

// MPEG-1 rates (32–48 kHz), then MPEG-2 / 2.5 ones at lower sample rates, which is what makes them good for their size.
const mp3Steps = [
  ...[320, 256, 224, 192, 160, 128, 112, 96, 80, 64].map((kbps) => ({ kbps, args: [] as string[] })),
  ...[56, 48, 40, 32].map((kbps) => ({ kbps, args: ['-ar', '22050'] })),
  { kbps: 24, args: ['-ar', '16000', '-ac', '1'] },
  { kbps: 16, args: ['-ar', '16000', '-ac', '1'] },
  { kbps: 8, args: ['-ar', '8000', '-ac', '1'] },
];

/**
 * Fit a file size with the picture left out: an MP3 (the one sound file Discord plays in the chat), at the highest
 * standard bitrate that keeps `durationSeconds` under `sizeMb` (a little room for the file's own bytes). Undefined when
 * even 8 kbit/s wouldn't fit.
 */
export function getSizeLimitedMp3Settings({ sizeMb, durationSeconds }: { sizeMb: number, durationSeconds: number }) {
  if (!(durationSeconds > 0)) return mp3Steps[0]!;
  const budgetKbps = (sizeMb * 1_000_000 * 8 * 0.96) / durationSeconds / 1000;
  return mp3Steps.find(({ kbps }) => kbps <= budgetKbps);
}
