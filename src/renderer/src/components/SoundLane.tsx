import { memo, useLayoutEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { FiMusic, FiVolumeX, FiX } from 'react-icons/fi';
import { useTranslation } from 'react-i18next';

import { peakBetween } from '../audioPeaks';
import type { AudioPeaks } from '../audioPeaks';
import type { AddedSound } from '../types';
import type { ExportedClipTime } from '../addedSounds';
import { getAddedSoundFactor, getExportLength, getSoundPieces } from '../addedSounds';
import useAudioPeaks from '../hooks/useAudioPeaks';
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

/** The waveform of a stretch of the sound, in a piece of its strip. */
function PieceWave({ peaks, fileStart, fileEnd, factor }: { peaks: AudioPeaks | undefined, fileStart: number, fileEnd: number, factor: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (canvas == null) return;
    const { width, height } = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // Long pieces at a deep zoom: drawn up to a screen's width (the rest is off screen anyway).
    const w = Math.max(1, Math.min(4096, Math.round(width)));
    if (canvas.width !== Math.round(w * dpr)) canvas.width = Math.round(w * dpr);
    if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx == null) return;
    ctx.setTransform((dpr * width) / w, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    if (peaks == null) return;
    ctx.fillStyle = getComputedStyle(canvas).color;
    const mid = height / 2;
    const perPx = (fileEnd - fileStart) / w;
    for (let x = 0; x < w; x += 1) {
      const from = fileStart + (x * perPx);
      const h = Math.max(1, Math.min(1, peakBetween(peaks, from, from + perPx) * factor) * (height - 2));
      ctx.fillRect(x, mid - (h / 2), 1, h);
    }
  });
  return <canvas ref={canvasRef} className={styles['wave']} aria-hidden />;
}

function SoundStrip({ sound, clips, getSegmentLanePercent, laneRef, onChange, onEditVolume }: {
  sound: AddedSound,
  clips: readonly ExportedClipTime[],
  getSegmentLanePercent: (segId: string) => (time: number) => number,
  laneRef: React.RefObject<HTMLDivElement>,
  onChange: SoundChange,
  onEditVolume: (soundId: string, point: { x: number, y: number }) => void,
}) {
  const { t } = useTranslation();
  const { peaks } = useAudioPeaks({ filePath: sound.path, streamIndex: undefined, duration: sound.duration, enabled: true, cacheKey: `sound|${sound.path}|${sound.duration}` });
  const pieces = getSoundPieces(sound, clips);
  const { toOutput } = useExportScale(clips, getSegmentLanePercent);
  const name = sound.path.split(/[/\\]/).pop() ?? '';
  const factor = getAddedSoundFactor(sound);

  // Moving it (its body) or trimming an end: in seconds of the finished video, from where the pointer was pressed.
  const onPress = (mode: 'move' | 'start' | 'end') => (e: ReactMouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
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
            className={[styles['piece'], first ? styles['pieceFirst'] : '', last ? styles['pieceLast'] : ''].join(' ')}
            style={{ left: `${left}%`, width: `${width}%` }}
            data-sound-id={sound.soundId}
            onMouseDown={onPress('move')}
            onContextMenuCapture={onContextMenu}
          >
            <PieceWave peaks={peaks} fileStart={piece.fileStart} fileEnd={piece.fileEnd} factor={factor} />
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
function SoundLane({ sounds, clips, height, getSegmentLanePercent, onChange, onEditVolume }: {
  sounds: readonly AddedSound[],
  clips: readonly ExportedClipTime[],
  height: number,
  getSegmentLanePercent: (segId: string) => (time: number) => number,
  onChange: SoundChange,
  onEditVolume: (soundId: string, point: { x: number, y: number }) => void,
}) {
  const laneRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={laneRef} className={styles['lane']} style={{ height }}>
      {sounds.map((sound) => (
        <SoundStrip key={sound.soundId} sound={sound} clips={clips} getSegmentLanePercent={getSegmentLanePercent} laneRef={laneRef} onChange={onChange} onEditVolume={onEditVolume} />
      ))}
    </div>
  );
}

export default memo(SoundLane);
