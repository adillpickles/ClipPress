import type { AddedSound, QuietStretch } from './types';
import type { ExportedClipTime } from './addedSounds';
import { getAddedSoundFactor, getQuietFactor } from './addedSounds';

/** A stretch of an exported file in seconds of the finished video (a file per clip covers its clip's stretch). */
export interface ExportWindow {
  outStart: number,
  outEnd: number,
}

const f = (n: number) => n.toFixed(4);

/** The sound made for a file that had none of its own (the recording's sound off, or a silent recording). */
export const addedSoundBitrate = 160_000;

/**
 * Where the recording's quiet stretches fall in an exported file (its own seconds): each through every exported clip
 * it's in, a copied clip as often as it's there.
 */
export function getRecordingQuietWindows(quiet: readonly QuietStretch[], clips: readonly ExportedClipTime[], window: ExportWindow) {
  return clips.flatMap((clip) => quiet.flatMap((stretch) => {
    const from = Math.max(stretch.start, clip.start);
    const to = Math.min(stretch.end, clip.end);
    if (!(to > from)) return [];
    const start = Math.max(window.outStart, clip.outStart + ((from - clip.start) / clip.speed)) - window.outStart;
    const end = Math.min(window.outEnd, clip.outStart + ((to - clip.start) / clip.speed)) - window.outStart;
    return end > start ? [{ start, end, factor: getQuietFactor(stretch) }] : [];
  }));
}

/** The part of an added sound playing in an exported file: from which file second, for how long, and how far in. */
export function getSoundPlacement(sound: Pick<AddedSound, 'at' | 'start' | 'end'>, window: ExportWindow) {
  const soundEnd = sound.at + (sound.end - sound.start);
  const from = Math.max(window.outStart, sound.at);
  const to = Math.min(window.outEnd, soundEnd);
  if (!(to > from)) return undefined;
  return { fileStart: sound.start + (from - sound.at), duration: to - from, delay: from - window.outStart };
}

/** Its quiet stretches in an exported file's seconds, given where it's placed there. */
function getSoundQuietWindows(sound: AddedSound, placement: NonNullable<ReturnType<typeof getSoundPlacement>>) {
  return (sound.quiet ?? []).flatMap((stretch) => {
    const start = Math.max(0, stretch.start - placement.fileStart) + placement.delay;
    const end = Math.min(placement.duration, stretch.end - placement.fileStart) + placement.delay;
    return end > start ? [{ start, end, factor: getQuietFactor(stretch) }] : [];
  });
}

const volumeWindows = (windows: readonly { start: number, end: number, factor: number }[]) => windows.map(({ start, end, factor }) => `volume=enable='between(t,${f(start)},${f(end)})':volume=${f(factor)}`);

/** An encoder for a sound codec FFmpeg named, the same codec where it can. */
function getEncoderFor(codec: string | undefined) {
  if (codec == null) return 'aac';
  if (codec === 'mp3') return 'libmp3lame';
  if (codec === 'opus') return 'libopus';
  if (codec === 'vorbis') return 'libvorbis';
  if (codec === 'flac' || codec.startsWith('pcm_')) return codec;
  return 'aac';
}

/**
 * The FFmpeg arguments that put the sounds into an exported file (Beta 7): its first sound track with the recording's
 * quiet stretches, and the added sounds mixed in where they play, the picture and any other tracks copied as they are.
 * Undefined when nothing changes in this file.
 */
export function buildSoundMixArgs({ inputPath, outputPath, duration, audioStreamCount, audioCodec, audioBitrate, sounds, recordingQuiet, clips, window, soundOnly }: {
  inputPath: string,
  outputPath: string,
  /** The exported file's length. */
  duration: number,
  audioStreamCount: number,
  /** The exported file's sound codec (FFmpeg's name), kept. */
  audioCodec: string | undefined,
  /** Bits per second, kept (a size-limited export planned for it). */
  audioBitrate: number | undefined,
  sounds: readonly AddedSound[],
  recordingQuiet: readonly QuietStretch[],
  clips: readonly ExportedClipTime[],
  window: ExportWindow,
  /** A sound-only file: there's no picture to copy. */
  soundOnly: boolean,
}) {
  const quietWindows = getRecordingQuietWindows(recordingQuiet, clips, window);
  const placed = sounds.flatMap((sound) => {
    const placement = getSoundPlacement(sound, window);
    return placement != null && getAddedSoundFactor(sound) > 0 ? [{ sound, placement }] : [];
  });
  if (quietWindows.length === 0 && placed.length === 0) return undefined;

  const args = ['-hide_banner', '-nostdin', '-y', '-i', inputPath];
  let input = 1;
  // No sound track of its own (the recording's sound off): the added sounds are its sound, over silence.
  let base = '[0:a:0]';
  if (audioStreamCount === 0) {
    args.push('-f', 'lavfi', '-t', f(duration), '-i', 'anullsrc=r=48000:cl=stereo');
    base = `[${input}:a]`;
    input += 1;
  }
  const graph: string[] = [];
  // Padded to the file's length: the mix lasts as long as this track, and a recording's sound can end before its picture.
  const recordingFilters = ['aresample=48000', ...volumeWindows(quietWindows), `apad=whole_dur=${f(duration)}`];
  graph.push(`${base}${recordingFilters.join(',')}[rec]`);
  const mixLabels = ['[rec]'];
  placed.forEach(({ sound, placement }, index) => {
    args.push('-ss', f(placement.fileStart), '-t', f(placement.duration), '-i', sound.path);
    const delayMs = Math.round(placement.delay * 1000);
    const filters = [
      'aresample=48000',
      'aformat=channel_layouts=stereo',
      `volume=${f(getAddedSoundFactor(sound))}`,
      `adelay=${delayMs}:all=1`,
      ...volumeWindows(getSoundQuietWindows(sound, placement)),
    ];
    graph.push(`[${input}:${sound.streamIndex ?? 'a'}]${filters.join(',')}[s${index}]`);
    mixLabels.push(`[s${index}]`);
    input += 1;
  });
  if (mixLabels.length > 1) {
    // As loud as each was (no halving), kept from clipping.
    graph.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:normalize=0,alimiter=limit=0.98:level=false[aout]`);
  } else {
    graph.push('[rec]anull[aout]');
  }
  args.push('-filter_complex', graph.join(';'));
  if (!soundOnly) args.push('-map', '0:v?', '-c:v', 'copy');
  args.push('-map', '[aout]');
  // The other sound tracks stay as they were.
  for (let i = 1; i < audioStreamCount; i += 1) args.push('-map', `0:a:${i}`);
  args.push('-map', '0:s?', '-c:s', 'copy', '-map_metadata', '0', '-map_chapters', '0');
  const codec = getEncoderFor(audioCodec);
  args.push('-c:a', 'copy', '-c:a:0', codec);
  // The bitrate the file was made with: an export sized to fit planned for exactly that.
  if (codec !== 'flac' && !codec.startsWith('pcm_')) args.push('-b:a:0', String(Math.round(Math.max(16_000, Math.min(512_000, audioBitrate ?? addedSoundBitrate)))));
  if (/\.(?:mp4|m4a|mov)$/i.test(outputPath)) args.push('-movflags', '+faststart');
  args.push('-t', f(duration), outputPath);
  return args;
}
