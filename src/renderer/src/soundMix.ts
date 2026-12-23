import type { FFprobeStream } from '../../common/ffprobe';
import type { AddedSound, QuietStretch } from './types';
import type { ExportedClipTime } from './addedSounds';
import { getAddedSoundFactor, getQuietFactor } from './addedSounds';
import { monoToStereoFilter } from './exportSegmentMath';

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

/** A file made for one clip, measured: a copied cut starts at the keyframe before the clip, so it's longer than the clip. */
export interface ClipFileTime {
  duration: number,
  /** Where in the file the clip itself starts, in seconds. */
  clipStart: number,
}

/** What goes into one exported file: its own stretch of the finished video, the clips in it and the added sounds. */
export interface FileSounds {
  window: ExportWindow,
  clips: readonly ExportedClipTime[],
  sounds: readonly AddedSound[],
}

/**
 * Places the sounds in the files an export wrote: a file per clip, and one with all of them joined. With `files` (one
 * per clip) everything follows where the clips really are in them; without, each file is exactly its clip.
 */
export function getExportFileSounds({ clips, sounds, files, playbackRate = 1 }: {
  clips: readonly ExportedClipTime[],
  sounds: readonly AddedSound[],
  files?: readonly ClipFileTime[] | undefined,
  /** Advanced mode's changed frame rate: the whole export plays this much faster than the preview. */
  playbackRate?: number | undefined,
}): { perClip: FileSounds[], joined: FileSounds } {
  let fileStart = 0;
  const placed = clips.map((clip, index) => {
    const length = (clip.outEnd - clip.outStart) / playbackRate;
    const speed = clip.speed * playbackRate;
    const { duration, clipStart } = files?.[index] ?? { duration: length, clipStart: 0 };
    const window = { outStart: fileStart, outEnd: fileStart + duration };
    fileStart = window.outEnd;
    return {
      planned: clip,
      window,
      clipStart: window.outStart + clipStart,
      // With what the cut brought along from before the clip: a part muted there is muted too.
      clip: { ...clip, speed, start: clip.start - (clipStart * speed), outStart: window.outStart, outEnd: Math.min(window.outEnd, window.outStart + clipStart + length) },
    };
  });

  // Under the same picture as in the preview: moved with the clip it starts in, and playing on from there.
  const moveWith = (sound: AddedSound, { planned, clipStart }: typeof placed[number]) => ({ ...sound, at: clipStart + ((sound.at - planned.outStart) / playbackRate) });

  return {
    perClip: placed.map((file) => ({
      window: file.window,
      clips: [file.clip],
      sounds: sounds.flatMap((sound) => (getSoundPlacement(sound, file.planned) != null ? [moveWith(sound, file)] : [])),
    })),
    joined: {
      window: { outStart: 0, outEnd: fileStart },
      clips: placed.map(({ clip }) => clip),
      sounds: sounds.flatMap((sound) => {
        const startsIn = placed.findLast(({ planned }) => planned.outStart <= sound.at) ?? placed[0];
        return startsIn != null ? [moveWith(sound, startsIn)] : [];
      }),
    },
  };
}

const getAudiblePlacements = (sounds: readonly AddedSound[], window: ExportWindow) => sounds.flatMap((sound) => {
  const placement = getSoundPlacement(sound, window);
  return placement != null && getAddedSoundFactor(sound) > 0 ? [{ sound, placement }] : [];
});

/** Whether an exported file sounds any different: a muted part or an added sound falls in it. */
export const changesSound = ({ window, clips, sounds, recordingQuiet }: FileSounds & { recordingQuiet: readonly QuietStretch[] }) => (
  getRecordingQuietWindows(recordingQuiet, clips, window).length > 0 || getAudiblePlacements(sounds, window).length > 0
);

/** Its quiet stretches in an exported file's seconds, given where it's placed there. */
function getSoundQuietWindows(sound: AddedSound, placement: NonNullable<ReturnType<typeof getSoundPlacement>>) {
  return (sound.quiet ?? []).flatMap((stretch) => {
    const start = Math.max(0, stretch.start - placement.fileStart) + placement.delay;
    const end = Math.min(placement.duration, stretch.end - placement.fileStart) + placement.delay;
    return end > start ? [{ start, end, factor: getQuietFactor(stretch) }] : [];
  });
}

/** In steps of 5 ms (240 samples): FFmpeg changes the volume a frame at a time, and a frame can last 85 ms. */
const volumeWindows = (windows: readonly { start: number, end: number, factor: number }[]) => (windows.length > 0 ? [
  'asetnsamples=n=240:p=0',
  ...windows.map(({ start, end, factor }) => `volume=enable='between(t,${f(start)},${f(end)})':volume=${f(factor)}`),
] : []);

const sameCodecEncoders = new Set(['flac', 'alac', 'ac3', 'eac3', 'mp2']);

/** An encoder for a sound codec FFmpeg named, the same codec where it can. */
function getEncoderFor(codec: string | undefined, outputPath: string) {
  if (codec === 'mp3') return 'libmp3lame';
  if (codec === 'opus') return 'libopus';
  if (codec === 'vorbis') return 'libvorbis';
  if (codec != null && (sameCodecEncoders.has(codec) || codec.startsWith('pcm_'))) return codec;
  // WebM takes no AAC.
  return /\.webm$/i.test(outputPath) ? 'libopus' : 'aac';
}

const isLosslessEncoder = (encoder: string) => encoder === 'flac' || encoder === 'alac' || encoder.startsWith('pcm_');

export type SoundMixStream = Pick<FFprobeStream, 'index' | 'codec_type' | 'codec_name' | 'codec_tag_string' | 'bit_rate' | 'channels' | 'disposition'>;

/** The bitrate a sound was made with. MKV doesn't say: then as a clip with its volume changed gets, more with surround. */
export const getSoundBitrate = (stream: Pick<SoundMixStream, 'bit_rate' | 'channels'>) => Number(stream.bit_rate) || (96_000 * Math.max(2, stream.channels ?? 2));

/** Tracks FFmpeg writes by itself from the file's timecode and chapters: copied as well, they'd stop the export. */
const isMadeByFfmpeg = ({ codec_type: type, codec_tag_string: tag }: SoundMixStream) => type === 'data' && (tag === 'tmcd' || tag === 'text');

const getDispositionArg = (disposition: SoundMixStream['disposition'] | undefined) => Object.entries(disposition ?? {}).filter(([, on]) => on === 1).map(([name]) => name).join('+') || '0';

/**
 * The FFmpeg arguments that put the sounds into an exported file (Beta 7): the recording's quiet stretches on every
 * sound track (a voice on its own track is muted too), and the added sounds mixed into the first one where they play.
 * The picture and everything else are copied as they are. Undefined when nothing changes in this file.
 */
export function buildSoundMixArgs({ inputPath, outputPath, duration, streams, bitrateFactor = 1, sounds, recordingQuiet, clips, window, preserveMovData }: {
  inputPath: string,
  outputPath: string,
  /** The exported file's length. */
  duration: number,
  /** The exported file's tracks, all kept. A sound keeps its codec and bitrate (a size-limited export planned for it). */
  streams: readonly SoundMixStream[],
  /** Below 1 to make the sounds smaller than they were, when the file has to fit a size. */
  bitrateFactor?: number | undefined,
  recordingQuiet: readonly QuietStretch[],
  preserveMovData: boolean,
} & FileSounds) {
  const quietWindows = getRecordingQuietWindows(recordingQuiet, clips, window);
  const placed = getAudiblePlacements(sounds, window);
  if (quietWindows.length === 0 && placed.length === 0) return undefined;

  const args = ['-hide_banner', '-nostdin', '-y', '-i', inputPath];
  const graph: string[] = [];
  const audioStreams = streams.filter((stream) => stream.codec_type === 'audio');
  // From the file's start, whenever the track itself starts (an encoded clip volume starts with the clip, after a copied
  // picture's keyframe), and padded to its end: the mix lasts as long as this track, which can end before the picture.
  // Gaps are filled. A join leaves small ones that add up (the sound would run ahead of the picture), so there every one over
  // 10 ms; in a single clip only what's worth it, as each one filled is a tiny break (a recorder's times can wobble).
  const smallestGap = clips.length > 1 ? 0.01 : 0.04;
  const changed = quietWindows.length > 0 ? audioStreams : audioStreams.slice(0, 1);
  changed.forEach((stream, index) => {
    const mixed = index === 0 && placed.length > 0;
    const filters = [`aresample=${mixed ? '48000:' : ''}async=1:min_hard_comp=${smallestGap}:first_pts=0`, ...(mixed && stream.channels === 1 ? [monoToStereoFilter] : []), ...volumeWindows(quietWindows), `apad=whole_dur=${f(duration)}`];
    graph.push(`[0:${stream.index}]${filters.join(',')}[rec${index}]`);
  });

  let input = 1;
  // No sound track of its own (the recording's sound off): the added sounds are its sound, over silence.
  if (audioStreams.length === 0) {
    args.push('-f', 'lavfi', '-t', f(duration), '-i', 'anullsrc=r=48000:cl=stereo');
    graph.push(`[${input}:a]anull[rec0]`);
    input += 1;
  }
  if (placed.length > 0) {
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
      input += 1;
    });
    // As loud as each was (no halving), kept from clipping.
    graph.push(`[rec0]${placed.map((_, index) => `[s${index}]`).join('')}amix=inputs=${placed.length + 1}:duration=first:normalize=0,alimiter=limit=0.98:level=false[mix]`);
  }
  args.push('-filter_complex', graph.join(';'));

  // Every track in its place, with its name, language and marks.
  const outputs: { stream?: SoundMixStream | undefined, encodedFrom?: string | undefined }[] = streams
    .filter((stream) => !isMadeByFfmpeg(stream))
    .map((stream) => {
      const index = changed.indexOf(stream);
      return { stream, encodedFrom: index === -1 ? undefined : (index === 0 && placed.length > 0 ? '[mix]' : `[rec${index}]`) };
    });
  if (audioStreams.length === 0) outputs.push({ encodedFrom: '[mix]' });
  const metadataArgs = ['-map_metadata', '0', '-map_chapters', '0'];
  args.push('-c', 'copy');
  outputs.forEach(({ stream, encodedFrom }, outputIndex) => {
    args.push('-map', encodedFrom ?? `0:${stream!.index}`);
    if (stream != null) metadataArgs.push(`-map_metadata:s:${outputIndex}`, `0:s:${stream.index}`);
    if (encodedFrom == null) return;
    const codec = getEncoderFor(stream?.codec_name, outputPath);
    args.push(`-c:${outputIndex}`, codec);
    // The bitrate the file was made with: an export sized to fit planned for exactly that.
    if (!isLosslessEncoder(codec)) args.push(`-b:${outputIndex}`, String(Math.round(Math.max(16_000, Math.min(512_000, (stream != null ? getSoundBitrate(stream) : addedSoundBitrate) * bitrateFactor)))));
    if (stream != null) args.push(`-disposition:${outputIndex}`, getDispositionArg(stream.disposition));
  });
  args.push(...metadataArgs);
  if (/\.(?:mp4|m4a|mov)$/i.test(outputPath)) args.push('-movflags', preserveMovData ? 'use_metadata_tags+faststart' : '+faststart');
  args.push('-t', f(duration), outputPath);
  return args;
}
