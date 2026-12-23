import type { AddedSound, QuietStretch } from './types';
import { getSegmentSpeed } from './segmentSpeed';

/** A clip of the export, in the export's order, with where it sits in the finished video. */
export interface ExportedClipTime {
  segId: string,
  /** The recording's seconds. */
  start: number,
  end: number,
  speed: number,
  /** Seconds of the finished video. */
  outStart: number,
  outEnd: number,
}

/** Where each exported clip sits in the finished video, one after the other. */
export function getExportedClipTimes(segments: readonly { segId: string, start: number, end?: number | undefined, speed?: number | undefined }[]): ExportedClipTime[] {
  let outStart = 0;
  return segments.flatMap((segment) => {
    if (segment.end == null || !(segment.end > segment.start)) return [];
    const speed = getSegmentSpeed(segment);
    const outEnd = outStart + ((segment.end - segment.start) / speed);
    const clip = { segId: segment.segId, start: segment.start, end: segment.end, speed, outStart, outEnd };
    outStart = outEnd;
    return [clip];
  });
}

export const getExportLength = (clips: readonly ExportedClipTime[]) => clips.at(-1)?.outEnd ?? 0;

/**
 * What an export puts into its files: the added sounds and the recording's quiet stretches, in either editor. When the
 * clips are what's cut away, the added sounds stay out: they play along the clips, which are then not in the video.
 */
export function getExportSounds<T extends { added: readonly unknown[] }>(sounds: T, invertCutSegments: boolean): T {
  return invertCutSegments && sounds.added.length > 0 ? { ...sounds, added: [] } : sounds;
}

export const hasExportSounds = ({ added, recordingQuiet }: { added: readonly unknown[], recordingQuiet: readonly unknown[] }) => added.length > 0 || recordingQuiet.length > 0;

/**
 * The finished video's time at a time of the recording: in the clip being played or looked at when it's that clip (a
 * copied clip is in the export twice), else the first exported clip there. Undefined outside every exported clip.
 */
export function getOutputTimeAt(clips: readonly ExportedClipTime[], time: number, segId?: string | undefined) {
  const inClip = (clip: ExportedClipTime) => time >= clip.start - 1e-6 && time < clip.end;
  const clip = (segId != null ? clips.find((candidate) => candidate.segId === segId && inClip(candidate)) : undefined) ?? clips.find((candidate) => inClip(candidate));
  if (clip == null) return undefined;
  return clip.outStart + ((Math.max(time, clip.start) - clip.start) / clip.speed);
}

/** The part of the sound file playing at a time of the finished video, if any. */
export function getSoundFileTime(sound: Pick<AddedSound, 'at' | 'start' | 'end'>, outputTime: number) {
  const fileTime = sound.start + (outputTime - sound.at);
  return fileTime >= sound.start && fileTime < sound.end ? fileTime : undefined;
}

/** Where a sound plays under each exported clip: the recording's stretch (the clip's own times) and the file's. */
export function getSoundPieces(sound: Pick<AddedSound, 'at' | 'start' | 'end'>, clips: readonly ExportedClipTime[]) {
  const soundEnd = sound.at + (sound.end - sound.start);
  return clips.flatMap((clip) => {
    const from = Math.max(clip.outStart, sound.at);
    const to = Math.min(clip.outEnd, soundEnd);
    if (!(to > from)) return [];
    return [{
      segId: clip.segId,
      sourceStart: clip.start + ((from - clip.outStart) * clip.speed),
      sourceEnd: clip.start + ((to - clip.outStart) * clip.speed),
      fileStart: sound.start + (from - sound.at),
      fileEnd: sound.start + (to - sound.at),
      outStart: from,
      outEnd: to,
    }];
  });
}

/** How loud a stretch plays (1 = as recorded): silent when muted, else its volume. */
export function getQuietFactor(stretch: QuietStretch) {
  if (stretch.muted === true || stretch.gainDb == null) return 0;
  return 10 ** (stretch.gainDb / 20);
}

/** The volume at a time of a sound with quiet stretches (its own seconds). */
export function getQuietFactorAt(quiet: readonly QuietStretch[] | undefined, time: number) {
  const stretch = quiet?.find((candidate) => time >= candidate.start && time < candidate.end);
  return stretch != null ? getQuietFactor(stretch) : 1;
}

/** An added sound's own volume (before its quiet stretches). */
export function getAddedSoundFactor(sound: Pick<AddedSound, 'gainDb' | 'muted'>) {
  if (sound.muted === true) return 0;
  return sound.gainDb != null ? 10 ** (sound.gainDb / 20) : 1;
}

/**
 * Adds a quiet stretch, replacing what it covers of others (the newest wins), merged with a touching one of the same
 * volume. Stretches shorter than a frame are dropped.
 */
export function addQuietStretch(quiet: readonly QuietStretch[] | undefined, stretch: QuietStretch): QuietStretch[] {
  const start = Math.min(stretch.start, stretch.end);
  const end = Math.max(stretch.start, stretch.end);
  const same = (a: QuietStretch) => (a.muted === true) === (stretch.muted === true) && a.gainDb === stretch.gainDb;
  let merged = { ...stretch, start, end };
  const rest: QuietStretch[] = [];
  for (const other of quiet ?? []) {
    if (same(other) && other.start <= merged.end + 1e-6 && other.end >= merged.start - 1e-6) {
      merged = { ...merged, start: Math.min(merged.start, other.start), end: Math.max(merged.end, other.end) };
    } else if (other.end <= start || other.start >= end) {
      rest.push(other);
    } else {
      // The parts of it outside the new stretch stay.
      if (other.start < start) rest.push({ ...other, end: start });
      if (other.end > end) rest.push({ ...other, start: end });
    }
  }
  return [...rest, merged].filter((candidate) => candidate.end - candidate.start >= 0.02).sort((a, b) => a.start - b.start);
}

/** Removes a quiet stretch (the one at a time): it plays as recorded again. */
export function removeQuietStretchAt(quiet: readonly QuietStretch[] | undefined, time: number) {
  return (quiet ?? []).filter((stretch) => !(time >= stretch.start && time < stretch.end));
}
