import { memo, useCallback, useEffect, useRef } from 'react';
import { FiCamera, FiFilm, FiKey, FiPause, FiRepeat, FiRotateCw, FiTrash2 } from 'react-icons/fi';
import { LuAudioLines, LuGauge } from 'react-icons/lu';
import useTranslation from '../hooks/useTranslation';

import useUserSettings from '../hooks/useUserSettings';
import { askForPlaybackRate } from '../dialogs';
import type { KeyBinding, WaveformMode } from '../../../common/types';
import type { PlaybackMode } from '../types';
import IconButton from './IconButton';
import SegmentedControl from './SegmentedControl';
import TimelineZoom from './TimelineZoom';
import styles from './ToolsRow.module.css';

/** Fit goes on to about this much of the recording (App's comfortZoom). */
const comfortZoomSeconds = 100;

/**
 * Advanced mode's second row, in quiet groups: what the timeline shows, its zoom, whether the segments are kept or cut
 * away, what the export changes, and the tools. How it folds in a narrow window is in the CSS, by the row's own width.
 */
function ToolsRow({ hasAudio, hasVideo, waveformMode, toggleWaveformMode, showThumbnails, toggleShowThumbnails, keyframesEnabled, toggleShowKeyframes, zoom, setZoom, timelineToggleComfortZoom, fileDuration, detectedFps, outputPlaybackRate, setOutputPlaybackRate, isRotationSet, rotation, increaseRotation, playbackRate, captureSnapshot, playing, playbackMode, toggleLoopSelectedSegments, cleanupFilesDialog, isFileOpened, keyBindingByAction }: {
  hasAudio: boolean,
  hasVideo: boolean,
  waveformMode: WaveformMode | undefined,
  toggleWaveformMode: () => void,
  showThumbnails: boolean,
  toggleShowThumbnails: () => void,
  keyframesEnabled: boolean,
  toggleShowKeyframes: () => void,
  zoom: number,
  setZoom: (fn: (z: number) => number) => void,
  timelineToggleComfortZoom: () => void,
  fileDuration: number | undefined,
  detectedFps: number | undefined,
  outputPlaybackRate: number,
  setOutputPlaybackRate: (v: number) => void,
  isRotationSet: boolean,
  rotation: number,
  increaseRotation: () => void,
  playbackRate: number,
  captureSnapshot: () => void,
  playing: boolean,
  playbackMode: PlaybackMode | undefined,
  toggleLoopSelectedSegments: () => void,
  cleanupFilesDialog: () => void,
  isFileOpened: boolean,
  keyBindingByAction: Record<string, KeyBinding>,
}) {
  const { t } = useTranslation();
  const { invertCutSegments, setInvertCutSegments, captureFormat, toggleCaptureFormat } = useUserSettings();
  const shortcutKeys = (action: string) => keyBindingByAction[action]?.keys;

  const handleChangeFrameRate = useCallback(async () => {
    const newRate = await askForPlaybackRate({ detectedFps, outputPlaybackRate });
    if (newRate != null) setOutputPlaybackRate(newRate);
  }, [detectedFps, outputPlaybackRate, setOutputPlaybackRate]);

  const playbackRateRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    playbackRateRef.current?.animate(
      [{ transform: 'scale(1.7)', color: 'var(--gray-12)' }, {}],
      { duration: 200 },
    );
  }, [playbackRate]);

  const frameRateChanged = outputPlaybackRate !== 1;
  // Three decimals at most: 59.94, 23.976, 60.
  const outputFps = detectedFps != null ? Number((detectedFps * outputPlaybackRate).toFixed(3)) : undefined;
  const frameRateLabel = outputFps != null ? t('{{fps}} fps', { fps: outputFps }) : `${Number(outputPlaybackRate.toFixed(3))}x`;

  const loopingSelected = playing && (playbackMode === 'play-selected-segments' || playbackMode === 'loop-selected-segments');
  // The zoom is a whole number: below twice that, it would stay as it is.
  const canZoomFurther = fileDuration != null && fileDuration >= comfortZoomSeconds * 2;

  const viewToggles = [
    // Without a picture the waveform is always shown, in its place.
    { key: 'waveform', shown: hasAudio && hasVideo, on: waveformMode != null, Icon: LuAudioLines, label: t('Waveform'), title: waveformMode === 'waveform' ? t('Show the waveform full screen') : (waveformMode != null ? t('Hide the waveform') : t('Show waveform')), action: 'toggleWaveformMode', onClick: () => toggleWaveformMode() },
    { key: 'filmstrip', shown: hasVideo, on: showThumbnails, Icon: FiFilm, label: t('Thumbnails'), title: showThumbnails ? t('Hide thumbnails') : t('Show thumbnails'), action: 'toggleShowThumbnails', onClick: () => toggleShowThumbnails() },
    { key: 'keyframes', shown: hasVideo, on: keyframesEnabled, Icon: FiKey, label: t('Keyframes'), title: keyframesEnabled ? t('Hide keyframes') : t('Show keyframes'), action: 'toggleShowKeyframes', onClick: () => toggleShowKeyframes() },
  ].filter(({ shown }) => shown);

  return (
    <div className={`no-user-select ${styles['row']}`}>
      <div className={styles['side']}>
        {viewToggles.length > 0 && (
          <div className={styles['pill']} role="group" aria-label={t('Shown on the timeline')}>
            {viewToggles.map(({ key, on, Icon, label, title, action, onClick }) => (
              <button
                key={key}
                type="button"
                className={[styles['pillButton'], ...(on ? [styles['pillButtonOn']] : [])].join(' ')}
                aria-pressed={on}
                aria-label={label}
                title={title}
                data-tip-keys={shortcutKeys(action)}
                onClick={onClick}
              >
                <Icon aria-hidden />
                <span className={styles['label']}>{label}</span>
              </button>
            ))}
          </div>
        )}

        {isFileOpened && (
          <TimelineZoom
            zoom={zoom}
            setZoom={setZoom}
            showLevel
            zoomOutKeys={shortcutKeys('timelineZoomOut')}
            zoomInKeys={shortcutKeys('timelineZoomIn')}
            // At the whole recording already, it goes back in to where you can work (LosslessCut's "1x" button).
            fit={{
              title: zoom > 1 || !canZoomFurther ? t('Fit the whole recording on the timeline') : t('Zoom in to about {{seconds}} seconds', { seconds: comfortZoomSeconds }),
              tipKeys: shortcutKeys('timelineToggleComfortZoom'),
              disabled: zoom <= 1 && !canZoomFurther,
              onClick: timelineToggleComfortZoom,
            }}
          />
        )}

        <SegmentedControl
          size="sm"
          fullWidth={false}
          ariaLabel={t('In the export, the segments are')}
          value={invertCutSegments ? 'remove' : 'keep'}
          onChange={(value) => setInvertCutSegments(value === 'remove')}
          options={[
            { value: 'keep', label: t('Keep'), title: t('The export contains only the segments') },
            { value: 'remove', label: t('Cut away'), title: t('The export keeps everything except the segments') },
          ]}
        />
      </div>

      <div className={[styles['side'], styles['sideWide']].join(' ')}>
        {isFileOpened && (
          <div className={styles['group']}>
            <IconButton title={outputFps != null ? t('Change the frame rate ({{fps}} fps)', { fps: outputFps }) : t('Change the frame rate')} onClick={handleChangeFrameRate} lit={frameRateChanged}>
              <LuGauge aria-hidden />
              {frameRateChanged && <span className={styles['value']}>{frameRateLabel}</span>}
            </IconButton>
            {hasVideo && (
              <IconButton title={isRotationSet ? t('Rotate the exported video (now {{degrees}}°)', { degrees: rotation }) : t('Rotate the exported video')} tipKeys={shortcutKeys('increaseRotation')} onClick={() => increaseRotation()} lit={isRotationSet}>
                <FiRotateCw aria-hidden />
                {isRotationSet && <span className={styles['value']}>{`${rotation}°`}</span>}
              </IconButton>
            )}
          </div>
        )}

        {/* Its room is always kept: playing into a segment at another speed mustn't move the buttons. */}
        <div className={styles['speed']}>
          <span ref={playbackRateRef} title={playbackRate !== 1 ? t('Playback rate') : undefined}>{playbackRate !== 1 && `${Number(playbackRate.toFixed(2))}x`}</span>
        </div>

        {hasVideo && (
          <div className={styles['pill']} role="group" aria-label={t('Capture frame')}>
            <button type="button" className={styles['pillButton']} title={t('Capture frame')} aria-label={t('Capture frame')} data-tip-keys={shortcutKeys('captureSnapshot')} onClick={() => captureSnapshot()}>
              <FiCamera aria-hidden />
            </button>
            <span className={styles['divider']} aria-hidden />
            <button type="button" className={[styles['pillButton'], styles['format']].join(' ')} title={t('Capture frame format')} aria-label={`${t('Capture frame format')}: ${captureFormat.toUpperCase()}`} data-tip-keys={shortcutKeys('toggleCaptureFormat')} onClick={() => toggleCaptureFormat()}>
              {captureFormat.toUpperCase()}
            </button>
          </div>
        )}

        {isFileOpened && (
          <div className={styles['group']}>
            <IconButton title={loopingSelected ? t('Pause') : t('Play selected segments in order')} tipKeys={shortcutKeys('toggleLoopSelectedSegments')} onClick={() => toggleLoopSelectedSegments()} lit={loopingSelected}>
              {loopingSelected ? <FiPause aria-hidden /> : <FiRepeat aria-hidden />}
            </IconButton>
            <IconButton danger title={t('Close file and clean up')} tipKeys={shortcutKeys('cleanupFilesDialog')} onClick={() => cleanupFilesDialog()}>
              <FiTrash2 aria-hidden />
            </IconButton>
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(ToolsRow);
