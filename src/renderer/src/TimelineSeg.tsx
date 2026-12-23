import { memo, useCallback, useMemo } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import type { MotionStyle } from 'motion/react';
import { motion, AnimatePresence } from 'motion/react';
import { FaTrashAlt } from 'react-icons/fa';
import type { ColorInstance } from 'color';
import useTranslation from './hooks/useTranslation';

import useUserSettings from './hooks/useUserSettings';
import { useSegColors } from './contexts';
import { useShownEdges } from './hooks/useGlidingSegments';
import type { Glide } from './hooks/useGlidingSegments';
import type { FormatTimecode, StateSegment } from './types';
import { getSegmentSpeed } from './segmentSpeed';
import { fadeInArrivingFrame } from './filmstrip';
import type { FilmTile } from './filmstrip';
import styles from './TimelineSeg.module.css';
import { openMenu } from './components/Menu';
import { getClipVolumeMenuLabel } from './util/audioGain';
import formatClockTime from './util/clockTime';
import { getSegBadgeStyle, getSegColorVars } from './colors';


const markerButtonStyle: React.CSSProperties = { fontSize: 10, minWidth: 0, letterSpacing: '-.1em' };

function Marker({
  seg, segNum, color, isActive, selected, onClick, getTimePercent, formatTimecode,
}: {
  seg: StateSegment,
  segNum: number,
  color: ColorInstance,
  isActive: boolean,
  selected: boolean,
  onClick: () => void,
  getTimePercent: (a: number) => string,
  formatTimecode: FormatTimecode,
}) {
  const { darkMode, prefersReducedMotion, springAnimation } = useUserSettings();

  // In light, the badge of its card: dark digits on the pale hues, where white ones can't be read.
  const pinStyle = useMemo(() => (darkMode ? { background: color.saturate(0.2).lightness(40).string(), color: 'white' } : getSegBadgeStyle(color)), [color, darkMode]);

  const title = useMemo(() => {
    const parts = [formatTimecode({ seconds: seg.start, shorten: true })];
    if (seg.name) parts.push(seg.name);
    return parts.join(' ');
  }, [formatTimecode, seg.start, seg.name]);

  const style = useMemo<MotionStyle>(() => ({
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: getTimePercent(seg.start),
    width: 2,
    marginLeft: -1,
    overflow: 'visible',
    backgroundColor: 'var(--gray-12)',
  }), [getTimePercent, seg.start]);

  const borderColor = useMemo(() => {
    if (isActive) {
      if (darkMode) return 'rgba(255,255,255,0.5)';
      return 'rgba(0,0,0,0.5)';
    }
    return 'rgba(0,0,0,0)';
  }, [darkMode, isActive]);

  const segNumStyle = useMemo<React.CSSProperties>(() => ({
    borderRadius: '50%', backgroundColor: pinStyle.background, color: pinStyle.color, width: 14, height: 14, marginLeft: -7, flexShrink: 0, textAlign: 'center', border: `1px solid ${borderColor}`,
  }), [pinStyle, borderColor]);

  return (
    <motion.div
      style={style}
      layout={!prefersReducedMotion}
      layoutDependency={seg.start}
      transition={springAnimation}
      initial={{ opacity: 0, scale: 0 }}
      animate={{ opacity: selected ? 1 : (darkMode ? 0.5 : 0.7), scale: 1 }}
      exit={{ opacity: 0, scale: 0 }}
      title={title}
    >
      <div style={segNumStyle}>
        <div
          style={markerButtonStyle}
          role="button"
          onClick={() => onClick()}
        >
          {segNum + 1}
        </div>
      </div>
    </motion.div>
  );
}

const fadeInFilmTile = fadeInArrivingFrame(styles['arriving']!);

/** The filmstrip's tiles between two places on the lane (a clip block is a window onto the strip), placed in the block. */
function getClipTiles(tiles: readonly FilmTile[], leftPercent: number, rightPercent: number, lanePx: number) {
  const left = (leftPercent / 100) * lanePx;
  const right = (rightPercent / 100) * lanePx;
  return tiles.flatMap((tile) => (tile.url != null && tile.left < right && tile.left + tile.width > left
    ? [{ key: tile.left, url: tile.url, left: tile.left - left, width: tile.width }]
    : []));
}

function Film({ tiles, loading }: { tiles: ReturnType<typeof getClipTiles>, loading: boolean }) {
  return (
    <div className={styles['film']} aria-hidden>
      {tiles.map((tile) => (
        <img key={tile.key} ref={loading ? fadeInFilmTile : undefined} src={tile.url} alt="" draggable={false} style={{ left: tile.left, width: tile.width }} />
      ))}
    </div>
  );
}

/** The frames of a block that isn't a clip: a part kept between the segments cut away. */
export function ClipFilm({ tiles, loading, leftPercent, rightPercent, lanePx }: {
  tiles: readonly FilmTile[],
  loading: boolean,
  leftPercent: number,
  rightPercent: number,
  lanePx: number,
}) {
  const clipTiles = useMemo(() => getClipTiles(tiles, leftPercent, rightPercent, lanePx), [lanePx, leftPercent, rightPercent, tiles]);
  return clipTiles.length > 0 ? <Film tiles={clipTiles} loading={loading} /> : null;
}

function Segment({
  seg, segNum, color, isActive, picked, selected, onClick, getTimePercent, instant, formatTimecode, invertCutSegments, speedControlsVisible, onEditSpeed, onRemoveSpeed, onToggleSpeedControls, onEditCrop, onEditVolume, filmTiles, filmLoading, toLanePercent, lanePx, onTrimHandleMouseDown, onRemove, removeKeys, speedKeys, cropKeys,
}: {
  seg: Omit<StateSegment, 'end'> & { end: number },
  segNum: number,
  color: ColorInstance,
  isActive: boolean,
  /** Picked in the Clips panel for Delete. */
  picked: boolean,
  selected: boolean,
  onClick: () => void,
  getTimePercent: (a: number) => string,
  instant: boolean,
  formatTimecode: FormatTimecode,
  invertCutSegments: boolean,
  speedControlsVisible: boolean,
  onEditSpeed: (index: number) => void,
  onRemoveSpeed: (segmentId: string) => void,
  onToggleSpeedControls: (segmentId: string) => void,
  onEditCrop: (index: number) => void,
  onEditVolume?: ((index: number, point: { x: number, y: number }) => void) | undefined,
  filmTiles: readonly FilmTile[],
  filmLoading: boolean,
  toLanePercent: (time: number) => number,
  lanePx: number,
  onTrimHandleMouseDown: ((edge: 'start' | 'end', event: ReactMouseEvent<HTMLElement>) => void) | undefined,
  onRemove: ((index: number, wholeSegment?: true) => void) | undefined,
  removeKeys: string | undefined,
  /** The keys of the menu's Change speed… and Zoom / Crop…. */
  speedKeys: string | undefined,
  cropKeys: string | undefined,
}) {
  const { darkMode, prefersReducedMotion, springAnimation, simpleMode } = useUserSettings();
  const { t } = useTranslation();
  const { name } = seg;
  const speed = getSegmentSpeed(seg);
  // The speed controls are a band along the bottom of the block (Timeline), which also shows the %.
  const speedBand = speedControlsVisible && !invertCutSegments;

  const backgroundColor = useMemo(() => {
    // Same hue at a fixed tone, so every clip reads clearly whatever its palette colour. Excluded
    // clips (and all segments when cutting them away) stay faint; see also the hatching below.
    const base = color.saturationl(Math.min(color.saturationl(), 72));
    if (invertCutSegments || !selected) return darkMode ? base.lightness(34).alpha(0.4).string() : base.lightness(78).alpha(0.6).string();
    if (isActive) return darkMode ? base.lightness(54).alpha(0.95).string() : base.lightness(58).alpha(0.95).string();
    return darkMode ? base.lightness(44).alpha(0.88).string() : base.lightness(66).alpha(0.9).string();
  }, [darkMode, invertCutSegments, isActive, color, selected]);

  const excluded = invertCutSegments || !selected;

  const title = useMemo(() => {
    // Simple mode writes times as the Clips panel does ("0:04–0:16"), not as timecodes.
    const parts = simpleMode
      ? [`${formatClockTime(seg.start)}–${formatClockTime(seg.end)}`]
      : [
        formatTimecode({ seconds: seg.start, shorten: true }),
        `- ${formatTimecode({ seconds: seg.end, shorten: true })}`,
      ];
    if (name) parts.push(name);
    return parts.join(' ');
  }, [formatTimecode, name, seg.end, seg.start, simpleMode]);

  const badgeStyle = useMemo(() => getSegBadgeStyle(color), [color]);
  // Simple mode outlines the clip, and the selected one's glow and handles, in its own colour (TimelineSeg.module.css).
  const colorVars = useMemo(() => getSegColorVars(color), [color]);

  const wrapperStyle = useMemo<MotionStyle>(() => {
    const cutSectionWidth = `calc(${getTimePercent(seg.end)} - ${getTimePercent(seg.start)})`;
    return {
      position: 'absolute',
      top: 5,
      bottom: 5,
      left: getTimePercent(seg.start),
      width: cutSectionWidth,
      display: 'flex',
      alignItems: speedBand ? 'flex-start' : 'center',
      paddingTop: speedBand ? 2 : 0,
      originX: 0,
      boxSizing: 'border-box',
      color: darkMode || excluded ? 'var(--gray-12)' : 'rgba(0, 0, 0, 0.82)',
      overflow: 'hidden',
      borderRadius: 6,
      cursor: 'pointer',
      backgroundImage: excluded ? `repeating-linear-gradient(135deg, ${darkMode ? 'rgba(255, 255, 255, 0.07)' : 'rgba(0, 0, 0, 0.06)'} 0 5px, transparent 5px 10px)` : undefined,
      boxShadow: isActive
        ? `inset 0 0 0 2px ${darkMode ? 'rgba(255, 255, 255, 0.92)' : 'rgba(0, 0, 0, 0.7)'}`
        : `inset 0 0 0 1px ${darkMode ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.12)'}`,
    };
  }, [getTimePercent, seg.end, seg.start, darkMode, excluded, isActive, speedBand]);

  // The clip shows its own frames (see TimelineSeg.module.css), dimmed and striped when it's left out or cut away. The
  // simple editor cutting them away has the faint block of the clip that's removed.
  const simpleLook = !invertCutSegments || !simpleMode;
  const clipTiles = useMemo(() => (simpleLook ? getClipTiles(filmTiles, toLanePercent(seg.start), toLanePercent(seg.end), lanePx) : []), [filmTiles, lanePx, seg.end, seg.start, simpleLook, toLanePercent]);


  const onContextMenuCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (invertCutSegments) return;
    event.preventDefault();
    event.stopPropagation();
    onClick();
    const point = { x: event.clientX, y: event.clientY };
    // Simple mode keeps what belongs to a clip on the timeline (splitting has I, O, B and its button; the audio track
    // has the clip's volume; the speed band has its X and Ctrl+R); advanced mode has every speed and volume item.
    if (simpleMode) {
      openMenu({
        at: point,
        items: [
          { label: t('Change speed…'), keys: speedKeys, click: () => onEditSpeed(segNum) },
          { label: t('Zoom / Crop…'), keys: cropKeys, click: () => onEditCrop(segNum) },
          ...(onRemove != null ? [{ type: 'separator' as const }, { label: t('Remove clip'), keys: removeKeys, click: () => onRemove(segNum, true) }] : []),
        ],
      });
      return;
    }
    openMenu({
      at: point,
      items: [
        { label: t('Speed controls'), type: 'checkbox', checked: speedControlsVisible, click: () => onToggleSpeedControls(seg.segId) },
        { label: t('Change speed…'), keys: speedKeys, click: () => onEditSpeed(segNum) },
        { label: t('Remove speed change'), enabled: speed !== 1 || speedControlsVisible, click: () => onRemoveSpeed(seg.segId) },
        { type: 'separator' },
        { label: t('Zoom / Crop…'), keys: cropKeys, click: () => onEditCrop(segNum) },
        ...(onEditVolume != null ? [{ label: getClipVolumeMenuLabel(seg, t), click: () => onEditVolume(segNum, point) }] : []),
      ],
    });
  };

  if (simpleLook) {
    const hasFrames = clipTiles.length > 0;
    const showSpeed = speed !== 1 && !speedBand;
    return (
      <motion.div
        className={[styles['clip'], ...(picked && !isActive ? [styles['picked']] : []), ...(isActive ? [styles['active']] : []), ...(excluded ? [styles['excluded']] : []), ...(invertCutSegments ? [styles['cutAway']] : [])].join(' ')}
        style={{
          ...colorVars,
          position: 'absolute',
          top: 5,
          bottom: 5,
          left: getTimePercent(seg.start),
          width: `calc(${getTimePercent(seg.end)} - ${getTimePercent(seg.start)})`,
          originX: 0,
          boxSizing: 'border-box',
          overflow: 'hidden',
          borderRadius: 10,
          cursor: 'pointer',
          // Until the frames arrive (or for clips without video), the clip is a soft block of its colour.
          backgroundColor: hasFrames ? 'transparent' : backgroundColor,
        }}
        // An edit (I, O, undo…) moves the clip's edges at once, in the same frame as its audio and the waveform below:
        // a spring here trailed them by a quarter of a second. A new or removed clip only fades.
        transition={{ duration: prefersReducedMotion ? 0 : 0.12, ease: 'easeOut' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        role="button"
        onClick={onClick}
        data-segment-id={seg.segId}
        onContextMenuCapture={onContextMenuCapture}
        title={title}
      >
        {hasFrames && <Film tiles={clipTiles} loading={filmLoading} />}
        <div className={styles['tint']} aria-hidden />
        {/* Just the number, or the number on a dark label with the name and speed. */}
        <span className={[styles['pill'], ...(!name && !showSpeed ? [styles['pillBare']] : []), ...(segNum < 9 ? [styles['oneDigit']] : [])].join(' ')}>
          <span className={styles['num']} style={badgeStyle}>{segNum + 1}</span>
          {name && <span className={styles['name']}>{name}</span>}
          {showSpeed && <span className={styles['speed']}>{`${Math.round(speed * 100)}%`}</span>}
        </span>
        {isActive && !excluded && onTrimHandleMouseDown != null && (
          <>
            <button type="button" tabIndex={-1} className={[styles['handle'], styles['handleStart']].join(' ')} aria-label={t('Drag to change where the clip starts')} title={t('Drag to change where the clip starts')} onMouseDown={(e) => onTrimHandleMouseDown('start', e)} />
            <button type="button" tabIndex={-1} className={[styles['handle'], styles['handleEnd']].join(' ')} aria-label={t('Drag to change where the clip ends')} title={t('Drag to change where the clip ends')} onMouseDown={(e) => onTrimHandleMouseDown('end', e)} />
          </>
        )}
      </motion.div>
    );
  }

  return (
    <motion.div
      style={wrapperStyle}
      layout={!prefersReducedMotion && !instant}
      layoutDependency={`${seg.start}:${seg.end}`}
      transition={instant ? { duration: 0 } : springAnimation}
      initial={{ opacity: 0, scaleX: 0 }}
      animate={{ opacity: 1, scaleX: 1, backgroundColor }}
      exit={{ opacity: 0, scaleX: 0 }}
      role="button"
      onClick={onClick}
      data-segment-id={seg.segId}
      onContextMenuCapture={onContextMenuCapture}
      title={title}
    >
      {/* The block keeps its exact time width (very short clips can be narrower than the padding). */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 6px', minWidth: 0, width: '100%', boxSizing: 'border-box', overflow: 'hidden' }}>
        <div style={{ flexShrink: 0, minWidth: 20, height: 20, padding: '0 4px', boxSizing: 'border-box', borderRadius: 5, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, fontVariantNumeric: 'tabular-nums', background: darkMode ? 'rgba(0, 0, 0, 0.28)' : 'rgba(255, 255, 255, 0.55)' }}>{segNum + 1}</div>

        <AnimatePresence>
          {invertCutSegments && (
          <motion.div
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            exit={{ scale: 0 }}
            style={{ flexShrink: 1, display: 'flex' }}
          >
            <FaTrashAlt style={{ display: 'block', minWidth: '.4em', fontSize: 11 }} />
          </motion.div>
          )}
        </AnimatePresence>

        {name && <div style={{ flexShrink: 1, fontSize: 12, fontWeight: 600, minWidth: 0, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{name}</div>}

        {speed !== 1 && !speedBand && <div style={{ flexShrink: 0, marginLeft: 'auto', fontSize: 11, fontWeight: 600, opacity: 0.85, fontVariantNumeric: 'tabular-nums' }}>{`${Math.round(speed * 100)}%`}</div>}
      </div>
    </motion.div>
  );
}

function SegmentOrMarker({
  seg: segAsItIs, glide, toLanePercent, instant, isActive, picked = false, segNum, onSegClick, invertCutSegments, formatTimecode, selected, speedControlsVisible, onEditSpeed, onRemoveSpeed, onToggleSpeedControls, onEditCrop, onEditVolume, filmTiles, filmLoading, lanePx, onTrimHandleMouseDown, onRemove, removeKeys, speedKeys, cropKeys,
} : {
  seg: StateSegment,
  /** Where its edges are drawn meanwhile, when an edit moves them. */
  glide: Glide,
  toLanePercent: (time: number) => number,
  instant: boolean,
  isActive: boolean,
  picked?: boolean,
  segNum: number,
  onSegClick: (a: number) => void,
  invertCutSegments: boolean,
  formatTimecode: FormatTimecode,
  selected: boolean,
  speedControlsVisible: boolean,
  onEditSpeed: (index: number) => void,
  onRemoveSpeed: (segmentId: string) => void,
  onToggleSpeedControls: (segmentId: string) => void,
  onEditCrop: (index: number) => void,
  onEditVolume?: ((index: number, point: { x: number, y: number }) => void) | undefined,
  /** The tiles this clip shows; without any, `lanePx` doesn't matter (0). */
  filmTiles: readonly FilmTile[],
  /** The filmstrip is still being made: its tiles fade in as they show up. */
  filmLoading: boolean,
  lanePx: number,
  /** Start dragging an edge of the active clip. */
  onTrimHandleMouseDown?: ((edge: 'start' | 'end', event: ReactMouseEvent<HTMLElement>) => void) | undefined,
  /** Simple mode's clip menu: remove the clip (and the keys that do it, for the menu). */
  onRemove?: ((index: number, wholeSegment?: true) => void) | undefined,
  removeKeys?: string | undefined,
  speedKeys?: string | undefined,
  cropKeys?: string | undefined,
}) {
  const { getSegColor } = useSegColors();

  const { start, end } = useShownEdges(glide, segAsItIs.segId, segAsItIs.start, segAsItIs.end);
  const seg = useMemo(() => (start === segAsItIs.start && end === segAsItIs.end ? segAsItIs : { ...segAsItIs, start, end }), [end, segAsItIs, start]);

  const segColor = useMemo(() => getSegColor(segAsItIs), [getSegColor, segAsItIs]);

  const getTimePercent = useCallback((t: number) => `${toLanePercent(t)}%`, [toLanePercent]);

  const onThisSegClick = useCallback(() => onSegClick(segNum), [onSegClick, segNum]);

  if (seg.end != null) {
    return <Segment seg={seg as Omit<StateSegment, 'end'> & { end: number }} segNum={segNum} color={segColor} selected={selected} isActive={isActive} picked={picked} onClick={onThisSegClick} getTimePercent={getTimePercent} instant={instant} formatTimecode={formatTimecode} invertCutSegments={invertCutSegments} speedControlsVisible={speedControlsVisible} onEditSpeed={onEditSpeed} onRemoveSpeed={onRemoveSpeed} onToggleSpeedControls={onToggleSpeedControls} onEditCrop={onEditCrop} onEditVolume={onEditVolume} filmTiles={filmTiles} filmLoading={filmLoading} toLanePercent={toLanePercent} lanePx={lanePx} onTrimHandleMouseDown={onTrimHandleMouseDown} onRemove={onRemove} removeKeys={removeKeys} speedKeys={speedKeys} cropKeys={cropKeys} />;
  }

  return (
    <Marker seg={seg} segNum={segNum} color={segColor} selected={selected} isActive={isActive} onClick={onThisSegClick} getTimePercent={getTimePercent} formatTimecode={formatTimecode} />
  );
}

export default memo(SegmentOrMarker);
