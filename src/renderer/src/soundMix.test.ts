import { describe, expect, test } from 'vitest';

import { getExportedClipTimes } from './addedSounds';
import { buildSoundMixArgs, getRecordingQuietWindows, getSoundPlacement } from './soundMix';

const clips = getExportedClipTimes([
  { segId: 'a', start: 4, end: 14 },
  { segId: 'b', start: 30, end: 40, speed: 0.5 },
]);
const sound = { soundId: 's', path: 'C:/song.mp3', at: 5, start: 2, end: 22, duration: 60 };

describe('sounds in an exported file', () => {
  test('the recording\'s quiet stretch in a joined file and in the slowed clip\'s own file', () => {
    expect(getRecordingQuietWindows([{ start: 32, end: 34, muted: true }], clips, { outStart: 0, outEnd: 30 })).toEqual([{ start: 14, end: 18, factor: 0 }]);
    expect(getRecordingQuietWindows([{ start: 32, end: 34, muted: true }], clips, { outStart: 10, outEnd: 30 })).toEqual([{ start: 4, end: 8, factor: 0 }]);
    expect(getRecordingQuietWindows([{ start: 32, end: 34, muted: true }], clips, { outStart: 0, outEnd: 10 })).toEqual([]);
  });

  test('an added sound: where it plays in each file', () => {
    expect(getSoundPlacement(sound, { outStart: 0, outEnd: 30 })).toEqual({ fileStart: 2, duration: 20, delay: 5 });
    expect(getSoundPlacement(sound, { outStart: 10, outEnd: 30 })).toEqual({ fileStart: 7, duration: 15, delay: 0 });
    expect(getSoundPlacement(sound, { outStart: 25, outEnd: 30 })).toBeUndefined();
  });

  test('the arguments: picture copied, the sound mixed in at its delay, other tracks kept', () => {
    const args = buildSoundMixArgs({ inputPath: 'in.mp4', outputPath: 'out.mp4', duration: 30, audioStreamCount: 2, audioCodec: 'aac', audioBitrate: 128_000, sounds: [sound], recordingQuiet: [], clips, window: { outStart: 0, outEnd: 30 }, soundOnly: false })!;
    expect(args).toContain('-ss');
    expect(args.join(' ')).toContain('-ss 2.0000 -t 20.0000 -i C:/song.mp3');
    const graph = args[args.indexOf('-filter_complex') + 1]!;
    expect(graph).toContain('adelay=5000:all=1');
    expect(graph).toContain('amix=inputs=2:duration=first:normalize=0');
    expect(args.join(' ')).toContain('-map 0:v? -c:v copy -map [aout] -map 0:a:1');
    expect(args.join(' ')).toContain('-c:a copy -c:a:0 aac -b:a:0 128000');
  });

  test('nothing to change: no arguments', () => {
    expect(buildSoundMixArgs({ inputPath: 'in.mp4', outputPath: 'out.mp4', duration: 10, audioStreamCount: 1, audioCodec: 'aac', audioBitrate: undefined, sounds: [sound], recordingQuiet: [], clips, window: { outStart: 25, outEnd: 30 }, soundOnly: false })).toBeUndefined();
  });
});
