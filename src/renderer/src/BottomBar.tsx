import type { Dispatch, SetStateAction } from 'react';
import { memo, useCallback } from 'react';
import { FaPause, FaPlay } from 'react-icons/fa';
import { FiChevronLeft, FiChevronRight, FiCrop, FiKey, FiScissors, FiSkipBack, FiSkipForward, FiType } from 'react-icons/fi';
import { LuStepBack, LuStepForward } from 'react-icons/lu';
import useTranslation from './hooks/useTranslation';
// import useTraceUpdate from 'use-trace-update';

import Button from './components/Button';
import CutTimeField from './components/CutTimeField';
import IconButton from './components/IconButton';
import TimelineZoom from './components/TimelineZoom';
import ToolsRow from './components/ToolsRow';
import styles from './BottomBar.module.css';
import formatClockTime from './util/clockTime';
import { useRelevantTime, useTimeSelector, type TimeStore } from './timeStore';
import { useSegColors } from './contexts';
import { getSegBadgeStyle } from './colors';
import { zoomMax } from './util/constants';
import useStableHandlers from './hooks/useStableHandlers';
import useUserSettings from './hooks/useUserSettings';
import type { FormatTimecode, GetFrameCount, ParseTimecode, PlaybackMode, StateSegment } from './types';
import type { KeyBinding, WaveformMode } from '../../common/types';


// Made once, so the buttons they're on aren't redrawn with the row (an edit changes some of what it's given).
const toStartIcon = <FiSkipBack aria-hidden />;
const toEndIcon = <FiSkipForward aria-hidden />;
const frameBackIcon = <LuStepBack aria-hidden />;
const frameForwardIcon = <LuStepForward aria-hidden />;
const previousKeyframeIcon = <FiKey aria-hidden className={styles['mirrored']} />;
const nextKeyframeIcon = <FiKey aria-hidden />;
const cropIcon = <FiCrop aria-hidden />;
const textIcon = <FiType aria-hidden />;

/** The playhead's time. Its own component, so playing and scrubbing render these few characters and nothing else. */
function CurrentTime({ timeStore, format, getFrameCount }: { timeStore: TimeStore, format: (seconds: number) => string, getFrameCount: ((seconds: number) => number | undefined) | undefined }) {
  const time = useRelevantTime(timeStore);
  return (
    <>
      <span className={styles['timeCurrent']}>{format(time)}</span>
      {getFrameCount != null && <span className={styles['timeFrame']}>{getFrameCount(time) ?? 0}</span>}
    </>
  );
}

/** Splits the clip under the playhead in two. Its own component, so the playhead crossing a clip's edge renders only it. */
// eslint-disable-next-line react/display-name
const SplitButton = memo(({ timeStore, canSplitAt, onClick, title, titleNoClip, tipKeys }: {
  timeStore: TimeStore,
  canSplitAt: (seconds: number) => boolean,
  onClick: () => void,
  title: string,
  titleNoClip: string,
  tipKeys: string | undefined,
}) => {
  const { t } = useTranslation();
  const canSplit = useTimeSelector(timeStore, ({ relevantTime }) => canSplitAt(relevantTime));
  return (
    <Button
      size="sm"
      className={styles['iconButton']}
      onClick={onClick}
      disabled={!canSplit}
      title={canSplit ? title : titleNoClip}
      aria-label={t('Split')}
      data-tip-keys={canSplit ? tipKeys : undefined}
    >
      <FiScissors aria-hidden />
    </Button>
  );
});

/** Selects the segment before or after the current one, with that one's number in its colour. */
// eslint-disable-next-line react/display-name
const JumpSegmentButton = memo(({ direction, index, seg, onSelect, tipKeys }: {
  direction: -1 | 1,
  /** The segment it goes to: its place, and itself (undefined with none there). */
  index: number,
  seg: StateSegment | undefined,
  onSelect: (newIndex: number) => void,
  tipKeys: string | undefined,
}) => {
  const { t } = useTranslation();
  const { getSegColor } = useSegColors();
  const Chevron = direction > 0 ? FiChevronRight : FiChevronLeft;
  // Its number's room is kept with no segment there, so the row (centred on Play) stays where it is.
  const badge = <span className={styles['segNumber']} style={seg != null ? getSegBadgeStyle(getSegColor(seg)) : undefined}>{seg != null && index + 1}</span>;

  return (
    <IconButton
      title={seg != null ? `${direction > 0 ? t('Select next segment') : t('Select previous segment')} (${index + 1})` : (direction > 0 ? t('No segment after this one') : t('No segment before this one'))}
      tipKeys={seg != null ? tipKeys : undefined}
      disabled={seg == null}
      onClick={() => onSelect(index)}
    >
      <span className={styles['segJump']}>
        {direction > 0 && badge}
        <Chevron aria-hidden />
        {direction < 0 && badge}
      </span>
    </IconButton>
  );
});

function BottomBar({
  zoom,
  setZoom,
  timelineToggleComfortZoom,
  isRotationSet,
  rotation,
  increaseRotation,
  cleanupFilesDialog,
  captureSnapshot,
  hasVideo,
  seekAbs,
  currentSegIndexSafe,
  cutSegments,
  currentCutSeg,
  setCutStart,
  setCutEnd,
  setCurrentSegIndex,
  jumpTimelineStart,
  jumpTimelineEnd,
  jumpCutEnd,
  jumpCutStart,
  startTimeOffset,
  setCutTime,
  playing,
  shortStep,
  togglePlay,
  toggleLoopSelectedSegments,
  hasAudio,
  keyframesEnabled,
  toggleShowKeyframes,
  seekClosestKeyframe,
  detectedFps,
  isFileOpened,
  toggleShowThumbnails,
  toggleWaveformMode,
  waveformMode,
  showThumbnails,
  outputPlaybackRate,
  setOutputPlaybackRate,
  formatTimecode,
  parseTimecode,
  formatTime,
  getFrameCount,
  playbackRate,
  onKeyframe,
  playbackMode,
  onAddTextOverlay,
  onEditSegmentCrop,
  cropEditing = false,
  canEditSegmentCrop,
  onSplitClip,
  canSplitAt,
  timeStore,
  fileDuration,
  goToTimecode,
  keyBindingByAction,
}: {
  zoom: number;
  setZoom: (fn: (z: number) => number) => void;
  timelineToggleComfortZoom: () => void;
  isRotationSet: boolean;
  rotation: number;
  increaseRotation: () => void;
  cleanupFilesDialog: () => void;
  captureSnapshot: () => void;
  hasVideo: boolean;
  seekAbs: (a: number) => void;
  currentSegIndexSafe: number;
  cutSegments: StateSegment[];
  currentCutSeg: StateSegment | undefined;
  setCutStart: () => void;
  setCutEnd: () => void;
  setCurrentSegIndex: Dispatch<SetStateAction<number>>;
  jumpTimelineStart: () => void;
  jumpTimelineEnd: () => void;
  jumpCutEnd: () => void;
  jumpCutStart: () => void;
  startTimeOffset: number;
  setCutTime: (type: 'start' | 'end', v: number | undefined) => void;
  playing: boolean;
  shortStep: (a: number) => void;
  togglePlay: () => void;
  toggleLoopSelectedSegments: () => void;
  hasAudio: boolean;
  keyframesEnabled: boolean;
  toggleShowKeyframes: () => void;
  seekClosestKeyframe: (a: number) => void;
  detectedFps: number | undefined;
  isFileOpened: boolean;
  toggleShowThumbnails: () => void;
  toggleWaveformMode: () => void;
  waveformMode: WaveformMode | undefined;
  showThumbnails: boolean;
  outputPlaybackRate: number;
  setOutputPlaybackRate: (v: number) => void;
  formatTimecode: FormatTimecode;
  parseTimecode: ParseTimecode;
  /** The playhead's time in advanced mode, always a timecode; its frame number is shown beside it. */
  formatTime: (seconds: number) => string;
  getFrameCount: GetFrameCount;
  playbackRate: number;
  /** The playhead is on a keyframe. */
  onKeyframe: boolean;
  playbackMode: PlaybackMode | undefined;
  onAddTextOverlay: () => void;
  onEditSegmentCrop: () => void;
  /** Zoom / Crop's bar is open: its button shows it's on. */
  cropEditing?: boolean | undefined;
  canEditSegmentCrop: boolean;
  /** Splits the clip under the playhead in two. */
  onSplitClip: () => void;
  canSplitAt: (seconds: number) => boolean;
  timeStore: TimeStore;
  fileDuration: number | undefined;
  goToTimecode: () => void;
  keyBindingByAction: Record<string, KeyBinding>;
}) {
  const { t } = useTranslation();
  const { simpleMode } = useUserSettings();
  // App's handlers change on many of its renders: the tools row and the buttons only render for what they show.
  const stableHandlers = useStableHandlers({
    onSplitClip,
    setOutputPlaybackRate,
    toggleWaveformMode,
    toggleShowThumbnails,
    toggleShowKeyframes,
    timelineToggleComfortZoom,
    increaseRotation,
    captureSnapshot,
    toggleLoopSelectedSegments,
    cleanupFilesDialog,
    seekAbs,
    setCutTime,
    setCutStart,
    setCutEnd,
    jumpCutStart,
    jumpCutEnd,
    selectSegment: (index: number) => setCurrentSegIndex(index),
    toStart: () => jumpTimelineStart(),
    toEnd: () => jumpTimelineEnd(),
    frameBack: () => shortStep(-1),
    frameForward: () => shortStep(1),
    previousKeyframe: () => seekClosestKeyframe(-1),
    nextKeyframe: () => seekClosestKeyframe(1),
  });
  // An action's real shortcut, shown as key caps by the app's tooltip next to the hint (data-tip-keys, TooltipLayer).
  const shortcutKeys = useCallback((action: string) => keyBindingByAction[action]?.keys, [keyBindingByAction]);

  const showHours = (fileDuration ?? 0) >= 3600;
  const formatCurrentTime = useCallback((seconds: number) => (simpleMode
    ? formatClockTime(seconds + startTimeOffset, { decimals: 2, showHours })
    : formatTime(seconds + startTimeOffset)), [formatTime, showHours, simpleMode, startTimeOffset]);
  const getCurrentFrame = useCallback((seconds: number) => getFrameCount(seconds + startTimeOffset), [getFrameCount, startTimeOffset]);
  const durationLabel = fileDuration != null
    ? (simpleMode ? formatClockTime(fileDuration + startTimeOffset, { decimals: 2, showHours }) : formatTimecode({ seconds: fileDuration + startTimeOffset }))
    : undefined;

  // Simple mode's timeline zoom stops where about a second fills the timeline; closer than that is
  // only reachable with Ctrl+wheel, and the buttons shouldn't run on into an empty-looking timeline.
  const maxTimelineZoom = fileDuration != null && fileDuration > 0 ? Math.min(zoomMax, Math.max(2, fileDuration)) : zoomMax;

  const PlayPauseIcon = playing ? FaPause : FaPlay;
  const playButton = (
    <button
      type="button"
      className={styles['playButton']}
      onClick={() => togglePlay()}
      title={playing ? t('Pause') : t('Play')}
      data-tip-keys={shortcutKeys('togglePlayResetSpeed')}
      aria-label={playing ? t('Pause') : t('Play')}
    >
      <PlayPauseIcon style={{ fontSize: '.8rem', marginLeft: playing ? 0 : '.12em' }} />
    </button>
  );

  const cutTimeFieldProps = { disabled: !isFileOpened, currentCutSeg, startTimeOffset, seekAbs: stableHandlers.seekAbs, setCutTime: stableHandlers.setCutTime, formatTimecode, parseTimecode };

  const transport = (
    <div className={[styles['transport'], ...(simpleMode ? [] : [styles['transportAdvanced']])].join(' ')} style={{ opacity: isFileOpened ? 1 : 0.5 }}>
      <div className={styles['transportLeft']}>
        <button
          type="button"
          className={styles['timeDisplay']}
          onClick={goToTimecode}
          title={t('Go to a time')}
          data-tip-keys={shortcutKeys('goToTimecode')}
        >
          <CurrentTime timeStore={timeStore} format={formatCurrentTime} getFrameCount={simpleMode ? undefined : getCurrentFrame} />
          {durationLabel != null && <span className={styles['timeDuration']}>{` / ${durationLabel}`}</span>}
        </button>

        {/* Advanced mode has its zoom in the row below. */}
        {simpleMode && isFileOpened && (
          <TimelineZoom zoom={zoom} setZoom={setZoom} maxZoom={maxTimelineZoom} zoomOutKeys={shortcutKeys('timelineZoomOut')} zoomInKeys={shortcutKeys('timelineZoomIn')} />
        )}
      </div>

      {/* Simple mode keeps the middle to Play; Split sits with the other clip tools on the right. */}
      {simpleMode ? <div className={styles['transportCenter']}>{playButton}</div> : (
        <div className={styles['transportCenter']}>
          <IconButton title={t('Jump to start of video')} tipKeys={shortcutKeys('jumpTimelineStart')} onClick={stableHandlers.toStart}>
            {toStartIcon}
          </IconButton>
          <JumpSegmentButton direction={-1} index={currentSegIndexSafe - 1} seg={cutSegments[currentSegIndexSafe - 1]} onSelect={stableHandlers.selectSegment} tipKeys={shortcutKeys('jumpPrevSegment')} />
          {/* eslint-disable-next-line react/jsx-props-no-spreading */}
          <CutTimeField side="start" {...cutTimeFieldProps} cutTime={currentCutSeg?.start} onJump={stableHandlers.jumpCutStart} jumpKeys={shortcutKeys('jumpCutStart')} onSet={stableHandlers.setCutStart} setKeys={shortcutKeys('setCutStart')} />
          {keyframesEnabled && (
            <IconButton title={t('Seek previous keyframe')} tipKeys={shortcutKeys('seekBackwardsKeyframe')} lit={onKeyframe} onClick={stableHandlers.previousKeyframe}>
              {previousKeyframeIcon}
            </IconButton>
          )}
          <IconButton title={t('One frame back')} tipKeys={shortcutKeys('seekPreviousFrame')} onClick={stableHandlers.frameBack}>
            {frameBackIcon}
          </IconButton>
          {playButton}
          <IconButton title={t('One frame forward')} tipKeys={shortcutKeys('seekNextFrame')} onClick={stableHandlers.frameForward}>
            {frameForwardIcon}
          </IconButton>
          {keyframesEnabled && (
            <IconButton title={t('Seek next keyframe')} tipKeys={shortcutKeys('seekForwardsKeyframe')} lit={onKeyframe} onClick={stableHandlers.nextKeyframe}>
              {nextKeyframeIcon}
            </IconButton>
          )}
          {/* eslint-disable-next-line react/jsx-props-no-spreading */}
          <CutTimeField side="end" {...cutTimeFieldProps} cutTime={currentCutSeg?.end} onJump={stableHandlers.jumpCutEnd} jumpKeys={shortcutKeys('jumpCutEnd')} onSet={stableHandlers.setCutEnd} setKeys={shortcutKeys('setCutEnd')} />
          <JumpSegmentButton direction={1} index={currentSegIndexSafe + 1} seg={cutSegments[currentSegIndexSafe + 1]} onSelect={stableHandlers.selectSegment} tipKeys={shortcutKeys('jumpNextSegment')} />
          <IconButton title={t('Jump to end of video')} tipKeys={shortcutKeys('jumpTimelineEnd')} onClick={stableHandlers.toEnd}>
            {toEndIcon}
          </IconButton>
        </div>
      )}

      <div className={styles['transportRight']}>
        {/* Icons in both editors: the tooltip names each and its key. */}
        {isFileOpened && (
          <SplitButton
            timeStore={timeStore}
            canSplitAt={canSplitAt}
            onClick={stableHandlers.onSplitClip}
            title={simpleMode ? t('Split the clip at the playhead') : t('Split the segment at the playhead')}
            titleNoClip={simpleMode ? t('Move the playhead onto the clip you want to split') : t('Move the playhead onto the segment you want to split')}
            tipKeys={shortcutKeys('splitCurrentSegment')}
          />
        )}
        {hasVideo && (
          <Button
            size="sm"
            className={[styles['iconButton'], cropEditing ? styles['iconButtonOn'] : ''].join(' ')}
            aria-pressed={cropEditing}
            onClick={onEditSegmentCrop}
            disabled={!canEditSegmentCrop}
            title={simpleMode ? t('Zoom in on part of the picture for this clip') : t('Zoom in on part of the picture for this segment')}
            aria-label={t('Zoom / Crop')}
            data-tip-keys={shortcutKeys('editCurrentSegmentCrop')}
          >
            {cropIcon}
          </Button>
        )}
        {hasVideo && (
          <Button
            size="sm"
            className={styles['iconButton']}
            onClick={onAddTextOverlay}
            title={t('Add text')}
            aria-label={t('Add Text')}
            data-tip-keys={shortcutKeys('addTextOverlay')}
          >
            {textIcon}
          </Button>
        )}
      </div>
    </div>
  );

  if (simpleMode) return transport;

  return (
    <div className={styles['controls']}>
      {transport}
      <ToolsRow
        hasAudio={hasAudio}
        hasVideo={hasVideo}
        waveformMode={waveformMode}
        toggleWaveformMode={stableHandlers.toggleWaveformMode}
        showThumbnails={showThumbnails}
        toggleShowThumbnails={stableHandlers.toggleShowThumbnails}
        keyframesEnabled={keyframesEnabled}
        toggleShowKeyframes={stableHandlers.toggleShowKeyframes}
        zoom={zoom}
        setZoom={setZoom}
        timelineToggleComfortZoom={stableHandlers.timelineToggleComfortZoom}
        fileDuration={fileDuration}
        detectedFps={detectedFps}
        outputPlaybackRate={outputPlaybackRate}
        setOutputPlaybackRate={stableHandlers.setOutputPlaybackRate}
        isRotationSet={isRotationSet}
        rotation={rotation}
        increaseRotation={stableHandlers.increaseRotation}
        playbackRate={playbackRate}
        captureSnapshot={stableHandlers.captureSnapshot}
        playing={playing}
        playbackMode={playbackMode}
        toggleLoopSelectedSegments={stableHandlers.toggleLoopSelectedSegments}
        cleanupFilesDialog={stableHandlers.cleanupFilesDialog}
        isFileOpened={isFileOpened}
        keyBindingByAction={keyBindingByAction}
      />
    </div>
  );
}

export default memo(BottomBar);
