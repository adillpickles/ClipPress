import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { FiMusic, FiVolumeX, FiX } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import { peakBetween } from '../audioPeaks';
import type { AudioPeaks } from '../audioPeaks';
import type { AddedSound, QuietStretch } from '../types';
import type { ExportedClipTime } from '../addedSounds';
import { getAddedSoundFactor, getExportLength, getQuietFactor, getQuietFactorAt, getSoundPieces } from '../addedSounds';
import useAudioPeaks from '../hooks/useAudioPeaks';
import useUserSettings from '../hooks/useUserSettings';
import holdDragCursor from '../dragCursor';
import { dbToPercent } from '../util/audioGain';
import styles from './SoundLane.module.css';

/** The shortest an added sound can be trimmed to. */
const minSoundSeconds = 0.5;

export type SoundChange = (soundId: string, patch: Partial<AddedSound> | null, options?: { coalesceKey?: string, wholeGesture?: boolean }) => void;

/**
 * Turns lane percents into seconds of the finished video and back, along the exported clips as they're drawn: inside a
 * clip in proportion, in the grey between two clips at the seam between them.
 */
function useExportScale(clips: readonly ExportedClipTime[], getSegmentLanePercent: (segId: string) => (time: number) => number) {
  const placed = clips.map((clip) => {
    const toPercent = getSegmentLanePercent(clip.segId);
    return { ...clip, left: toPercent(clip.start), right: toPercent(clip.end) };
  });
  const toOutput = (percent: number) => {
    let best: { output: number, distance: number } | undefined;
    for (const clip of placed) {
      if (percent >= clip.left && percent <= clip.right) {
        return clip.outStart + (((percent - clip.left) / Math.max(1e-9, clip.right - clip.left)) * (clip.outEnd - clip.outStart));
      }
      const distance = percent < clip.left ? clip.left - percent : percent - clip.right;
      if (best == null || distance < best.distance) best = { output: percent < clip.left ? clip.outStart : clip.outEnd, distance };
    }
    return best?.output ?? 0;
  };
  return { placed, toOutput };
}

interface WaveShown {
  peaks: AudioPeaks | undefined,
  fileStart: number,
  fileEnd: number,
  factor: number,
  quiet: readonly QuietStretch[] | undefined,
}

/** Long pieces at a deep zoom: drawn up to a screen's width (the rest is off screen anyway). */
const getWaveWidth = (width: number) => Math.max(1, Math.min(4096, Math.round(width)));

function drawWave(ctx: CanvasRenderingContext2D, { width, height, dpr, peaks, fileStart, fileEnd, factor, quiet }: WaveShown & { width: number, height: number, dpr: number }) {
  const w = getWaveWidth(width);
  ctx.setTransform((dpr * width) / w, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, height);
  if (peaks == null) return;
  ctx.fillStyle = getComputedStyle(ctx.canvas).color;
  const mid = height / 2;
  const perPx = (fileEnd - fileStart) / w;
  for (let x = 0; x < w; x += 1) {
    const from = fileStart + (x * perPx);
    // A quiet part shows lower, a muted one flat.
    const h = Math.max(1, Math.min(1, peakBetween(peaks, from, from + perPx) * factor * getQuietFactorAt(quiet, from + (perPx / 2))) * (height - 2));
    ctx.fillRect(x, mid - (h / 2), 1, h);
  }
}

/** The waveform of a stretch of the sound, in a piece of its strip. */
function PieceWave({ peaks, fileStart, fileEnd, factor, quiet }: WaveShown) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The colour it's drawn in comes from the theme.
  const { darkMode } = useUserSettings();
  const dpr = window.devicePixelRatio || 1;
  // Drawn again only when what it shows changes, or its size (zooming the timeline): not with every render.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas == null) return undefined;
    let drawn: { width: number, height: number } | undefined;
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect();
      if (drawn?.width === width && drawn.height === height) return;
      drawn = { width, height };
      const w = getWaveWidth(width);
      if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
      if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx != null) drawWave(ctx, { width, height, dpr, peaks, fileStart, fileEnd, factor, quiet });
    };
    draw();
    // Called once the page is laid out and before it's painted, so a stretched wave never shows.
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [darkMode, dpr, factor, fileEnd, fileStart, peaks, quiet]);
  return <canvas ref={canvasRef} className={styles['wave']} aria-hidden />;
}

function SoundStrip({ sound, clips, getSegmentLanePercent, laneRef, onChange, onEditVolume, marking, onMarkEnd, onAddQuiet, onEditQuiet }: {
  sound: AddedSound,
  clips: readonly ExportedClipTime[],
  getSegmentLanePercent: (segId: string) => (time: number) => number,
  laneRef: React.RefObject<HTMLDivElement>,
  onChange: SoundChange,
  onEditVolume: (soundId: string, point: { x: number, y: number }) => void,
  /** "Mute a part" was pressed for this sound: the next drag across it marks the part, instead of sliding it. */
  marking: boolean,
  onMarkEnd?: (() => void) | undefined,
  /** A part to mute, in the sound file's seconds. */
  onAddQuiet?: ((soundId: string, start: number, end: number) => void) | undefined,
  onEditQuiet?: ((soundId: string, stretchAt: number, point: { x: number, y: number }) => void) | undefined,
}) {
  const { t } = useTranslation();
  const { peaks } = useAudioPeaks({ filePath: sound.path, streamIndex: sound.streamIndex, duration: sound.duration, enabled: true, cacheKey: `sound|${sound.path}|${sound.duration}` });
  const pieces = getSoundPieces(sound, clips);
  const { toOutput } = useExportScale(clips, getSegmentLanePercent);
  const name = sound.path.split(/[/\\]/).pop() ?? '';
  const factor = getAddedSoundFactor(sound);
  // The part being marked, in the file's seconds.
  const [pending, setPending] = useState<{ from: number, to: number }>();

  // Marking a part to mute (Alt + drag, or after "Mute a part"): from where the pointer is pressed to where it's let go.
  const onMarkPress = (e: ReactMouseEvent) => {
    const lane = laneRef.current;
    if (lane == null || onAddQuiet == null) return;
    const fileAt = (clientX: number) => {
      const percent = ((clientX - lane.getBoundingClientRect().left) / Math.max(1, lane.offsetWidth)) * 100;
      return Math.min(sound.end, Math.max(sound.start, sound.start + (toOutput(percent) - sound.at)));
    };
    const from = fileAt(e.clientX);
    let to = from;
    const release = holdDragCursor('crosshair');
    const onMove = (e2: MouseEvent) => {
      to = fileAt(e2.clientX);
      setPending({ from, to });
    };
    const listeners = new AbortController();
    const end = (mark: boolean) => {
      release();
      listeners.abort();
      setPending(undefined);
      if (mark && Math.abs(to - from) >= 0.05) onAddQuiet(sound.soundId, Math.min(from, to), Math.max(from, to));
      onMarkEnd?.();
    };
    window.addEventListener('mousemove', onMove, { signal: listeners.signal });
    window.addEventListener('mouseup', () => end(true), { signal: listeners.signal });
    window.addEventListener('blur', () => end(true), { signal: listeners.signal });
    // Escape calls the drag off: nothing is muted.
    window.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      end(false);
    }, { signal: listeners.signal, capture: true });
  };

  // Moving it (its body) or trimming an end: in seconds of the finished video, from where the pointer was pressed.
  const onPress = (mode: 'move' | 'start' | 'end') => (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (mode === 'move' && (marking || e.altKey)) {
      onMarkPress(e);
      return;
    }
    const lane = laneRef.current;
    if (lane == null) return;
    const percentAt = (clientX: number) => ((clientX - lane.getBoundingClientRect().left) / Math.max(1, lane.offsetWidth)) * 100;
    const pressOutput = toOutput(percentAt(e.clientX));
    const pressX = e.clientX;
    const exportLength = getExportLength(clips);
    const coalesceKey = `sound:${mode}:${Date.now()}`;
    let moved = false;
    const release = holdDragCursor(mode === 'move' ? 'grabbing' : 'ew-resize');
    const onMove = (e2: MouseEvent) => {
      if (!moved && Math.abs(e2.clientX - pressX) < 3) return;
      moved = true;
      const delta = toOutput(percentAt(e2.clientX)) - pressOutput;
      const length = sound.end - sound.start;
      if (mode === 'move') {
        onChange(sound.soundId, { at: Math.min(Math.max(0, sound.at + delta), Math.max(0, exportLength - minSoundSeconds)) }, { coalesceKey, wholeGesture: true });
      } else if (mode === 'start') {
        // Its start in the file moves with the pointer; where it ends stays.
        const start = Math.min(Math.max(0, sound.start + delta, sound.start - sound.at), sound.end - minSoundSeconds);
        onChange(sound.soundId, { start, at: sound.at + (start - sound.start) }, { coalesceKey, wholeGesture: true });
      } else {
        // From the end that shows: a sound longer than the video ends where the video does, and its handle is there.
        const shown = Math.min(length, Math.max(minSoundSeconds, exportLength - sound.at));
        const end = Math.min(sound.duration, Math.max(sound.start + minSoundSeconds, sound.start + shown + delta));
        onChange(sound.soundId, { end }, { coalesceKey, wholeGesture: true });
      }
    };
    const onUp = () => {
      release();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const onContextMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onEditVolume(sound.soundId, { x: e.clientX, y: e.clientY });
  };

  return (
    <>
      {pieces.map((piece, index) => {
        const toPercent = getSegmentLanePercent(piece.segId);
        const left = toPercent(piece.sourceStart);
        const width = toPercent(piece.sourceEnd) - left;
        const first = index === 0;
        const last = index === pieces.length - 1;
        return (
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <div
            key={`${piece.segId}:${piece.outStart}`}
            className={[styles['piece'], first ? styles['pieceFirst'] : '', last ? styles['pieceLast'] : '', marking ? styles['pieceMarking'] : ''].join(' ')}
            style={{ left: `${left}%`, width: `${width}%` }}
            data-sound-id={sound.soundId}
            onMouseDown={onPress('move')}
            onContextMenuCapture={onContextMenu}
          >
            <PieceWave peaks={peaks} fileStart={piece.fileStart} fileEnd={piece.fileEnd} factor={factor} quiet={sound.quiet} />
            {[...(sound.quiet ?? []), ...(pending != null ? [{ start: Math.min(pending.from, pending.to), end: Math.max(pending.from, pending.to), pending: true }] : [])].flatMap((stretch) => {
              // The part of it under this clip, as a share of the piece.
              const from = Math.max(stretch.start, piece.fileStart);
              const to = Math.min(stretch.end, piece.fileEnd);
              if (!(to > from)) return [];
              const share = (time: number) => ((time - piece.fileStart) / (piece.fileEnd - piece.fileStart)) * 100;
              const place = { left: `${share(from)}%`, width: `${share(to) - share(from)}%` };
              if ('pending' in stretch) return [<div key="pending" className={styles['quietPending']} style={place} aria-hidden />];
              const stretchFactor = getQuietFactor(stretch);
              return [(
                <div key={stretch.start} className={styles['quiet']} style={place}>
                  <button
                    type="button"
                    tabIndex={-1}
                    className={styles['quietButton']}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const rect = e.currentTarget.getBoundingClientRect();
                      onEditQuiet?.(sound.soundId, from, { x: rect.left + (rect.width / 2), y: rect.top });
                    }}
                    title={t('Stretch volume')}
                    aria-label={t('Stretch volume')}
                  >
                    {stretchFactor === 0 ? <FiVolumeX aria-hidden /> : `${Math.round(stretchFactor * 100)}%`}
                  </button>
                </div>
              )];
            })}
            {first && (
              <span className={styles['label']}>
                {sound.muted === true ? <FiVolumeX aria-hidden /> : <FiMusic aria-hidden />}
                <span className={styles['name']}>{name}</span>
                {sound.muted !== true && sound.gainDb != null && Math.abs(sound.gainDb) > 0.05 && <span>{dbToPercent(sound.gainDb)}%</span>}
              </span>
            )}
            {first && (
              <button type="button" tabIndex={-1} className={styles['remove']} aria-label={t('Remove this sound')} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onChange(sound.soundId, null); }}>
                <FiX aria-hidden />
              </button>
            )}
            {first && <button type="button" tabIndex={-1} className={[styles['handle'], styles['handleStart']].join(' ')} aria-label={t('Drag to change where the sound starts')} onMouseDown={onPress('start')} />}
            {last && <button type="button" tabIndex={-1} className={[styles['handle'], styles['handleEnd']].join(' ')} aria-label={t('Drag to change where the sound ends')} onMouseDown={onPress('end')} />}
          </div>
        );
      })}
    </>
  );
}

/**
 * The sounds added under the video (Beta 7): each plays straight through the finished video, so it's drawn under the
 * exported clips, one after the other, and not where the recording is grey.
 */
function SoundLane({ sounds, clips, height, getSegmentLanePercent, onChange, onEditVolume, markingSoundId, onMarkEnd, onAddQuiet, onEditQuiet }: {
  sounds: readonly AddedSound[],
  clips: readonly ExportedClipTime[],
  height: number,
  getSegmentLanePercent: (segId: string) => (time: number) => number,
  onChange: SoundChange,
  onEditVolume: (soundId: string, point: { x: number, y: number }) => void,
  /** The sound whose "Mute a part" was pressed: its next drag marks the part. */
  markingSoundId?: string | undefined,
  onMarkEnd?: (() => void) | undefined,
  onAddQuiet?: ((soundId: string, start: number, end: number) => void) | undefined,
  onEditQuiet?: ((soundId: string, stretchAt: number, point: { x: number, y: number }) => void) | undefined,
}) {
  const laneRef = useRef<HTMLDivElement>(null);
  // Marking is called off by Escape, or by pressing anywhere but on that sound.
  useEffect(() => {
    if (markingSoundId == null || onMarkEnd == null) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onMarkEnd();
    };
    const onMouseDown = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(`[data-sound-id="${CSS.escape(markingSoundId)}"]`) != null) return;
      onMarkEnd();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('mousedown', onMouseDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('mousedown', onMouseDown, true);
    };
  }, [markingSoundId, onMarkEnd]);
  return (
    <div ref={laneRef} className={styles['lane']} style={{ height }}>
      {sounds.map((sound) => (
        <SoundStrip key={sound.soundId} sound={sound} clips={clips} getSegmentLanePercent={getSegmentLanePercent} laneRef={laneRef} onChange={onChange} onEditVolume={onEditVolume} marking={sound.soundId === markingSoundId} onMarkEnd={onMarkEnd} onAddQuiet={onAddQuiet} onEditQuiet={onEditQuiet} />
      ))}
    </div>
  );
}

export default memo(SoundLane);
