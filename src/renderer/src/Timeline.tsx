import type { MutableRefObject, CSSProperties, ReactNode, WheelEventHandler, MouseEventHandler, MouseEvent as ReactMouseEvent } from 'react';
import { memo, useRef, useMemo, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { useMotionValue, useSpring } from 'motion/react';
import debounce from 'lodash/debounce';
import invariant from 'tiny-invariant';
import { FiMusic, FiZoomIn } from 'react-icons/fi';
import useTranslation from './hooks/useTranslation';
import { useCommandedTime, type TimeStore } from './timeStore';

import TimelineSeg from './TimelineSeg';
import BetweenSegments from './BetweenSegments';
import useContextMenu from './hooks/useContextMenu';
import { openMenu } from './components/Menu';
import useUserSettings from './hooks/useUserSettings';

import styles from './Timeline.module.css';


import { darkModeTransition } from './colors';
import type { Frame } from './ffmpeg';
import type { AddedSound, QuietStretch, FormatTimecode, InverseCutSegment, OverviewWaveform, OverlayClip, RenderableWaveform, WaveformSlice, StateSegment } from './types';
import Button from './components/Button';
import type { UseSegments } from './hooks/useSegments';
import { makeMouseGestureFinder } from './shortcutKeys';
import useGlide from './hooks/useGlidingSegments';
import useStableHandlers from './hooks/useStableHandlers';
import { snapDraggedEdge } from './clipEdgeSnap';
import { getTextLaneRows, minTextOverlayDuration } from './textOverlays';
import type { TextLaneRow } from './textOverlays';
import SegmentRetimeBar from './components/SegmentRetimeBar';
import LaneDeleteButton from './components/LaneDeleteButton';
import TimelineRuler, { createHoverStore, HoverMarker } from './components/TimelineRuler';
import formatClockTime from './util/clockTime';
import { getSegmentOutputDuration, getSegmentSpeed, getSpeedForOutputDuration } from './segmentSpeed';
import { createTimelineMap, getMainSourceRange, getMaxScale, getMovedSegments, getRetimeAutoScrollStep, getSourceRanges, getVisibleStrip, getWarpedImageSpans } from './timelineMap';
import type { TimelineMap } from './timelineMap';
import { fadeInArrivingFrame, filmTileHeight, getFilmTileSlots, getFilmTiles, pickClipTiles } from './filmstrip';
import type { FilmTile } from './filmstrip';
import { useFilmstripSnapshot } from './hooks/useFilmstrip';
import type { Filmstrip } from './hooks/useFilmstrip';
import type { AudioPeaksStore } from './hooks/useAudioPeaks';
import AudioLane from './components/AudioLane';
import SoundLane from './components/SoundLane';
import type { SoundChange } from './components/SoundLane';
import type { ExportedClipTime } from './addedSounds';
import holdDragCursor from './dragCursor';
import type { UndoableSetOptions } from './undoableHistory';


// eslint-disable-next-line react/display-name
const Waveform = memo(({ waveform, timelineMap, laneDuration, fileDurationNonZero, darkMode }: {
  waveform: RenderableWaveform,
  timelineMap: TimelineMap,
  laneDuration: number,
  fileDurationNonZero: number,
  darkMode: boolean,
}) => {
  const from = 'from' in waveform ? waveform.from : 0;
  const to = 'to' in waveform ? Math.min(waveform.to, fileDurationNonZero) : fileDurationNonZero;
  const spans = useMemo(() => getWarpedImageSpans(timelineMap, from, to, laneDuration), [from, laneDuration, timelineMap, to]);

  return spans.map((span) => {
    const spanStyle: CSSProperties = { pointerEvents: 'none', position: 'absolute', height: '100%', left: `${span.left}%`, width: `${span.width}%`, overflow: 'hidden' };
    // A slice that failed isn't loading: no endless animation (it repaints the lane every frame).
    if (waveform.url == null) return <div key={span.left} style={spanStyle} className={'failed' in waveform && waveform.failed ? undefined : styles['loading-bg']} />;
    return (
      <div key={span.left} style={spanStyle}>
        <img src={waveform.url} draggable={false} alt="" style={{ position: 'absolute', height: '100%', left: `${span.innerLeft}%`, width: `${span.innerWidth}%`, filter: darkMode ? undefined : 'invert(1)', imageRendering: 'pixelated' }} />
      </div>
    );
  });
});

// eslint-disable-next-line react/display-name
const Waveforms = memo(({ timelineMap, laneDuration, fileDurationNonZero, waveforms, overviewWaveform, zoom, darkMode, height }: {
  timelineMap: TimelineMap,
  laneDuration: number,
  fileDurationNonZero: number,
  waveforms: WaveformSlice[],
  overviewWaveform: OverviewWaveform | undefined,
  zoom: number,
  darkMode: boolean,
  height: number,
}) => (
  <div style={{ height, width: '100%', position: 'relative' }}>
    {zoom === 1 && overviewWaveform != null ? (
      <Waveform waveform={overviewWaveform} timelineMap={timelineMap} laneDuration={laneDuration} fileDurationNonZero={fileDurationNonZero} darkMode={darkMode} />
    ) : waveforms.map((waveform) => (
      <Waveform key={`${waveform.from}-${waveform.to}`} waveform={waveform} timelineMap={timelineMap} laneDuration={laneDuration} fileDurationNonZero={fileDurationNonZero} darkMode={darkMode} />
    ))}
  </div>
));

const fadeInFilmTile = fadeInArrivingFrame(styles['arriving']!);

const noTiles: readonly FilmTile[] = [];

/** The whole recording as a dimmed, hatched strip of frames behind the clip blocks (simple mode). */
// eslint-disable-next-line react/display-name
const FilmTape = memo(({ tiles, loading }: { tiles: readonly FilmTile[], loading: boolean }) => (
  <div className={styles['filmTape']} aria-hidden>
    <div className={styles['filmFrames']}>
      {tiles.map((tile) => tile.url != null && <img key={tile.left} ref={loading ? fadeInFilmTile : undefined} src={tile.url} alt="" draggable={false} style={{ left: tile.left, width: tile.width }} />)}
    </div>
  </div>
));

/** The keyframes, as short ticks along the clips lane's bottom edge. */
// eslint-disable-next-line react/display-name
const KeyframeTicks = memo(({ marks }: { marks: readonly { key: string, left: number }[] }) => (
  marks.map(({ key, left }) => <div key={key} className={styles['keyframeTick']} style={{ left: `${left}%` }} />)
));

/**
 * The one playhead. Paused, it sits at the time the user asked for. While playing, it follows the video on
 * every display frame, written straight to the element (no React render, no easing), so it moves smoothly
 * rather than in steps each time the video reports its position (about 4 times a second).
 */
function Playhead({ playing, timeStore, getCurrentTime, calculateTimelinePos, lanePx }: {
  playing: boolean,
  timeStore: TimeStore,
  getCurrentTime: () => number,
  calculateTimelinePos: (time: number | undefined) => number | undefined,
  /** The lane's width: the playhead moves with a transform (no layout or repaint of the lanes each frame). */
  lanePx: number,
}) {
  const commandedTime = useCommandedTime(timeStore);
  const ref = useRef<HTMLDivElement>(null);
  const calculateTimelinePosRef = useRef(calculateTimelinePos);
  const lanePxRef = useRef(lanePx);
  // Where it was last put, in pixels. While playing, it's only written again once it has moved a quarter of a screen
  // pixel: zoomed out it moves a few pixels a second, and each write costs the browser a style and compositing pass.
  const writtenXRef = useRef<number>();

  useLayoutEffect(() => {
    calculateTimelinePosRef.current = calculateTimelinePos;
    lanePxRef.current = lanePx;
    const el = ref.current;
    if (el == null) return;
    const pos = calculateTimelinePos(playing ? getCurrentTime() : commandedTime);
    const x = (pos ?? 0) * lanePx;
    writtenXRef.current = x;
    el.style.transform = `translateX(${x}px)`;
  }, [calculateTimelinePos, commandedTime, getCurrentTime, lanePx, playing]);

  useEffect(() => {
    if (!playing) return undefined;
    let frame = requestAnimationFrame(function follow() {
      const el = ref.current;
      if (el != null) {
        const pos = calculateTimelinePosRef.current(getCurrentTime());
        const x = pos != null ? pos * lanePxRef.current : undefined;
        if (x != null && (writtenXRef.current == null || Math.abs(x - writtenXRef.current) * window.devicePixelRatio >= 0.25)) {
          writtenXRef.current = x;
          el.style.transform = `translateX(${x}px)`;
        }
      }
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [getCurrentTime, playing]);

  return (
    <div ref={ref} className={styles['playhead']}>
      <div className={styles['playheadHandle']} />
    </div>
  );
}

const rulerHeight = 22;
/** The clips lane shows the filmstrip and holds the speed band, so speed controls don't add a lane. */
const clipLaneHeight = 64;
const audioLaneHeight = 34;
const textLaneHeight = 28;
/** Extra lane space (fraction of the visible width) kept past the end while retiming. */
const retimeTrailingSpace = 0.15;
/** Lanes re-divide their height smoothly when a sound lane comes or goes. */
const laneHeightTransition = 'height .2s ease';
/**
 * The widest the lane gets. Chromium lays out at most 2^25 px, so a wider lane (a wide window at the deepest zoom)
 * would put what's placed in percent (clips) and what's drawn in pixels (playhead, filmstrip) apart.
 */
const maxLanePx = 2 ** 24;
/**
 * Texts that share their time split the text lane into (at most two, see getTextLaneRows) rows. In the simple editor
 * the lane then takes `tallTextLaneExtra` px from the Clips lane, so each row is a readable 15 to 17px and the lanes'
 * total (and with it the preview's size) stays the same; advanced mode keeps the lane's height and its rows of 11px.
 */
const tallTextLaneExtra = 12;
const stackedTextInset = 2;
const stackedTextGap = 1;

function getStackedTextGeometry({ row, rows }: TextLaneRow, laneHeight: number) {
  // The lane's top border takes a pixel.
  const height = (laneHeight - 1 - (2 * stackedTextInset) - ((rows - 1) * stackedTextGap)) / rows;
  return { top: stackedTextInset + (row * (height + stackedTextGap)), height };
}

function Timeline({
  fileDurationNonZero,
  startTimeOffset,
  getCurrentTime,
  onScrubbingChange,
  timeStore,
  zoom,
  neighbouringKeyFrames,
  seekAbs,
  cutSegments,
  setCurrentSegIndex,
  currentSegIndexSafe,
  currentCutSeg,
  inverseCutSegments,
  formatTimecode,
  formatTimeAndFrames,
  waveforms,
  overviewWaveform,
  shouldShowWaveform,
  shouldShowKeyframes,
  filmstrip: filmstripSource,
  audioPeaks,
  audioTrackGainDb,
  showAudioLane,
  audioHeader,
  onEditClipVolume,
  addedSounds,
  exportedClipTimes,
  onChangeAddedSound,
  onEditSoundVolume,
  markingSoundId,
  onSoundMarkEnd,
  onAddSoundQuiet,
  onEditSoundQuiet,
  recordingQuiet,
  onAddQuietStretch,
  onEditQuiet,
  zoomWindowStartTime,
  zoomWindowEndTime,
  onZoomWindowStartTimeChange,
  onGenerateOverviewWaveformClick,
  waveformEnabled,
  waveformHeight,
  playing,
  edgeSnapCue,
  onEdgeSnap,
  isFileOpened,
  onWheel,
  commandedTimeRef,
  goToTimecode,
  darkMode,
  setCutTime,
  setCutStart,
  setCutEnd,
  overlayClips,
  selectedOverlayId,
  onSelectOverlay,
  onUpdateOverlayClip,
  onDeleteOverlayClip,
  speedControlsSegmentIds,
  onChangeSegmentSpeed,
  onEditSegmentSpeed,
  onEditSegmentCrop,
  onToggleSegmentSpeedControls,
  onRemoveSegmentSpeed,
  onRemoveSegment,
  removeSegmentKeys,
  onArrangeSegment,
  getPlayheadSegId,
  placePlayhead,
  menuKeys,
  pickedClipIds,
  hasVideo,
} : {
  fileDurationNonZero: number,
  startTimeOffset: number,
  /** The video's position while playing, the asked-for time otherwise. Read every frame, without re-rendering. */
  getCurrentTime: () => number,
  /** Dragging along the timeline starts and ends a scrub: playback pauses during it and resumes after. */
  onScrubbingChange: (scrubbing: boolean) => void,
  /** The playhead's time. Read from here, so playing and scrubbing don't render the timeline. */
  timeStore: TimeStore,
  zoom: number,
  neighbouringKeyFrames: Frame[],
  seekAbs: (a: number) => void,
  cutSegments: StateSegment[],
  setCurrentSegIndex: (a: number) => void,
  currentSegIndexSafe: number,
  currentCutSeg: StateSegment | undefined,
  inverseCutSegments: InverseCutSegment[],
  formatTimecode: FormatTimecode,
  formatTimeAndFrames: (a: number) => string,
  waveforms: WaveformSlice[],
  overviewWaveform: OverviewWaveform | undefined,
  shouldShowWaveform: boolean,
  shouldShowKeyframes: boolean,
  /** Frames of the whole recording for the clips lane. */
  filmstrip: Filmstrip,
  /** The audio track under the clips. */
  audioPeaks: AudioPeaksStore,
  /** The drawn track's volume, which scales its waveform. */
  audioTrackGainDb: number | undefined,
  showAudioLane: boolean,
  audioHeader: ReactNode,
  /** Opens a clip's volume popover at a point (right-click on the audio track, or the clip's menu). */
  onEditClipVolume?: ((index: number, point: { x: number, y: number }) => void) | undefined,
  /** Sounds added under the video (Beta 7, simple editor): a lane of their own, played along the exported clips. */
  addedSounds?: readonly AddedSound[] | undefined,
  exportedClipTimes?: readonly ExportedClipTime[] | undefined,
  onChangeAddedSound?: SoundChange | undefined,
  onEditSoundVolume?: ((soundId: string, point: { x: number, y: number }) => void) | undefined,
  /** A part of an added sound to mute: the sound being marked, and what a marked part and its button do. */
  markingSoundId?: string | undefined,
  onSoundMarkEnd?: (() => void) | undefined,
  onAddSoundQuiet?: ((soundId: string, start: number, end: number) => void) | undefined,
  onEditSoundQuiet?: ((soundId: string, stretchAt: number, point: { x: number, y: number }) => void) | undefined,
  /** Quiet or muted stretches of the recording's sound (Beta 7): dragging across the sound lane adds one. */
  recordingQuiet?: readonly QuietStretch[] | undefined,
  /** The stretches of the recording a drag across its sound covered (more than one across a clip shown out of order). */
  onAddQuietStretch?: ((ranges: { start: number, end: number }[]) => void) | undefined,
  onEditQuiet?: ((stretchAt: number, point: { x: number, y: number }) => void) | undefined,
  zoomWindowStartTime: number,
  zoomWindowEndTime: number | undefined,
  onZoomWindowStartTimeChange: (a: number) => void,
  onGenerateOverviewWaveformClick: () => void,
  waveformEnabled: boolean,
  waveformHeight: number,
  playing: boolean,
  /** I or O just locked onto a clip edge here: a short line shows where. */
  edgeSnapCue?: { time: number, id: number } | undefined,
  /** A dragged clip edge locked onto another clip's edge here (shows the same line). */
  onEdgeSnap?: ((time: number) => void) | undefined,
  isFileOpened: boolean,
  onWheel: WheelEventHandler,
  commandedTimeRef: MutableRefObject<number>,
  goToTimecode: () => void,
  darkMode: boolean,
  setCutTime: UseSegments['setCutTime'];
  setCutStart: () => void,
  setCutEnd: () => void,
  overlayClips: OverlayClip[],
  selectedOverlayId: string | undefined,
  onSelectOverlay: (overlayId: string | undefined) => void,
  onUpdateOverlayClip: (overlayId: string, updater: (clip: OverlayClip) => OverlayClip, undo?: UndoableSetOptions) => void,
  onDeleteOverlayClip: (overlayId: string) => void,
  speedControlsSegmentIds: ReadonlySet<string>,
  onChangeSegmentSpeed: (segmentId: string, speed: number) => void,
  onEditSegmentSpeed: (index: number) => void,
  onEditSegmentCrop: (index: number) => void,
  onToggleSegmentSpeedControls: (segmentId: string) => void,
  onRemoveSegmentSpeed: (segmentId: string) => void,
  /** Simple mode's clip-block menu: split a clip at the playhead, duplicate it, remove it. */
  onRemoveSegment?: ((index: number, wholeSegment?: true) => void) | undefined,
  /** The keys that remove the selected clip, shown in the clip menu. */
  removeSegmentKeys?: string | undefined,
  /** Dragging a clip: moves it to that place in the order, or a copy with Ctrl (Beta 7). */
  onArrangeSegment?: ((segId: string, toIndex: number, copy: boolean) => void) | undefined,
  /** The clip shown out of order that the playhead is on, if it is: the playhead is drawn on that clip. */
  getPlayheadSegId?: (() => string | undefined) | undefined,
  /** Says which clip the playhead is being put on (none: the recording's strip), before seeking there. */
  placePlayhead?: ((segId: string | undefined, held?: boolean) => void) | undefined,
  /** The keys of the timeline menu's items (I, O, G by default). */
  menuKeys?: { setCutStart?: string | undefined, setCutEnd?: string | undefined, goToTimecode?: string | undefined, changeSpeed?: string | undefined, crop?: string | undefined } | undefined,
  /** Clips picked in the Clips panel for Delete. */
  pickedClipIds?: readonly string[] | undefined,
  /** Media with video can have text: its lane is then always shown, so adding text doesn't resize the preview. */
  hasVideo: boolean,
}) {
  const { t } = useTranslation();

  const { invertCutSegments, mouseBindings, simpleMode } = useUserSettings();
  // The clip drag: only with exactly its keys held, and never one of the drags the editor does itself (Ctrl+drag copies).
  const findMouseGesture = useMemo(() => makeMouseGestureFinder(mouseBindings, simpleMode), [mouseBindings, simpleMode]);

  const timelineScrollerRef = useRef<HTMLDivElement>(null);
  const timelineScrollerSkipEventRef = useRef<boolean>(false);
  const timelineScrollerSkipEventDebounce = useRef<() => void>();
  const timelineWrapperRef = useRef<HTMLDivElement>(null);

  // The time under the mouse, outside React state: hovering re-renders only the marker, not the timeline.
  const [hoverStore] = useState(createHoverStore);


  const isZoomed = zoom > 1;

  const zoomWindowLength = zoomWindowEndTime != null ? zoomWindowEndTime - zoomWindowStartTime : undefined;


  const retimeSegments = useMemo(() => cutSegments.flatMap((seg, index) => (
    seg.end != null && speedControlsSegmentIds.has(seg.segId) ? [{ seg: { ...seg, end: seg.end }, index }] : []
  )), [cutSegments, speedControlsSegmentIds]);

  // The live speed of the segment being retimed, plus the timeline length when the drag began.
  const [retimeDrag, setRetimeDrag] = useState<{ segId: string, speed: number, scaleDuration: number }>();
  // A clip edge being dragged follows the cursor exactly, rather than springing after it.
  const [segmentDragging, setSegmentDragging] = useState(false);
  // The timeline's length when an edge drag began: its scale holds until the edge is let go (see scaleDuration).
  const [trimScaleDuration, setTrimScaleDuration] = useState<number>();

  // The text being dragged, and the text lane's rows when the drag began: the other texts keep theirs meanwhile.
  const [textDrag, setTextDrag] = useState<{ overlayId: string, rows: ReadonlyMap<string, TextLaneRow> }>();
  const textLaneRows = useMemo(() => getTextLaneRows(overlayClips, textDrag), [overlayClips, textDrag]);
  const textLaneRowsRef = useRef(textLaneRows);
  useEffect(() => {
    textLaneRowsRef.current = textLaneRows;
  }, [textLaneRows]);

  // Only clips at another speed shape the map: keyed on them, so a plain trim or edit keeps the same map (and the
  // same toLanePercent), and the other clips, the filmstrip and the ruler don't re-render.
  const retimedSegments = (retimeDrag == null ? cutSegments : cutSegments.map((seg) => (seg.segId === retimeDrag.segId ? { ...seg, speed: retimeDrag.speed } : seg)))
    .filter((seg) => seg.end != null && seg.end > seg.start && (seg.speed ?? 1) !== 1);
  const retimedKey = invertCutSegments ? '' : retimedSegments.map((seg) => `${seg.start}:${seg.end}:${seg.speed}`).join('|');
  // Clips out of the recording's order (Beta 7): then every clip shapes the map, in the export's order. Without any
  // (almost always) it's keyed on the retimed ones alone, as before.
  const arrangedSegments = invertCutSegments ? [] : (retimeDrag == null ? cutSegments : cutSegments.map((seg) => (seg.segId === retimeDrag.segId ? { ...seg, speed: retimeDrag.speed } : seg)));
  const arranged = getMovedSegments(arrangedSegments).size > 0;
  const arrangedKey = arranged ? arrangedSegments.map((seg) => `${seg.segId}:${seg.start}:${seg.end}:${seg.speed}`).join('|') : '';
  const timelineMap = useMemo(
    () => createTimelineMap(invertCutSegments ? [] : (arranged ? arrangedSegments : retimedSegments), fileDurationNonZero, { arrange: arranged }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [retimedKey, arrangedKey, fileDurationNonZero, invertCutSegments],
  );

  // While retiming, the pixel scale stays fixed so the edge tracks the cursor: lanes grow or
  // shrink and scroll (with room to keep dragging) instead of the whole timeline refitting. The same while an edge is
  // trimmed: a moved or speed-changed clip changes the timeline's length as it's trimmed.
  const scaleDuration = retimeDrag?.scaleDuration ?? trimScaleDuration ?? timelineMap.displayDuration;
  const [scrollerWidth, setScrollerWidth] = useState(0);
  const laneZoom = scrollerWidth > 0 ? Math.min(zoom, maxLanePx / scrollerWidth) : zoom;
  // An edge trimmed so that the timeline gets shorter leaves the lanes as long as they were until it's let go: lanes that
  // shrank under a timeline scrolled to its end would be scrolled back by the browser, moving everything under the pointer.
  const laneDuration = Math.max(timelineMap.displayDuration, trimScaleDuration ?? 0) + (retimeDrag != null ? (scaleDuration / laneZoom) * retimeTrailingSpace : 0);
  const laneWidthPercent = laneZoom * 100 * (laneDuration / scaleDuration);

  const retimeDragging = retimeDrag != null;
  // What the lanes draw: an edit's new edges glide in, on every lane together.
  const glide = useGlide(cutSegments, retimeDragging || segmentDragging);
  const timelineMapRef = useRef(timelineMap);
  useEffect(() => {
    timelineMapRef.current = timelineMap;
  }, [timelineMap]);

  const toLanePercent = useCallback((time: number) => (timelineMap.toDisplay(time) / laneDuration) * 100, [laneDuration, timelineMap]);
  // An added sound gets a lane of its own (Beta 7): the lanes share the height they had, so the preview keeps its size.
  const showSoundLane = !invertCutSegments && (addedSounds?.length ?? 0) > 0;
  const sharedLanes = showSoundLane && showAudioLane;
  // Two things at once on the top lane (now, or when a drag along it began: the lane doesn't shrink under the pointer).
  const hasStackedRows = (rows: ReadonlyMap<string, TextLaneRow>) => [...rows.values()].some((row) => row.rows > 1);
  const tallTextLane = hasStackedRows(textLaneRows) || (textDrag != null && hasStackedRows(textDrag.rows));
  const textLaneExtra = tallTextLane ? tallTextLaneExtra : 0;
  const textHeight = (sharedLanes ? 24 : textLaneHeight) + textLaneExtra;
  const clipsHeight = (sharedLanes ? 54 : clipLaneHeight) - textLaneExtra;
  const audioHeight = sharedLanes ? 24 : audioLaneHeight;
  const soundHeight = showAudioLane ? 23 : audioLaneHeight;
  // Each clip's own placing when some are out of order (one function per clip, kept while the map is the same).
  const segmentLanePercents = useMemo(() => (arranged
    ? new Map(cutSegments.map((seg) => [seg.segId, (time: number) => (timelineMap.segmentToDisplay(seg.segId, time) / laneDuration) * 100]))
    : undefined), [arranged, cutSegments, laneDuration, timelineMap]);
  const getSegmentLanePercent = useCallback((segId: string) => segmentLanePercents?.get(segId) ?? toLanePercent, [segmentLanePercents, toLanePercent]);
  // Read by the trim drag's snapping as the pointer moves: the clips as they are now.
  const cutSegmentsRef = useRef(cutSegments);
  useLayoutEffect(() => {
    cutSegmentsRef.current = cutSegments;
  }, [cutSegments]);

  // The clip blocks' handlers stay the same between edits (App's change with the clips), so a trim re-draws only its clip.
  const clipHandlers = useStableHandlers({
    onSegClick: setCurrentSegIndex,
    onEditSpeed: onEditSegmentSpeed,
    onChangeSpeed: onChangeSegmentSpeed,
    onRemoveSpeed: onRemoveSegmentSpeed,
    onToggleSpeedControls: onToggleSegmentSpeedControls,
    onEditCrop: onEditSegmentCrop,
    onEditVolume: onEditClipVolume,
    onRemove: simpleMode ? onRemoveSegment : undefined,
  });

  const calculateTimelinePos = useCallback((time: number | undefined) => (time !== undefined ? Math.min(timelineMap.toDisplay(time) / laneDuration, 1) : undefined), [laneDuration, timelineMap]);
  // The playhead on a clip shown out of order, while it's that clip being looked at or played; else on the recording.
  const currentSegId = currentCutSeg?.segId;
  const calculatePlayheadPos = useCallback((time: number | undefined) => {
    const segId = time != null ? getPlayheadSegId?.() : undefined;
    if (segId != null && timelineMap.pieces.some((piece) => piece.segId === segId)) return Math.min(timelineMap.segmentToDisplay(segId, time!) / laneDuration, 1);
    return calculateTimelinePos(time);
    // currentSegId: a newly selected clip may be one shown out of order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calculateTimelinePos, currentSegId, getPlayheadSegId, laneDuration, timelineMap]);

  const calculateTimelinePercent = useCallback((time: number | undefined) => {
    const pos = calculateTimelinePos(time);
    return pos !== undefined ? `${pos * 100}%` : undefined;
  }, [calculateTimelinePos]);


  /** Where the view starts, in seconds along the lanes. */
  const calcVisibleLaneStart = useCallback(() => (timelineScrollerRef.current
    ? (timelineScrollerRef.current.scrollLeft / (timelineScrollerRef.current!.offsetWidth * (laneWidthPercent / 100))) * laneDuration
    : 0), [laneDuration, laneWidthPercent]);

  useEffect(() => {
    timelineScrollerSkipEventDebounce.current = debounce(() => {
      timelineScrollerSkipEventRef.current = false;
    }, 1000);
  }, []);

  function suppressScrollerEvents() {
    timelineScrollerSkipEventRef.current = true;
    timelineScrollerSkipEventDebounce.current?.();
  }

  const scrollLeftMotion = useMotionValue(0);

  const spring = useSpring(scrollLeftMotion, { damping: 100, stiffness: 1000 });

  useEffect(() => {
    const unsubscribe = spring.on('change', (value) => {
      if (timelineScrollerSkipEventRef.current) return; // Don't animate while zooming
      const scroller = timelineScrollerRef.current;
      if (scroller != null) scroller.scrollLeft = value;
    });
    // The spring may still be settling when the timeline goes (a recording closed mid-scroll): stopped with it, as an
    // error from its listener would stop motion's shared frame loop, and every animation in the app with it.
    return () => {
      unsubscribe();
      spring.stop();
    };
  }, [spring]);

  // Pan timeline when cursor moves out of timeline window
  const lastPanRef = useRef<string>();
  useEffect(() => {
    const pan = () => {
      const scroller = timelineScrollerRef.current;
      // https://github.com/mifi/lossless-cut/issues/676
      // Where the playhead is drawn: on a clip shown out of order, that's not its place in the recording.
      const pos = calculatePlayheadPos(timeStore.getRelevantTime());
      const timeOfInterestPosPixels = pos != null && scroller != null ? pos * (laneWidthPercent / 100) * scroller.offsetWidth : undefined;
      // Only when the playhead's place changed (or a speed drag began or ended): a view scrolled elsewhere stays there.
      const key = `${timeOfInterestPosPixels} ${retimeDragging}`;
      if (key === lastPanRef.current) return;
      lastPanRef.current = key;
      if (timeOfInterestPosPixels == null || scroller == null || timelineScrollerSkipEventRef.current || retimeDragging) return;

      if (timeOfInterestPosPixels > scroller.scrollLeft + scroller.offsetWidth) {
        const timelineWidth = timelineWrapperRef.current!.offsetWidth;
        const scrollLeft = timeOfInterestPosPixels - (scroller.offsetWidth * 0.1);
        scrollLeftMotion.set(Math.min(scrollLeft, timelineWidth - scroller.offsetWidth));
      } else if (timeOfInterestPosPixels < scroller.scrollLeft) {
        const scrollLeft = timeOfInterestPosPixels - (scroller.offsetWidth * 0.9);
        scrollLeftMotion.set(Math.max(scrollLeft, 0));
      }
    };
    pan();
    return timeStore.subscribe(pan);
  }, [calculatePlayheadPos, laneWidthPercent, retimeDragging, scrollLeftMotion, timeStore]);

  const calculatePlayheadPosRef = useRef(calculatePlayheadPos);
  useLayoutEffect(() => {
    calculatePlayheadPosRef.current = calculatePlayheadPos;
  }, [calculatePlayheadPos]);

  // Keep cursor in middle while zooming
  useEffect(() => {
    suppressScrollerEvents();

    if (isZoomed) {
      invariant(timelineScrollerRef.current != null);
      const zoomedTargetWidth = timelineScrollerRef.current.offsetWidth * laneZoom;

      const scrollLeft = Math.max((calculatePlayheadPosRef.current(commandedTimeRef.current) ?? 0) * zoomedTargetWidth - timelineScrollerRef.current.offsetWidth / 2, 0);
      scrollLeftMotion.set(scrollLeft);
      timelineScrollerRef.current.scrollLeft = scrollLeft;
    }
  }, [laneZoom, commandedTimeRef, scrollLeftMotion, isZoomed]);


  useEffect(() => {
    const cancelWheel = (event: WheelEvent) => event.preventDefault();

    const scroller = timelineScrollerRef.current;
    invariant(scroller != null);
    scroller.addEventListener('wheel', cancelWheel, { passive: false });

    return () => {
      scroller.removeEventListener('wheel', cancelWheel);
    };
  }, []);

  useEffect(() => {
    const scroller = timelineScrollerRef.current;
    invariant(scroller != null);
    const observer = new ResizeObserver(() => setScrollerWidth(scroller.offsetWidth));
    observer.observe(scroller);
    setScrollerWidth(scroller.offsetWidth);
    return () => observer.disconnect();
  }, []);

  // The visible start while scrolling is kept here, updated once per frame, and handed to the editor only once
  // scrolling stops: scrolling and auto-pan don't re-render the whole editor. Along the lanes, as a moment of the
  // recording can be there twice (a clip shown out of order).
  const [visibleLaneStart, setVisibleLaneStart] = useState(() => timelineMap.toDisplay(zoomWindowStartTime));
  const [propStart, setPropStart] = useState(zoomWindowStartTime);
  if (zoomWindowStartTime !== propStart) {
    // The editor moved it (e.g. a new file): follow.
    setPropStart(zoomWindowStartTime);
    setVisibleLaneStart(timelineMap.toDisplay(zoomWindowStartTime));
  }
  const scrollFrameRef = useRef(0);
  const reportTimerRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => {
    cancelAnimationFrame(scrollFrameRef.current);
    clearTimeout(reportTimerRef.current);
  }, []);
  const onTimelineScroll = useCallback(() => {
    cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = requestAnimationFrame(() => {
      const start = calcVisibleLaneStart();
      setVisibleLaneStart(start);
      clearTimeout(reportTimerRef.current);
      reportTimerRef.current = setTimeout(() => {
        const startTime = timelineMapRef.current.toSource(start);
        setPropStart(startTime);
        onZoomWindowStartTimeChange(startTime);
      }, 250);
    });
  }, [calcVisibleLaneStart, onZoomWindowStartTimeChange]);

  // Keep cursor in middle while scrolling
  /* const onTimelineScroll = useCallback((e) => {
    onZoomWindowStartTimeChange(zoomWindowStartTime);

    if (!zoomed || timelineScrollerSkipEventRef.current) return;

    seekAbs((((e.target.scrollLeft + (timelineScrollerRef.current.offsetWidth * 0.5))
      / (timelineScrollerRef.current.offsetWidth * zoom)) * duration));
  }, [duration, seekAbs, zoomed, zoom, zoomWindowStartTime, onZoomWindowStartTimeChange]); */

  const getMouseLanePos = useCallback((e: MouseEvent) => {
    const target = timelineWrapperRef.current;
    invariant(target != null);
    const rect = target.getBoundingClientRect();
    const relX = e.pageX - (rect.left + document.body.scrollLeft);
    return (relX / target.offsetWidth) * laneDuration;
  }, [laneDuration]);
  const getMouseTimelinePos = useCallback((e: MouseEvent) => timelineMap.toSource(getMouseLanePos(e)), [getMouseLanePos, timelineMap]);
  /** Puts the playhead under the pointer: on the clip there, when it's one shown out of order. Returns the time. */
  const seekToMouse = useCallback((e: MouseEvent) => {
    placePlayhead?.(timelineMap.movedSegmentAt(getMouseLanePos(e)));
    const time = getMouseTimelinePos(e);
    seekAbs(time);
    return time;
  }, [getMouseLanePos, getMouseTimelinePos, placePlayhead, seekAbs, timelineMap]);

  const mouseDownRef = useRef<unknown>();

  useEffect(() => {
    hoverStore.set(undefined);
    let lastTime = timeStore.getRelevantTime();
    return timeStore.subscribe(() => {
      const time = timeStore.getRelevantTime();
      if (time === lastTime) return;
      lastTime = time;
      hoverStore.set(undefined);
    });
  }, [hoverStore, timeStore]);

  // for performance
  const currentCutSegRef = useRef<StateSegment | undefined>(currentCutSeg);
  useEffect(() => {
    currentCutSegRef.current = currentCutSeg;
  }, [currentCutSeg]);

  const resizingSegmentRef = useRef<{ operation: 'start' | 'end' | 'move', offset?: number } | undefined>();
  // Where a dragged clip would go (Beta 7).
  const [arrangeDrop, setArrangeDrop] = useState<{ leftPercent: number }>();
  // A stretch being dragged across the recording's sound, to quiet it (Beta 7), in lane percent.
  const [pendingQuiet, setPendingQuiet] = useState<{ left: number, right: number }>();
  /**
   * Where a clip dragged to the pointer would go. Each place is between two clips of the export's order (the other
   * clips): from the end of one to the start of the next, the grey between them included, and the clip lands at that
   * seam, after the first. Over a clip, it's the nearer of its two seams. Undefined at its own place, unless a copy.
   */
  const getArrangeDrop = useCallback((segId: string, event: MouseEvent, copy: boolean) => {
    const target = timelineWrapperRef.current;
    if (target == null) return undefined;
    const rect = target.getBoundingClientRect();
    const pointer = ((event.clientX - rect.left) / Math.max(1, target.offsetWidth)) * laneDuration;
    const from = cutSegments.findIndex((seg) => seg.segId === segId);
    const others = cutSegments
      .map((seg, index) => ({ seg, index }))
      .filter(({ seg }) => seg.end != null && (copy || seg.segId !== segId))
      .map(({ seg, index }) => ({ index, start: timelineMap.segmentToDisplay(seg.segId, seg.start), end: timelineMap.segmentToDisplay(seg.segId, seg.end!) }));
    const first = others[0];
    if (first == null) return undefined;
    const places = [
      { index: first.index, from: Number.NEGATIVE_INFINITY, to: first.start, at: first.start },
      ...others.map((clip, i) => {
        const next = others[i + 1];
        return { index: next?.index ?? clip.index + 1, from: clip.end, to: next?.start ?? Number.POSITIVE_INFINITY, at: clip.end };
      }),
    ];
    const distance = (place: typeof places[number]) => Math.max(0, place.from - pointer, pointer - place.to);
    const nearest = places.reduce((best, place) => (distance(place) < distance(best) ? place : best));
    if (!copy && (nearest.index === from || nearest.index === from + 1)) return undefined;
    return { index: nearest.index, leftPercent: (nearest.at / laneDuration) * 100 };
  }, [cutSegments, laneDuration, timelineMap]);
  const overlayInteractionRef = useRef<
    | { overlayId: string, mode: 'start' | 'end' | 'move', pointerStart: number, start: number, end: number }
    | undefined
  >();

  const onMouseDown = useCallback<MouseEventHandler<HTMLElement>>((e) => {
    if (e.nativeEvent.buttons !== 1) return; // not primary button

    const mouseTimelinePos = seekToMouse(e.nativeEvent);

    // eslint-disable-next-line no-shadow
    const currentCutSeg = currentCutSegRef.current;

    // start/end handles 1.5% of visible timeline
    const threshold = ((0.01 / 2) * fileDurationNonZero) / zoom;

    if (currentCutSeg != null && currentCutSeg.selected && findMouseGesture('Drag', e) === 'segment') {
      if (Math.abs(mouseTimelinePos - currentCutSeg.start) < threshold) {
        resizingSegmentRef.current = { operation: currentCutSeg.end == null ? 'move' : 'start' }; // move marker or resize segment
      } else if (currentCutSeg.end != null && Math.abs(mouseTimelinePos - currentCutSeg.end) < threshold) {
        resizingSegmentRef.current = { operation: 'end' };
      } else if (currentCutSeg.end != null && mouseTimelinePos >= currentCutSeg.start && mouseTimelinePos <= currentCutSeg.end) {
        resizingSegmentRef.current = { operation: 'move', offset: mouseTimelinePos - currentCutSeg.start };
      }
      if (resizingSegmentRef.current != null) setSegmentDragging(true);
    }

    mouseDownRef.current = e.target;
    let scrubbing = false;
    // A press on a clip's body (no modifier) that moves becomes a drag of the clip: a line shows where it goes, Ctrl
    // leaves a copy. A press without moving is a click, as before; a drag elsewhere (the ruler, a gap) moves the playhead.
    // Advanced mode's only clip has nowhere to go, so there a drag on it moves the playhead too (Ctrl still copies it).
    const canArrange = simpleMode || e.ctrlKey || cutSegments.filter(({ end }) => end != null).length > 1;
    const pressedClip = onArrangeSegment != null && canArrange && resizingSegmentRef.current == null && e.target instanceof Element
      ? e.target.closest<HTMLElement>('[data-segment-id]')?.dataset['segmentId']
      : undefined;
    const pressX = e.clientX;
    // A drag across the recording's sound marks a stretch to quiet, rather than moving the playhead.
    const pressedSound = onAddQuietStretch != null && pressedClip == null && resizingSegmentRef.current == null && e.target instanceof Element
      && e.target.closest('[data-audio-lane]') != null && e.target.closest('button') == null;
    let quieting = false;
    const lanePercentAt = (clientX: number) => {
      const lane = timelineWrapperRef.current;
      return lane != null ? ((clientX - lane.getBoundingClientRect().left) / Math.max(1, lane.offsetWidth)) * 100 : 0;
    };
    let arranging = false;
    let dropIndex: number | undefined;
    let releaseArrangeCursor: (() => void) | undefined;
    // A see-through copy of the clip follows the pointer; the clip itself fades while it's being moved (not copied).
    const pressedElement = pressedClip != null && e.target instanceof Element ? e.target.closest<HTMLElement>('[data-segment-id]') : null;
    let ghost: HTMLElement | undefined;
    const moveGhost = (event: MouseEvent) => {
      if (pressedElement == null) return;
      if (ghost == null) {
        const box = pressedElement.getBoundingClientRect();
        ghost = pressedElement.cloneNode(true) as HTMLElement;
        delete ghost.dataset['segmentId'];
        ghost.setAttribute('aria-hidden', 'true');
        ghost.classList.add(styles['arrangeGhost']!);
        Object.assign(ghost.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
        document.body.append(ghost);
      }
      ghost.style.transform = `translate(${event.clientX - pressX}px, -4px)`;
      pressedElement.style.opacity = event.ctrlKey ? '' : '0.35';
    };
    const removeGhost = () => {
      ghost?.remove();
      if (pressedElement != null) pressedElement.style.opacity = '';
    };
    // Every move of one drag is one undo step.
    const undo = { coalesceKey: `segment-drag:${Date.now()}`, wholeGesture: true };

    function onMouseMove(e2: MouseEvent) {
      if (mouseDownRef.current == null) return;
      if (pressedSound) {
        if (!quieting && Math.abs(e2.clientX - pressX) < 5) return;
        quieting = true;
        setPendingQuiet({ left: lanePercentAt(pressX), right: lanePercentAt(e2.clientX) });
        return;
      }
      if (pressedClip != null) {
        if (!arranging && Math.abs(e2.clientX - pressX) < 5) return;
        if (!arranging) {
          arranging = true;
          releaseArrangeCursor = holdDragCursor('grabbing');
        }
        moveGhost(e2);
        const drop = getArrangeDrop(pressedClip, e2, e2.ctrlKey);
        dropIndex = drop?.index;
        setArrangeDrop(drop != null ? { leftPercent: drop.leftPercent } : undefined);
        return;
      }
      if (!scrubbing) {
        scrubbing = true;
        onScrubbingChange(true);
      }
      const mouseDragTimelinePos = getMouseTimelinePos(e2);
      // One render for the clip's edge and the playhead (see onTrimHandleMouseDown).
      flushSync(() => {
        try {
          // eslint-disable-next-line unicorn/prefer-switch
          if (resizingSegmentRef.current?.operation === 'start') {
            setCutTime('start', mouseDragTimelinePos, undo);
          } else if (resizingSegmentRef?.current?.operation === 'end') {
            setCutTime('end', mouseDragTimelinePos, undo);
          } else if (resizingSegmentRef?.current?.operation === 'move') {
            setCutTime('move', mouseDragTimelinePos - (resizingSegmentRef.current.offset ?? 0), undo);
          }
        } catch (err) {
          console.warn('Error while resizing segment:', err instanceof Error ? err.message : err);
        }
        seekToMouse(e2);
      });
    }

    function onMouseUp(upEvent?: Event) {
      if (quieting) {
        setPendingQuiet(undefined);
        if (upEvent instanceof MouseEvent) {
          const displayAt = (clientX: number) => (lanePercentAt(clientX) / 100) * laneDuration;
          const ranges = getSourceRanges(timelineMap, displayAt(pressX), displayAt(upEvent.clientX));
          if (ranges.reduce((sum, { start, end }) => sum + (end - start), 0) > 0.05) onAddQuietStretch?.(ranges);
        }
      }
      if (arranging) {
        releaseArrangeCursor?.();
        removeGhost();
        setArrangeDrop(undefined);
        // Let go over the window, not lost to Alt+Tab: Ctrl then leaves a copy.
        if (pressedClip != null && dropIndex != null && upEvent instanceof MouseEvent) onArrangeSegment?.(pressedClip, dropIndex, upEvent.ctrlKey);
      }
      mouseDownRef.current = undefined;
      resizingSegmentRef.current = undefined;
      setSegmentDragging(false);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      if (scrubbing) onScrubbingChange(false);
    }

    // https://github.com/mifi/lossless-cut/issues/1432
    // https://stackoverflow.com/questions/11533098/how-to-catch-mouse-up-event-outside-of-element
    // https://stackoverflow.com/questions/6073505/what-is-the-difference-between-screenx-y-clientx-y-and-pagex-y
    window.addEventListener('mouseup', onMouseUp, { once: true });
    // The window losing focus mid-drag (Alt+Tab, a game overlay) may never see the mouse let go: the drag ends there,
    // or the playhead would follow the pointer and playback stay paused.
    window.addEventListener('blur', onMouseUp, { once: true });
    window.addEventListener('mousemove', onMouseMove);
  }, [cutSegments, fileDurationNonZero, findMouseGesture, getArrangeDrop, getMouseTimelinePos, laneDuration, onAddQuietStretch, onArrangeSegment, onScrubbingChange, seekToMouse, setCutTime, simpleMode, timelineMap, zoom]);

  // Drag an edge handle of the active clip to trim it (no modifier key needed).
  const onTrimHandleMouseDown = useCallback((edge: 'start' | 'end', e: ReactMouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // eslint-disable-next-line no-shadow
    const currentCutSeg = currentCutSegRef.current;
    if (currentCutSeg == null) return;
    // The playhead stays on the clip being trimmed, past its old edge too.
    placePlayhead?.(currentCutSeg.segId, true);
    seekAbs(edge === 'start' ? currentCutSeg.start : (currentCutSeg.end ?? currentCutSeg.start));
    resizingSegmentRef.current = { operation: edge };
    setSegmentDragging(true);
    setTrimScaleDuration(timelineMap.displayDuration);
    const releaseCursor = holdDragCursor('ew-resize');
    mouseDownRef.current = e.target;
    let scrubbing = false;
    // The whole drag is one undo step, not one per mouse move.
    const undo = { coalesceKey: `trim:${edge}:${Date.now()}`, wholeGesture: true };
    // The pointer along the lanes, in the scale they had at the press: it's held until the edge is let go
    // (trimScaleDuration), while the lanes themselves grow or shrink with a moved or speed-changed clip.
    const laneElement = timelineWrapperRef.current;
    const laneX = (event: { pageX: number }) => (laneElement == null ? 0 : event.pageX - (laneElement.getBoundingClientRect().left + document.body.scrollLeft));
    const displayPerPx = laneDuration / Math.max(1, laneElement?.offsetWidth ?? 1);
    const pressX = laneX(e);
    const pressEdge = edge === 'start' ? currentCutSeg.start : (currentCutSeg.end ?? currentCutSeg.start);
    // A clip shown out of order sits at a seam, not at its own place, and a speed-changed clip changes the timeline's
    // length as it's trimmed: their edge moves with the pointer from where it was pressed, at the pace that edge has on
    // the timeline (a moved clip's and a speed-changed clip's end at the clip's speed; a speed-changed clip's start as
    // the recording before it). Any other clip leaves the timeline as it is, and its edge is where the pointer is.
    const movedPiece = timelineMap.pieces.find((piece) => piece.segId === currentCutSeg.segId);
    const speed = getSegmentSpeed(currentCutSeg);
    const edgeScale = movedPiece?.scale ?? (speed !== 1 ? (edge === 'end' ? 1 / speed : 1) : undefined);
    const timeAt = (x: number) => (edgeScale != null ? pressEdge + (((x - pressX) * displayPerPx) / edgeScale) : timelineMap.toSource(x * displayPerPx));
    // Where another clip's edge is along the lanes, for locking onto it: as far from the pointer as it is from the
    // dragged edge on screen (the recording between them runs at its own pace, whatever the dragged clip's speed), or
    // as far as locking on would move the dragged edge, if that's more (a slowed clip's end moves further than the gap
    // it closes, and mustn't jump away from the pointer).
    const targetPx = (at: number, x: number) => (edgeScale != null ? x + (((at - timeAt(x)) * Math.max(1, edgeScale)) / displayPerPx) : timelineMap.toDisplay(at) / displayPerPx);
    // Near another clip's edge the dragged edge locks onto it, so the two sit back to back (no overlap, no sliver).
    let snappedTo: number | undefined;
    const snap = (x: number, time: number) => {
      const clips = cutSegmentsRef.current;
      const snapped = snapDraggedEdge({
        pointerPx: x,
        edge,
        clips,
        currentIndex: clips.findIndex((clip) => clip.segId === currentCutSeg.segId),
        // Pointer and edges measured alike: in the scale the drag turns the pointer into a time with.
        toPx: (at) => targetPx(at, x),
      });
      if (snapped != null && snapped !== snappedTo) onEdgeSnap?.(snapped);
      snappedTo = snapped;
      return snapped ?? time;
    };

    function onMouseMove(e2: MouseEvent) {
      if (!scrubbing) {
        scrubbing = true;
        onScrubbingChange(true);
      }
      const x = laneX(e2);
      // A clip shown out of order doesn't lock onto other clips.
      const time = movedPiece != null ? timeAt(x) : snap(x, timeAt(x));
      // Together, so the editor renders once a move: with the playhead first, it renders for a playhead past the clip's old
      // end, and then again for the new one.
      flushSync(() => {
        try {
          setCutTime(edge, time, undo);
        } catch (err) {
          console.warn('Error while trimming clip:', err instanceof Error ? err.message : err);
        }
        seekAbs(time);
      });
    }

    function onMouseUp() {
      mouseDownRef.current = undefined;
      resizingSegmentRef.current = undefined;
      setSegmentDragging(false);
      setTrimScaleDuration(undefined);
      placePlayhead?.(currentCutSeg!.segId);
      releaseCursor();
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      if (scrubbing) onScrubbingChange(false);
    }

    window.addEventListener('mouseup', onMouseUp, { once: true });
    // The window losing focus mid-drag (Alt+Tab) may never see the mouse let go: the drag ends there.
    window.addEventListener('blur', onMouseUp, { once: true });
    window.addEventListener('mousemove', onMouseMove);
  }, [laneDuration, onEdgeSnap, onScrubbingChange, placePlayhead, seekAbs, setCutTime, timelineMap]);

  const onOverlayMouseDown = useCallback((overlayClip: OverlayClip, mode: 'start' | 'end' | 'move') => (e: ReactMouseEvent<HTMLElement>) => {
    if (e.nativeEvent.buttons !== 1) return;
    e.preventDefault();
    e.stopPropagation();

    onSelectOverlay(overlayClip.overlayId);
    const mouseTimelinePos = getMouseTimelinePos(e.nativeEvent);
    // On the clip it's drawn over, when that's one shown out of order.
    placePlayhead?.(timelineMap.movedSegmentAt(getMouseLanePos(e.nativeEvent)));
    seekAbs(mode === 'end' ? overlayClip.end : overlayClip.start);
    overlayInteractionRef.current = {
      overlayId: overlayClip.overlayId,
      mode,
      pointerStart: mouseTimelinePos,
      start: overlayClip.start,
      end: overlayClip.end,
    };
    const releaseCursor = holdDragCursor(mode === 'move' ? 'grabbing' : 'ew-resize');
    // One undo step per drag, however long it pauses.
    const undo = { coalesceKey: `text-clip:${overlayClip.overlayId}:${Date.now()}`, wholeGesture: true };
    let scrubbing = false;

    function onMouseMove(e2: MouseEvent) {
      const overlayInteraction = overlayInteractionRef.current;
      if (overlayInteraction == null) return;
      if (!scrubbing) {
        scrubbing = true;
        onScrubbingChange(true);
        setTextDrag({ overlayId: overlayClip.overlayId, rows: textLaneRowsRef.current });
      }
      const mouseDragTimelinePos = seekToMouse(e2);
      onUpdateOverlayClip(overlayClip.overlayId, (clip) => {
        if (overlayInteraction.mode === 'start') {
          const delta = mouseDragTimelinePos - overlayInteraction.pointerStart;
          return {
            ...clip,
            start: Math.max(0, Math.min(overlayInteraction.start + delta, overlayInteraction.end - minTextOverlayDuration)),
          };
        }

        if (overlayInteraction.mode === 'move') {
          const duration = overlayInteraction.end - overlayInteraction.start;
          const delta = mouseDragTimelinePos - overlayInteraction.pointerStart;
          const nextStart = Math.max(
            0,
            Math.min(
              overlayInteraction.start + delta,
              fileDurationNonZero - duration,
            ),
          );
          return {
            ...clip,
            start: nextStart,
            end: nextStart + duration,
          };
        }

        const delta = mouseDragTimelinePos - overlayInteraction.pointerStart;
        return {
          ...clip,
          end: Math.min(fileDurationNonZero, Math.max(overlayInteraction.end + delta, overlayInteraction.start + minTextOverlayDuration)),
        };
      }, undo);
    }

    function onMouseUp() {
      overlayInteractionRef.current = undefined;
      releaseCursor();
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('blur', onMouseUp);
      window.removeEventListener('mousemove', onMouseMove);
      if (scrubbing) {
        onScrubbingChange(false);
        setTextDrag(undefined);
      }
    }

    window.addEventListener('mouseup', onMouseUp, { once: true });
    window.addEventListener('blur', onMouseUp, { once: true });
    window.addEventListener('mousemove', onMouseMove);
  }, [fileDurationNonZero, getMouseLanePos, getMouseTimelinePos, onScrubbingChange, onSelectOverlay, onUpdateOverlayClip, placePlayhead, seekAbs, seekToMouse, timelineMap]);

  const onRetimeHandleMouseDown = useCallback((segId: string, event: ReactMouseEvent<HTMLElement>) => {
    const retimed = retimeSegments.find(({ seg }) => seg.segId === segId);
    if (retimed == null) return;
    const { seg, index } = retimed;
    const scroller = timelineScrollerRef.current;
    const wrapper = timelineWrapperRef.current;
    if (event.button !== 0 || scroller == null || wrapper == null) return;
    event.preventDefault();
    event.stopPropagation();
    setCurrentSegIndex(index);

    const committedSpeed = getSegmentSpeed(seg);
    const sourceDuration = seg.end - seg.start;
    const dragScaleDuration = timelineMapRef.current.displayDuration;
    const pixelsPerSecond = wrapper.offsetWidth / dragScaleDuration;
    const pointerStart = event.clientX + scroller.scrollLeft;
    const startX = event.clientX;
    let pointerX = event.clientX;
    let nextSpeed = committedSpeed;

    const update = () => {
      const deltaSeconds = (pointerX + scroller.scrollLeft - pointerStart) / pixelsPerSecond;
      nextSpeed = getSpeedForOutputDuration(sourceDuration, (sourceDuration / committedSpeed) + deltaSeconds);
      setRetimeDrag({ segId: seg.segId, speed: nextSpeed, scaleDuration: dragScaleDuration });
    };
    setRetimeDrag({ segId: seg.segId, speed: committedSpeed, scaleDuration: dragScaleDuration });
    const releaseCursor = holdDragCursor('ew-resize');

    // Dragging toward (or past) either edge scrolls the timeline so the drag can continue.
    let frame = requestAnimationFrame(function autoScroll() {
      const rect = scroller.getBoundingClientRect();
      const step = getRetimeAutoScrollStep({ pointerX, startX, left: rect.left, right: rect.right });
      if (step !== 0) {
        const before = scroller.scrollLeft;
        scroller.scrollLeft += step;
        if (scroller.scrollLeft !== before) update();
      }
      frame = requestAnimationFrame(autoScroll);
    });

    const listeners = new AbortController();
    // One commit per drag keeps undo to a single step; Escape cancels.
    const finish = (commit: boolean) => {
      cancelAnimationFrame(frame);
      listeners.abort();
      releaseCursor();
      setRetimeDrag(undefined);
      if (commit && nextSpeed !== committedSpeed) onChangeSegmentSpeed(seg.segId, nextSpeed);
    };
    window.addEventListener('mousemove', (moveEvent) => {
      pointerX = moveEvent.clientX;
      update();
    }, { signal: listeners.signal });
    window.addEventListener('mouseup', () => finish(true), { signal: listeners.signal });
    // Alt+Tab mid-drag: the mouse may be let go elsewhere, so the drag ends (as it is) when the window loses focus.
    window.addEventListener('blur', () => finish(true), { signal: listeners.signal });
    window.addEventListener('keydown', (keyEvent) => {
      if (keyEvent.key !== 'Escape') return;
      keyEvent.stopPropagation();
      finish(false);
    }, { capture: true, signal: listeners.signal });
  }, [onChangeSegmentSpeed, retimeSegments, setCurrentSegIndex]);

  // Steady like clipHandlers, for the clip blocks and the speed bands: these change with every edit.
  const edgeHandlers = useStableHandlers({ onTrimHandleMouseDown, onRetimeHandleMouseDown });

  const onOverlayContextMenu = useCallback((overlayClip: OverlayClip) => (event: ReactMouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectOverlay(overlayClip.overlayId);
    openMenu({
      at: { x: event.clientX, y: event.clientY },
      items: [{
        // In simple mode a "clip" is a part of the recording; the lane just says "Text".
        label: overlayClip.type === 'magnify' ? t('Remove Magnify') : (simpleMode ? t('Delete text') : t('Delete text clip')),
        click: () => onDeleteOverlayClip(overlayClip.overlayId),
      }],
    });
  }, [onDeleteOverlayClip, onSelectOverlay, simpleMode, t]);

  const onMouseMove = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    // The time under the pointer shows only while nothing is being dragged (the playhead, a clip's edge…).
    if (mouseDownRef.current || e.buttons !== 0) hoverStore.set(undefined);
    else hoverStore.set(getMouseLanePos(e.nativeEvent));
    e.preventDefault();
  }, [getMouseLanePos, hoverStore]);

  const onMouseOut = useCallback(() => hoverStore.set(undefined), [hoverStore]);

  const contextMenuTemplate = useMemo(() => [
    { label: simpleMode ? t('Start a clip at the playhead') : t('Start current segment at current time'), click: setCutStart, keys: menuKeys?.setCutStart },
    { label: simpleMode ? t('End the clip at the playhead') : t('End current segment at current time'), click: setCutEnd, keys: menuKeys?.setCutEnd },
    { type: 'separator' as const },
    { label: simpleMode ? t('Go to a time…') : t('Seek to timecode'), click: goToTimecode, keys: menuKeys?.goToTimecode },
  ], [goToTimecode, menuKeys, setCutEnd, setCutStart, simpleMode, t]);

  useContextMenu(timelineScrollerRef, contextMenuTemplate);

  const onGenerateOverviewWaveformClick2 = useCallback<MouseEventHandler<HTMLButtonElement>>((e) => {
    e.preventDefault(); // todo this doesn't work. dunno why
    onGenerateOverviewWaveformClick();
  }, [onGenerateOverviewWaveformClick]);

  const showTextLane = hasVideo || overlayClips.length > 0;
  const noneTicked = cutSegments.some((seg) => seg.end != null) && cutSegments.every((seg) => seg.end == null || !seg.selected);
  // The waveform lane keeps its height whether it shows the waveform or the "zoom in" hint, so zooming
  // doesn't resize the preview.
  // (Simple mode has its own audio track under the clips instead.)
  const showWaveformLane = waveformEnabled && !simpleMode;
  const showWaveformHint = showWaveformLane && !shouldShowWaveform;
  const showWaveforms = showWaveformLane && shouldShowWaveform && (waveforms.length > 0 || overviewWaveform != null);
  const lanePx = scrollerWidth * (laneWidthPercent / 100);
  // The visible stretch of the lanes, and of the recording: retimed clips stretch or squeeze the lanes, so it's mapped
  // from them rather than taken as a fixed share of the file. With clips out of order in view there are several
  // stretches: the filmstrip's denser frames are for the longest, and the ruler's times for the recording's own strip.
  const visibleLaneEnd = lanePx > 0 ? Math.min(laneDuration, visibleLaneStart + (scrollerWidth / lanePx) * laneDuration) : undefined;
  const mainRange = arranged && visibleLaneEnd != null ? getMainSourceRange(timelineMap, visibleLaneStart, visibleLaneEnd) : undefined;
  const visibleStart = mainRange?.start ?? timelineMap.toSource(visibleLaneStart);
  const visibleEnd = mainRange?.end ?? (visibleLaneEnd != null ? timelineMap.toSource(visibleLaneEnd) : (zoomWindowEndTime ?? fileDurationNonZero));
  const visibleStrip = arranged && visibleLaneEnd != null ? getVisibleStrip(timelineMap, visibleLaneStart, visibleLaneEnd) : undefined;
  const keyFramesInZoomWindow = useMemo(() => {
    if (zoomWindowLength == null) return [];
    const ranges = arranged && visibleLaneEnd != null ? getSourceRanges(timelineMap, visibleLaneStart, visibleLaneEnd) : [{ start: visibleStart, end: visibleStart + zoomWindowLength }];
    return neighbouringKeyFrames.filter((f) => ranges.some(({ start, end }) => f.time >= start && f.time <= end));
  }, [arranged, neighbouringKeyFrames, timelineMap, visibleLaneEnd, visibleLaneStart, visibleStart, zoomWindowLength]);
  // Don't show keyframes if too packed together (at current zoom)
  // See https://github.com/mifi/lossless-cut/issues/259
  const areKeyframesTooClose = keyFramesInZoomWindow.length > zoom * 200;
  // Each keyframe on the recording's strip, and again on a clip shown out of order that holds it.
  const keyframeMarks = useMemo(() => (shouldShowKeyframes ? keyFramesInZoomWindow.flatMap((f) => [
    { key: String(f.time), left: toLanePercent(f.time) },
    ...timelineMap.pieces.flatMap((piece) => (piece.segId != null && f.time >= piece.sourceStart && f.time < piece.sourceEnd ? [{ key: `${piece.segId}:${f.time}`, left: (timelineMap.segmentToDisplay(piece.segId, f.time) / laneDuration) * 100 }] : [])),
  ]) : []), [keyFramesInZoomWindow, laneDuration, shouldShowKeyframes, timelineMap, toLanePercent]);
  const pxToTime = useCallback((px: number) => timelineMap.toSource((px / Math.max(lanePx, 1)) * laneDuration), [laneDuration, lanePx, timelineMap]);
  // For the sound under the clips: which clips are shown out of order, and the one at a place on the lanes.
  const movedClips = useMemo(() => {
    const ids = new Set(timelineMap.pieces.flatMap((piece) => (piece.segId != null ? [piece.segId] : [])));
    if (ids.size === 0) return undefined;
    return { ids, atPx: (px: number) => timelineMap.movedSegmentAt((px / Math.max(lanePx, 1)) * laneDuration) };
  }, [laneDuration, lanePx, timelineMap]);
  // The filmstrip: tiles of the video's shape at the clip blocks' height, side by side, made only for the visible
  // stretch and a few tiles either side (in steps of 8 tiles, so scrolling re-renders them rarely).
  const filmstrip = useFilmstripSnapshot(filmstripSource);
  // (The simple editor shows none while it cuts clips away.)
  const showFilm = !invertCutSegments || !simpleMode;
  const filmTileWidth = filmTileHeight * (filmstrip.aspect ?? 16 / 9);
  const filmStepPx = filmTileWidth * 8;
  const visibleStartPx = (visibleLaneStart / laneDuration) * lanePx;
  const filmFromPx = (Math.floor(visibleStartPx / filmStepPx) - 1) * filmStepPx;
  const filmToPx = (Math.ceil((visibleStartPx + scrollerWidth) / filmStepPx) + 1) * filmStepPx;
  const filmTiles = useMemo(() => (showFilm && filmstrip.frames.length > 0
    ? getFilmTiles({ frames: filmstrip.frames, covered: filmstrip.covered, tileWidth: filmTileWidth, fromPx: filmFromPx, toPx: filmToPx, lanePx, pxToTime })
    : []), [filmFromPx, filmTileWidth, filmToPx, filmstrip.covered, filmstrip.frames, lanePx, pxToTime, showFilm]);
  // Each clip's own tiles, so frames coming in and scrolling redraw only the clips they show in (off-screen ones have none).
  const [lastClipTiles] = useState(() => ({ current: new Map<string, readonly FilmTile[]>() }));
  const clipTiles = useMemo(() => {
    const next = pickClipTiles(filmTiles, cutSegments.flatMap((seg) => {
      if (seg.end == null) return [];
      const segLanePercent = getSegmentLanePercent(seg.segId);
      // From where it's drawn now to where it is: all of what a glide between them shows.
      const shown = glide.edges.get().get(seg.segId);
      const start = Math.min(seg.start, shown?.start ?? seg.start);
      const end = Math.max(seg.end, shown?.end ?? seg.end);
      return [{ id: seg.segId, left: (segLanePercent(start) / 100) * lanePx, right: (segLanePercent(end) / 100) * lanePx }];
    }), lastClipTiles.current);
    lastClipTiles.current = next;
    return next;
  }, [cutSegments, filmTiles, getSegmentLanePercent, glide.edges, lanePx, lastClipTiles]);
  // The filmstrip does what's in view first, and makes denser frames when zoomed in past its own: as dense as the
  // most stretched part of the view needs (a slowed clip's tiles each span less of the recording).
  const { setView: setFilmstripView } = filmstripSource;
  const filmTileSeconds = lanePx > 0 ? ((laneDuration / lanePx) * filmTileWidth) / getMaxScale(timelineMap, visibleStart, visibleEnd) : 0;
  useEffect(() => {
    if (!showFilm || !(filmTileSeconds > 0) || !(visibleEnd > visibleStart)) return;
    const tileTimes = getFilmTileSlots({ tileWidth: filmTileWidth, fromPx: visibleStartPx, toPx: visibleStartPx + scrollerWidth, lanePx, pxToTime }).map((slot) => slot.time);
    setFilmstripView({ from: visibleStart, to: visibleEnd, tileSeconds: filmTileSeconds, tileTimes });
  }, [filmTileSeconds, filmTileWidth, lanePx, pxToTime, scrollerWidth, setFilmstripView, showFilm, visibleEnd, visibleStart, visibleStartPx]);

  const formatHoverLabel = useCallback((lanePos: number) => {
    const time = timelineMap.toSource(lanePos) + startTimeOffset;
    return simpleMode ? formatClockTime(time, { decimals: 2, showHours: fileDurationNonZero >= 3600 }) : formatTimeAndFrames(time);
  }, [fileDurationNonZero, formatTimeAndFrames, simpleMode, startTimeOffset, timelineMap]);
  const hoverMarker = useMemo(() => (
    <HoverMarker store={hoverStore} visible={isFileOpened && !playing} laneDuration={laneDuration} formatLabel={formatHoverLabel} />
  ), [formatHoverLabel, hoverStore, isFileOpened, laneDuration, playing]);

  return (
    <div className={styles['timeline']}>
      {/* The lane labels are decoration; the audio track's controls are real buttons, so only the labels are hidden. */}
      <div className={styles['gutter']}>
        <div style={{ height: rulerHeight }} aria-hidden />
        {showWaveformLane && <div className={styles['laneLabel']} style={{ height: waveformHeight }} aria-hidden>{t('Audio')}</div>}
        {showTextLane && <div className={styles['laneLabel']} style={{ height: textHeight, transition: laneHeightTransition }} aria-hidden>{t('On top')}</div>}
        <div className={styles['laneLabel']} style={{ height: clipsHeight, transition: laneHeightTransition }} aria-hidden>{simpleMode ? t('Clips') : t('Segments')}</div>
        {showAudioLane && <div style={{ height: audioHeight, display: 'flex', flexDirection: 'column', transition: laneHeightTransition }}>{audioHeader}</div>}
        {showSoundLane && <div className={styles['laneLabel']} style={{ height: soundHeight + 1 }} aria-hidden><FiMusic /></div>}
      </div>

      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions,jsx-a11y/mouse-events-have-key-events */}
      <div
        className={styles['tracks']}
        onMouseDown={onMouseDown}
        onMouseMove={onMouseMove}
        // eslint-disable-next-line jsx-a11y/mouse-events-have-key-events
        onMouseOut={onMouseOut}
      >
        <div
          // Sized by the window, never by the (zoomed, many times wider) lane inside it.
          style={{ overflowX: 'scroll', overflowY: 'hidden', contain: 'inline-size' }}
          className="hide-scrollbar"
          // Its width tells how many pixels a time gap takes (I and O don't snap across a gap you can see).
          data-timeline-scroller=""
          onWheel={onWheel}
          onScroll={onTimelineScroll}
          ref={timelineScrollerRef}
        >
          {/* In pixels once the scroller's width is known (offsetWidth, rounded), so what's placed in percent (clips,
              ruler, texts) and what's placed in pixels (playhead, filmstrip tiles, audio track) agree: far zoomed in,
              the scroller's fraction of a pixel put them hundreds of pixels apart. */}
          <div style={{ width: scrollerWidth > 0 ? lanePx : `${laneWidthPercent}%`, position: 'relative' }}>
            <TimelineRuler
              toLanePercent={toLanePercent}
              lanePx={lanePx}
              laneDuration={laneDuration}
              visibleStart={visibleStrip?.start ?? visibleStart}
              visibleEnd={visibleStrip?.end ?? visibleEnd}
              fileDuration={fileDurationNonZero}
              height={rulerHeight}
            >
              {hoverMarker}
            </TimelineRuler>

            {showWaveformHint && (
              <div className={styles['waveformHint']} style={{ height: waveformHeight }}>
                {t('Zoom in more to view waveform')}
                <Button size="sm" onClick={onGenerateOverviewWaveformClick2}>{t('Load overview')}</Button>
              </div>
            )}
            {showWaveformLane && !showWaveformHint && !showWaveforms && <div style={{ height: waveformHeight }} className={styles['loading-bg']} />}
            {showWaveforms && (
              <Waveforms
                timelineMap={timelineMap}
                laneDuration={laneDuration}
                fileDurationNonZero={fileDurationNonZero}
                waveforms={waveforms}
                overviewWaveform={overviewWaveform}
                zoom={zoom}
                darkMode={darkMode}
                height={waveformHeight}
              />
            )}

            {showTextLane && (
              <div className={styles['lane']} style={{ height: textHeight, transition: laneHeightTransition }}>
                {overlayClips.map((overlayClip) => {
                  // On a clip shown out of order, it's drawn over that clip (the first in the export's order it starts in).
                  const owner = segmentLanePercents != null ? cutSegments.find((seg) => seg.end != null && overlayClip.start >= seg.start && overlayClip.start < seg.end) : undefined;
                  const movedOwner = owner != null && timelineMap.pieces.some((piece) => piece.segId === owner.segId) ? owner : undefined;
                  const overlayLanePercent = movedOwner != null ? getSegmentLanePercent(movedOwner.segId) : toLanePercent;
                  const left = movedOwner != null ? `${overlayLanePercent(overlayClip.start)}%` : calculateTimelinePercent(overlayClip.start);
                  const width = `${Math.max(overlayLanePercent(overlayClip.end) - overlayLanePercent(overlayClip.start), 0.5)}%`;
                  const selected = overlayClip.overlayId === selectedOverlayId;
                  const laneRow = textLaneRows.get(overlayClip.overlayId);
                  // Sharing its time with other texts: one row of the lane rather than all of it.
                  const stacked = laneRow != null && laneRow.rows > 1 ? getStackedTextGeometry(laneRow, textHeight) : undefined;
                  const deleteLabel = overlayClip.type === 'magnify' ? t('Remove Magnify') : (simpleMode ? t('Delete text') : t('Delete text clip'));

                  return (
                    <div
                      key={overlayClip.overlayId}
                      role="button"
                      tabIndex={-1}
                      // In the taller lane a row has room for the usual look; a slim row gets the small one.
                      className={[styles['textClip'], ...(selected ? [styles['textClipSelected']] : []), ...(stacked != null && !tallTextLane ? [styles['textClipStacked']] : [])].join(' ')}
                      title={overlayClip.type === 'text' ? overlayClip.text : t('Magnify')}
                      onMouseDown={onOverlayMouseDown(overlayClip, 'move')}
                      onContextMenuCapture={onOverlayContextMenu(overlayClip)}
                      style={stacked != null ? { left, width, top: stacked.top, bottom: 'auto', height: stacked.height } : { left, width }}
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={t('Change when the text starts')}
                        className={[styles['textClipHandle'], styles['textClipHandleStart']].join(' ')}
                        onMouseDown={onOverlayMouseDown(overlayClip, 'start')}
                      />
                      <div className={styles['textClipLabel']} style={{ marginRight: selected ? (stacked != null ? 18 : 28) : 8 }}>{overlayClip.type === 'magnify' ? <><FiZoomIn style={{ verticalAlign: '-2px', marginRight: 3 }} aria-hidden />{t('Magnify')}</> : (overlayClip.text || t('Text'))}</div>
                      {selected && (
                        // A smaller button fits a stacked row.
                        <LaneDeleteButton title={deleteLabel} onDelete={() => onDeleteOverlayClip(overlayClip.overlayId)} style={stacked != null ? { right: 3, width: stacked.height, height: stacked.height } : undefined} />
                      )}
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={t('Change when the text ends')}
                        className={[styles['textClipHandle'], styles['textClipHandleEnd']].join(' ')}
                        onMouseDown={onOverlayMouseDown(overlayClip, 'end')}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            <div
              className={[styles['lane'], styles['clipLane']].join(' ')}
              style={{ height: clipsHeight, transition: [darkModeTransition, laneHeightTransition].filter(Boolean).join(', ') }}
              ref={timelineWrapperRef}
            >
              {showFilm && filmstrip.frames.length > 0 && <FilmTape tiles={filmTiles} loading={!filmstrip.done} />}

              {/* Keeping clips, the gaps are just empty track: the clip blocks already show what is kept. */}
              {invertCutSegments && inverseCutSegments.map((seg, i) => (
                <BetweenSegments
                  key={seg.segId}
                  number={i + 1}
                  left={toLanePercent(seg.start)}
                  width={toLanePercent(seg.end) - toLanePercent(seg.start)}
                  filmTiles={filmTiles}
                  filmLoading={!filmstrip.done}
                  lanePx={lanePx}
                  instant={retimeDragging || segmentDragging}
                />
              ))}

              {cutSegments.map((seg, i) => {
                // With no clip ticked, the export takes all of them (useSegments).
                const selected = invertCutSegments || seg.selected || noneTicked;
                const ownTiles = clipTiles.get(seg.segId);
                const hasTiles = ownTiles != null && ownTiles.length > 0;

                return (
                  <TimelineSeg
                    key={seg.segId}
                    seg={seg}
                    glide={glide}
                    segNum={i}
                    onSegClick={clipHandlers.onSegClick}
                    isActive={i === currentSegIndexSafe}
                    picked={pickedClipIds?.includes(seg.segId) ?? false}
                    toLanePercent={getSegmentLanePercent(seg.segId)}
                    instant={retimeDragging || segmentDragging}
                    invertCutSegments={invertCutSegments}
                    formatTimecode={formatTimecode}
                    selected={selected}
                    speedControlsVisible={speedControlsSegmentIds.has(seg.segId)}
                    onEditSpeed={clipHandlers.onEditSpeed}
                    onRemoveSpeed={clipHandlers.onRemoveSpeed}
                    onToggleSpeedControls={clipHandlers.onToggleSpeedControls}
                    onEditCrop={clipHandlers.onEditCrop}
                    onEditVolume={clipHandlers.onEditVolume}
                    filmTiles={hasTiles ? ownTiles : noTiles}
                    filmLoading={hasTiles && !filmstrip.done}
                    lanePx={hasTiles ? lanePx : 0}
                    onTrimHandleMouseDown={edgeHandlers.onTrimHandleMouseDown}
                    onRemove={clipHandlers.onRemove}
                    removeKeys={removeSegmentKeys}
                    speedKeys={menuKeys?.changeSpeed}
                    cropKeys={menuKeys?.crop}
                  />
                );
              })}

              {retimeSegments.map(({ seg, index }) => {
                const dragging = retimeDrag?.segId === seg.segId;
                const speed = dragging ? retimeDrag.speed : getSegmentSpeed(seg);
                return (
                  <SegmentRetimeBar
                    key={seg.segId}
                    segId={seg.segId}
                    index={index}
                    start={seg.start}
                    end={seg.end}
                    glide={glide}
                    toLanePercent={getSegmentLanePercent(seg.segId)}
                    speed={speed}
                    committedSpeed={getSegmentSpeed(seg)}
                    outputDuration={getSegmentOutputDuration({ ...seg, speed })}
                    isActive={index === currentSegIndexSafe}
                    dragging={dragging}
                    onHandleMouseDown={edgeHandlers.onRetimeHandleMouseDown}
                    onSelect={clipHandlers.onSegClick}
                    onChange={clipHandlers.onChangeSpeed}
                    onEdit={clipHandlers.onEditSpeed}
                    onRemove={clipHandlers.onRemoveSpeed}
                    onHide={clipHandlers.onToggleSpeedControls}
                  />
                );
              })}

              {shouldShowKeyframes && !areKeyframesTooClose && <KeyframeTicks marks={keyframeMarks} />}
            </div>

            {showAudioLane && (
              <AudioLane
                peaksStore={audioPeaks}
                trackGainDb={audioTrackGainDb}
                height={audioHeight}
                segments={cutSegments}
                glide={glide}
                activeIndex={currentSegIndexSafe}
                noneTicked={noneTicked}
                invertCutSegments={invertCutSegments}
                toLanePercent={toLanePercent}
                getSegmentLanePercent={getSegmentLanePercent}
                pxToTime={pxToTime}
                movedClips={movedClips}
                lanePx={lanePx}
                visibleStartPx={visibleStartPx}
                viewportPx={scrollerWidth}
                onClipClick={setCurrentSegIndex}
                onClipContextMenu={onEditClipVolume}
                quiet={recordingQuiet}
                pendingQuiet={pendingQuiet}
                onEditQuiet={onEditQuiet}
              />
            )}

            {showSoundLane && onChangeAddedSound != null && onEditSoundVolume != null && (
              <SoundLane
                sounds={addedSounds!}
                clips={exportedClipTimes ?? []}
                height={soundHeight}
                getSegmentLanePercent={getSegmentLanePercent}
                onChange={onChangeAddedSound}
                onEditVolume={onEditSoundVolume}
                markingSoundId={markingSoundId}
                onMarkEnd={onSoundMarkEnd}
                onAddQuiet={onAddSoundQuiet}
                onEditQuiet={onEditSoundQuiet}
              />
            )}

            {edgeSnapCue != null && (
              <div key={edgeSnapCue.id} className={styles['edgeSnapCue']} style={{ left: `${toLanePercent(edgeSnapCue.time)}%` }} aria-hidden />
            )}

            <Playhead playing={playing} timeStore={timeStore} getCurrentTime={getCurrentTime} calculateTimelinePos={calculatePlayheadPos} lanePx={lanePx} />
            {arrangeDrop != null && <div className={styles['arrangeDrop']} style={{ left: `${arrangeDrop.leftPercent}%` }} aria-hidden />}
          </div>
        </div>
      </div>
    </div>
  );
}

export default memo(Timeline);
