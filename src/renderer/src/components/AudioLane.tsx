import { memo, useLayoutEffect, useRef } from 'react';
import { FiVolumeX } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import { peakBetween } from '../audioPeaks';
import type { QuietStretch, StateSegment } from '../types';
import { getQuietFactor, getQuietFactorAt } from '../addedSounds';
import createClipLookup from '../clipLookup';
import type { AudioPeaksStore } from '../hooks/useAudioPeaks';
import { useShownSegments } from '../hooks/useGlidingSegments';
import type { Glide } from '../hooks/useGlidingSegments';
import { useStoredValue } from '../valueStore';
import { getPreviewGainFactor } from '../hooks/usePreviewAudioGain';
import { combineAudioGain, dbToPercent, isClipVolumeChanged } from '../util/audioGain';
import useUserSettings from '../hooks/useUserSettings';
import styles from './AudioLane.module.css';

/**
 * The audio track under the clips: the waveform, drawn only for the visible stretch (so zooming in costs
 * nothing), bright inside kept clips and faint elsewhere, with each clip outlined like on the clips lane.
 * The track volume scales the whole waveform, and a clip's own volume its stretch on top (as they play); a clip's
 * volume also shows as a small badge. Right-click a clip to change it.
 */
function AudioLane({ peaksStore, trackGainDb, height, segments: clipsAsTheyAre, glide, activeIndex, noneTicked, invertCutSegments, toLanePercent, getSegmentLanePercent, pxToTime, movedClips, lanePx, visibleStartPx, viewportPx, onClipContextMenu, onClipClick, quiet, pendingQuiet, onEditQuiet }: {
  peaksStore: AudioPeaksStore,
  /** The volume of the drawn track, under every clip's. */
  trackGainDb: number | undefined,
  height: number,
  segments: readonly StateSegment[],
  /** Where they're drawn meanwhile, when an edit moves their edges. */
  glide: Glide,
  activeIndex: number,
  /** With no clip ticked, the export takes all of them. */
  noneTicked: boolean,
  /** Clips are what's removed: the export is everything between them (and clip volumes don't apply). */
  invertCutSegments: boolean,
  toLanePercent: (time: number) => number,
  /** A clip's own placing, when some clips are shown out of the recording's order. */
  getSegmentLanePercent?: ((segId: string) => (time: number) => number) | undefined,
  pxToTime: (px: number) => number,
  /** Clips shown out of the recording's order: which they are, and the one drawn at a place on the lane (if any). */
  movedClips?: { ids: ReadonlySet<string>, atPx: (px: number) => string | undefined } | undefined,
  lanePx: number,
  visibleStartPx: number,
  viewportPx: number,
  /** Opens the clip's volume popover at a point on screen. */
  onClipContextMenu?: ((index: number, point: { x: number, y: number }) => void) | undefined,
  onClipClick?: ((index: number) => void) | undefined,
  /** Quiet or muted stretches of the sound (Beta 7), in the recording's seconds: drawn on each clip they're in. */
  quiet?: readonly QuietStretch[] | undefined,
  /** A stretch being dragged across the lane, in lane percent. */
  pendingQuiet?: { left: number, right: number } | undefined,
  /** Opens a stretch's volume popover. */
  onEditQuiet?: ((stretchAt: number, point: { x: number, y: number }) => void) | undefined,
}) {
  const { t } = useTranslation();
  const { darkMode } = useUserSettings();
  const peaks = useStoredValue(peaksStore);
  const segments = useShownSegments(glide, clipsAsTheyAre);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Within the lane: the scroll position can still be the one from before a zoom-out, and a canvas sticking out
  // past the lane's end would make the timeline scrollable beyond it.
  const canvasWidth = Math.max(0, Math.min(viewportPx, lanePx));
  const canvasLeft = Math.min(Math.max(0, visibleStartPx), Math.max(0, lanePx - canvasWidth));

  // Before the browser paints, so the waveform changes in the same frame as the clips above it (an edit, an undo).
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas == null || viewportPx <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(canvasWidth);
    const innerHeight = height - 10;
    // Resized only when its size changes: that reallocates it.
    if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
    if (canvas.height !== Math.round(innerHeight * dpr)) canvas.height = Math.round(innerHeight * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${innerHeight}px`;
    // Drawn by the CPU (willReadFrequently asks for that): a waveform this small takes it a millisecond, where the GPU's
    // first canvas of a session held up the page for over 150 ms while the recording opened.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx == null) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, innerHeight);
    if (peaks == null || lanePx <= 0) return;

    // In the theme's colours: drawn again when it's switched (darkMode below).
    const css = getComputedStyle(canvas);
    const kept = css.getPropertyValue('--accent-9').trim() || '#3bb3bd';
    const cut = css.getPropertyValue('--gray-9').trim() || '#6e6e6e';
    // The untouched whole-file placeholder isn't a clip: with "Removed" it removes nothing (the export keeps all).
    const clips = segments.filter((seg) => seg.end != null && !(invertCutSegments && seg.initial));
    const exported = clips.filter((seg) => noneTicked || seg.selected);
    // A moved clip's sound is under it where it was put; the place it came from is cut, like its picture above.
    const createClipAt = <T extends { segId: string, start: number, end?: number | undefined }>(list: readonly T[]) => {
      const unmovedAt = createClipLookup(movedClips != null ? list.filter((seg) => !movedClips.ids.has(seg.segId)) : list);
      return (px: number, time: number) => {
        const movedId = movedClips?.atPx(px);
        return movedId != null ? list.find((seg) => seg.segId === movedId) : unmovedAt(time);
      };
    };
    const exportedAt = createClipAt(exported);
    const isKept = invertCutSegments
      ? (_px: number, time: number) => !clips.some((seg) => time >= seg.start && time < seg.end!)
      : (px: number, time: number) => exportedAt(px, time) != null;
    // The selected clip wins where clips overlap, as in the preview.
    const active = segments[activeIndex];
    const ordered = active != null ? [active, ...segments.filter((seg) => seg !== active)] : segments;
    const louder = invertCutSegments ? [] : ordered.flatMap((seg) => (seg.end != null ? [{ segId: seg.segId, start: seg.start, end: seg.end, factor: getPreviewGainFactor(combineAudioGain(undefined, seg)) }] : []));
    const louderAt = createClipAt(louder);
    const trackFactor = getPreviewGainFactor(trackGainDb);
    const volumeAt = (px: number, time: number) => trackFactor * (louderAt(px, time)?.factor ?? 1) * getQuietFactorAt(quiet, time);

    const mid = innerHeight / 2;
    // One path per colour, filled once each.
    const keptBars = new Path2D();
    const cutBars = new Path2D();
    for (let x = 0; x < width; x += 1) {
      const px = canvasLeft + x;
      if (px > lanePx) break;
      const from = pxToTime(px);
      const to = pxToTime(px + 1);
      const middle = (from + to) / 2;
      const peak = Math.min(1, peakBetween(peaks, from, to) * volumeAt(px, middle));
      const h = Math.max(1, peak * (innerHeight - 2));
      (isKept(px, middle) ? keptBars : cutBars).rect(x, mid - h / 2, 1, h);
    }
    ctx.fillStyle = kept;
    ctx.globalAlpha = 0.95;
    ctx.fill(keptBars);
    ctx.fillStyle = cut;
    ctx.globalAlpha = 0.4;
    ctx.fill(cutBars);
    ctx.globalAlpha = 1;
  }, [activeIndex, canvasLeft, canvasWidth, darkMode, height, invertCutSegments, lanePx, movedClips, noneTicked, peaks, pxToTime, quiet, segments, trackGainDb, viewportPx]);

  /** A quiet stretch, on the clip that plays it. Where clips are cut away it's between them, and drawn once. */
  const renderQuiet = (stretch: QuietStretch, segId: string, from: number, to: number, getLanePercent: (time: number) => number) => {
    const left = getLanePercent(from);
    const factor = getQuietFactor(stretch);
    return (
      <div key={`${segId}:${stretch.start}`} className={styles['quiet']} style={{ left: `${left}%`, width: `${getLanePercent(to) - left}%` }}>
        <button
          type="button"
          className={styles['quietButton']}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onEditQuiet?.(from, { x: rect.left + rect.width / 2, y: rect.top });
          }}
          title={t('Stretch volume')}
          aria-label={t('Stretch volume')}
        >
          {factor === 0 ? <FiVolumeX aria-hidden /> : `${Math.round(factor * 100)}%`}
        </button>
      </div>
    );
  };

  return (
    <div className={styles['lane']} style={{ height }} data-audio-lane>
      <canvas ref={canvasRef} className={styles['canvas']} style={{ left: canvasLeft }} aria-hidden />
      {segments.map((seg, index) => {
        if (seg.end == null) return null;
        const segLanePercent = getSegmentLanePercent?.(seg.segId) ?? toLanePercent;
        const left = segLanePercent(seg.start);
        const width = segLanePercent(seg.end) - left;
        const exported = !invertCutSegments && (noneTicked || seg.selected);
        const volumeChanged = !invertCutSegments && isClipVolumeChanged(seg);
        return (
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
          <div
            key={seg.segId}
            className={[styles['clip'], ...(index === activeIndex ? [styles['clipActive']] : []), ...(!exported ? [styles['clipExcluded']] : [])].join(' ')}
            style={{ left: `${left}%`, width: `${width}%` }}
            onClick={() => onClipClick?.(index)}
            // Capture: the timeline's own menu listens on the scroller, which a bubbling event reaches first.
            onContextMenuCapture={(e) => {
              if (onClipContextMenu == null) return;
              e.preventDefault();
              e.stopPropagation();
              onClipContextMenu(index, { x: e.clientX, y: e.clientY });
            }}
            title={onClipContextMenu != null ? (quiet != null ? t('Drag to mute a part, right-click for volume') : t("Right-click to change this clip's volume")) : undefined}
          >
            {volumeChanged && (
              <button
                type="button"
                className={styles['badge']}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  // From the badge itself, so it also lands right when pressed with the keyboard.
                  const rect = e.currentTarget.getBoundingClientRect();
                  onClipContextMenu?.(index, { x: rect.left + rect.width / 2, y: rect.top });
                }}
                title={t('Clip volume')}
                aria-label={t('Clip volume')}
              >
                {seg.audioMuted ? <FiVolumeX aria-hidden /> : `${dbToPercent(seg.audioGainDb ?? 0)}%`}
              </button>
            )}
          </div>
        );
      })}
      {/* Over the clips: each stretch where a clip plays it (a moved or copied clip has its own place). */}
      {quiet?.flatMap((stretch) => (invertCutSegments ? [renderQuiet(stretch, 'recording', stretch.start, stretch.end, toLanePercent)] : segments.flatMap((seg) => {
        if (seg.end == null) return [];
        const from = Math.max(stretch.start, seg.start);
        const to = Math.min(stretch.end, seg.end);
        return to > from ? [renderQuiet(stretch, seg.segId, from, to, getSegmentLanePercent?.(seg.segId) ?? toLanePercent)] : [];
      })))}
      {pendingQuiet != null && <div className={styles['quietPending']} style={{ left: `${Math.min(pendingQuiet.left, pendingQuiet.right)}%`, width: `${Math.abs(pendingQuiet.right - pendingQuiet.left)}%` }} aria-hidden />}
    </div>
  );
}

export default memo(AudioLane);
