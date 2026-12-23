import { describe, expect, test } from 'vitest';

import { getExportedClipTimes } from './addedSounds';
import type { SoundMixStream } from './soundMix';
import { buildSoundMixArgs, changesSound, getExportFileSounds, getRecordingQuietWindows, getSoundPlacement } from './soundMix';

const clips = getExportedClipTimes([
  { segId: 'a', start: 4, end: 14 },
  { segId: 'b', start: 30, end: 40, speed: 0.5 },
]);
const sound = { soundId: 's', path: 'C:/song.mp3', at: 5, start: 2, end: 22, duration: 60 };
const mute = (start: number, end: number) => ({ start, end, muted: true });

const disposition = { default: 1 } as SoundMixStream['disposition'];
const picture: SoundMixStream = { index: 0, codec_type: 'video', codec_name: 'h264', codec_tag_string: 'avc1', disposition };
const makeAudio = (index: number, more: Partial<SoundMixStream> = {}): SoundMixStream => ({ index, codec_type: 'audio', codec_name: 'aac', codec_tag_string: 'mp4a', bit_rate: '128000', disposition, ...more });
const base = { inputPath: 'in.mp4', outputPath: 'out.mp4', duration: 30, sounds: [sound], recordingQuiet: [], clips, window: { outStart: 0, outEnd: 30 }, preserveMovData: false };
const getGraph = (args: string[]) => args[args.indexOf('-filter_complex') + 1]!.split(';');

describe('where the sounds go in the files', () => {
  test('files that are exactly their clips: as in the preview', () => {
    const { perClip, joined } = getExportFileSounds({ clips, sounds: [sound] });
    expect(joined).toEqual({ window: { outStart: 0, outEnd: 30 }, clips, sounds: [sound] });
    expect(perClip.map(({ window }) => window)).toEqual([{ outStart: 0, outEnd: 10 }, { outStart: 10, outEnd: 30 }]);
    expect(perClip.map(({ clips: [clip] }) => clip)).toEqual(clips);
  });

  // A keyframe every 8 s: clips 13-20 and 30-38 are copied from 8 and 24.
  const copied = getExportedClipTimes([{ segId: 'a', start: 13, end: 20 }, { segId: 'b', start: 30, end: 38 }]);
  const files = [{ duration: 12, clipStart: 5 }, { duration: 14, clipStart: 6 }];
  const quietIn = (recordingQuiet: ReturnType<typeof mute>[], { clips: inFile, window }: ReturnType<typeof getExportFileSounds>['joined']) => getRecordingQuietWindows(recordingQuiet, inFile, window);

  test('files copied from an earlier keyframe: a muted part stays on what was muted', () => {
    const { perClip, joined } = getExportFileSounds({ clips: copied, sounds: [], files });
    // 33 s is 9 s into the second file, which starts at 24.
    expect(quietIn([mute(33, 35)], perClip[1]!)).toEqual([{ start: 9, end: 11, factor: 0 }]);
    expect(quietIn([mute(33, 35)], perClip[0]!)).toEqual([]);
    // Joined, after the first file's 12 s.
    expect(quietIn([mute(33, 35)], joined)).toEqual([{ start: 21, end: 23, factor: 0 }]);
    expect(quietIn([mute(15, 16), mute(33, 35)], joined)).toEqual([{ start: 7, end: 8, factor: 0 }, { start: 21, end: 23, factor: 0 }]);
  });

  test('what was muted before the clip is muted in the part the copy brought along', () => {
    const { perClip } = getExportFileSounds({ clips: copied, sounds: [], files });
    expect(quietIn([mute(10, 14)], perClip[0]!)).toEqual([{ start: 2, end: 6, factor: 0 }]);
  });

  test('a changed frame rate: everything comes that much sooner', () => {
    const { joined } = getExportFileSounds({ clips: copied, sounds: [{ ...sound, at: 8 }], playbackRate: 2 });
    expect(quietIn([mute(33, 35)], joined)).toEqual([{ start: 5, end: 6, factor: 0 }]);
    expect(joined.sounds[0]!.at).toBe(4);
  });

  test('an added sound moves with the clip it starts in, and plays on from there', () => {
    // One second into the second clip.
    const late = { ...sound, at: 8, start: 0, end: 3 };
    const music = { ...sound, at: 1, start: 0, end: 14 };
    const { perClip, joined } = getExportFileSounds({ clips: copied, sounds: [late, music], files });
    // The second file starts at 12, its clip 6 s later.
    expect(joined.sounds.map(({ at }) => at)).toEqual([19, 6]);
    expect(perClip.map((file) => file.sounds.map((placed) => getSoundPlacement(placed, file.window)))).toEqual([
      // Only the music plays in the first clip.
      [{ fileStart: 0, duration: 6, delay: 6 }],
      // Under the same picture as in the preview: the music is 6 s in when the clip starts, at 6 s in the file.
      [{ fileStart: 0, duration: 3, delay: 7 }, { fileStart: 0, duration: 14, delay: 0 }],
    ]);
  });
});

describe('sounds in an exported file', () => {
  test('the recording\'s quiet stretch in a joined file and in the slowed clip\'s own file', () => {
    expect(getRecordingQuietWindows([mute(32, 34)], clips, { outStart: 0, outEnd: 30 })).toEqual([{ start: 14, end: 18, factor: 0 }]);
    expect(getRecordingQuietWindows([mute(32, 34)], clips, { outStart: 10, outEnd: 30 })).toEqual([{ start: 4, end: 8, factor: 0 }]);
    expect(getRecordingQuietWindows([mute(32, 34)], clips, { outStart: 0, outEnd: 10 })).toEqual([]);
  });

  test('an added sound: where it plays in each file', () => {
    expect(getSoundPlacement(sound, { outStart: 0, outEnd: 30 })).toEqual({ fileStart: 2, duration: 20, delay: 5 });
    expect(getSoundPlacement(sound, { outStart: 10, outEnd: 30 })).toEqual({ fileStart: 7, duration: 15, delay: 0 });
    expect(getSoundPlacement(sound, { outStart: 25, outEnd: 30 })).toBeUndefined();
  });

  test('the arguments: picture copied, the sound mixed in at its delay, other tracks kept', () => {
    const args = buildSoundMixArgs({ ...base, streams: [picture, makeAudio(1), makeAudio(2)] })!;
    expect(args.join(' ')).toContain('-ss 2.0000 -t 20.0000 -i C:/song.mp3');
    expect(getGraph(args)).toEqual([
      // The recording's sound lasts the whole file, so a sound that ends early doesn't end the mix.
      '[0:1]aresample=48000:async=1:min_hard_comp=0.01:first_pts=0,apad=whole_dur=30.0000[rec0]',
      '[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=1.0000,adelay=5000:all=1[s0]',
      '[rec0][s0]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.98:level=false[mix]',
    ]);
    expect(args.join(' ')).toContain('-c copy -map 0:0 -map [mix] -c:1 aac -b:1 128000 -disposition:1 default -map 0:2 ');
    // A mono recording stays as loud in the stereo mix.
    const mono = buildSoundMixArgs({ ...base, streams: [picture, { ...makeAudio(1), channels: 1 }] })!;
    expect(getGraph(mono)[0]).toBe('[0:1]aresample=48000:async=1:min_hard_comp=0.01:first_pts=0,pan=stereo|c0=c0|c1=c0,apad=whole_dur=30.0000[rec0]');
    // The file's first sound, or the one that can be decoded.
    const fromIphone = buildSoundMixArgs({ ...base, sounds: [{ ...sound, streamIndex: 2 }], streams: [picture, makeAudio(1)] })!;
    expect(getGraph(fromIphone)[1]).toContain('[1:2]aresample');
  });

  test('a muted part is muted on every sound track, each kept as it was', () => {
    const args = buildSoundMixArgs({ ...base, sounds: [], recordingQuiet: [mute(6, 8)], streams: [picture, makeAudio(1), makeAudio(2, { codec_name: 'opus', bit_rate: '96000', disposition: { default: 0 } as SoundMixStream['disposition'] })] })!;
    expect(getGraph(args)).toEqual([1, 2].map((index) => `[0:${index}]aresample=async=1:min_hard_comp=0.01:first_pts=0,asetnsamples=n=240:p=0,volume=enable='between(t,2.0000,4.0000)':volume=0.0000,apad=whole_dur=30.0000[rec${index - 1}]`));
    expect(args.join(' ')).toContain('-map [rec0] -c:1 aac -b:1 128000 -disposition:1 default -map [rec1] -c:2 libopus -b:2 96000 -disposition:2 0');
  });

  test('small gaps are filled where clips are joined, and left alone in a single clip', () => {
    const getFilters = (inFile: typeof base.clips) => getGraph(buildSoundMixArgs({ ...base, clips: inFile, streams: [picture, makeAudio(1)] })!)[0];
    expect(getFilters(base.clips)).toContain('min_hard_comp=0.01:');
    expect(getFilters(base.clips.slice(0, 1))).toContain('min_hard_comp=0.04:');
  });

  test('everything else in the file stays, in its place and with its name', () => {
    const streams: SoundMixStream[] = [
      picture,
      makeAudio(1),
      { ...picture, index: 2, codec_type: 'subtitle', codec_name: 'subrip' },
      { ...picture, index: 3, codec_type: 'attachment', codec_name: 'ttf' },
      { ...picture, index: 4, codec_type: 'data', codec_name: 'bin_data', codec_tag_string: 'gpmd' },
    ];
    const text = buildSoundMixArgs({ ...base, streams })!.join(' ');
    expect(text).toContain('-map 0:2 -map 0:3 -map 0:4');
    expect(text).toContain('-map_metadata:s:1 0:s:1');
    expect(text).toContain('-map_metadata:s:3 0:s:3');
    // FFmpeg writes the timecode and chapter tracks itself.
    const made = buildSoundMixArgs({ ...base, streams: [picture, makeAudio(1), ...['tmcd', 'text'].map((tag, i) => ({ ...picture, index: 2 + i, codec_type: 'data' as const, codec_tag_string: tag }))] })!.join(' ');
    expect(made).not.toContain('-map 0:2');
    expect(made).not.toContain('-map 0:3');
  });

  test('the bitrate is the file\'s own, low or not, smaller to fit, and a set one for a file without sound', () => {
    const low = { ...base, streams: [picture, makeAudio(1, { bit_rate: '48000' })] };
    expect(buildSoundMixArgs(low)!.join(' ')).toContain('-b:1 48000');
    expect(buildSoundMixArgs({ ...low, bitrateFactor: 0.5 })!.join(' ')).toContain('-b:1 24000');
    expect(buildSoundMixArgs({ ...base, streams: [picture] })!.join(' ')).toContain('-map [mix] -c:1 aac -b:1 160000');
  });

  test('a file that doesn\'t say its sound\'s bitrate (MKV): enough for its channels', () => {
    expect(buildSoundMixArgs({ ...base, streams: [picture, makeAudio(1, { bit_rate: 'N/A', channels: 1 })] })!.join(' ')).toContain('-b:1 192000');
    expect(buildSoundMixArgs({ ...base, streams: [picture, makeAudio(1, { bit_rate: 'N/A', channels: 6 })] })!.join(' ')).toContain('-b:1 512000');
  });

  test('a sound keeps its codec where FFmpeg can make it, and WebM never gets AAC', () => {
    const encoder = (codec: string | undefined, outputPath = 'out.mkv') => /-c:1 (\S+)/.exec(buildSoundMixArgs({ ...base, outputPath, streams: codec != null ? [picture, makeAudio(1, { codec_name: codec })] : [picture] })!.join(' '))![1];
    expect(['aac', 'mp3', 'opus', 'vorbis', 'ac3', 'eac3', 'mp2', 'alac', 'flac', 'pcm_s24le', 'dts'].map((codec) => encoder(codec))).toEqual(['aac', 'libmp3lame', 'libopus', 'libvorbis', 'ac3', 'eac3', 'mp2', 'alac', 'flac', 'pcm_s24le', 'aac']);
    expect(buildSoundMixArgs({ ...base, streams: [picture, makeAudio(1, { codec_name: 'alac' })] })!).not.toContain('-b:1');
    expect(encoder(undefined, 'out.webm')).toBe('libopus');
  });

  test('nothing to change: no arguments', () => {
    const file = { ...base, window: { outStart: 25, outEnd: 30 } };
    expect(buildSoundMixArgs({ ...file, streams: [picture, makeAudio(1)] })).toBeUndefined();
    expect(changesSound(file)).toBe(false);
    expect(changesSound({ ...file, recordingQuiet: [mute(34, 36)] })).toBe(false);
    expect(changesSound({ ...file, recordingQuiet: [mute(38, 40)] })).toBe(true);
    expect(changesSound(base)).toBe(true);
    // Muted, it adds nothing.
    expect(changesSound({ ...base, sounds: [{ ...sound, muted: true }] })).toBe(false);
  });
});
