import { describe, expect, test } from 'vitest';

import { getKeptUndecodableSounds, isSoundCopied, withoutSounds } from './undecodableExport';
import type { AllFilesMeta, LiteFFprobeStream } from './types';

const path = 'C:/IMG_1.MOV';
const spatial = { index: 2, codec_type: 'audio', codec_name: 'apple_apac', undecodable: true, start_time: '0.0', duration: '14.0' } as unknown as LiteFFprobeStream;
const allFilesMeta = {
  [path]: { streams: [{ index: 0, codec_type: 'video' }, { index: 1, codec_type: 'audio', sample_fmt: 'fltp' }, spatial], format: { start_time: '0', duration: '14' }, chapters: [] },
} as unknown as AllFilesMeta;
const sound = { path, stream: spatial };

test('finds the kept sounds that can only be copied', () => {
  expect(getKeptUndecodableSounds({ copyFileStreams: [{ path, streamIds: [0, 1] }], allFilesMeta })).toEqual([]);
  expect(getKeptUndecodableSounds({ copyFileStreams: [{ path, streamIds: [0, 1, 2] }], allFilesMeta })).toEqual([sound]);
  // A file taken off again.
  expect(getKeptUndecodableSounds({ copyFileStreams: [{ path: 'gone.mov', streamIds: [2] }], allFilesMeta })).toEqual([]);
});

test('takes only those out of the export', () => {
  const copyFileStreams = [{ path, streamIds: [0, 1, 2] }, { path: 'other.mov', streamIds: [2] }];
  expect(withoutSounds(copyFileStreams, [])).toBe(copyFileStreams);
  expect(withoutSounds(copyFileStreams, [sound])).toEqual([{ path, streamIds: [0, 1] }, { path: 'other.mov', streamIds: [2] }]);
});

describe('isSoundCopied', () => {
  const base: Parameters<typeof isSoundCopied>[0] = {
    sound,
    segments: [{ start: 2, end: 7, originalIndex: 0 }, { start: 9, end: 12, originalIndex: 1 }],
    fileFormat: allFilesMeta[path]!.format,
    paramsByStreamId: new Map(),
    isSizeLimited: false,
    drawsOnPicture: false,
    willMerge: false,
    mixesSounds: false,
    outputPlaybackRate: 1,
  };

  test('Original quality copies it, joined clips too', () => {
    expect(isSoundCopied(base)).toBe(true);
    expect(isSoundCopied({ ...base, willMerge: true })).toBe(true);
  });

  test('anything that has to decode it does not', () => {
    expect(isSoundCopied({ ...base, isSizeLimited: true })).toBe(false);
    expect(isSoundCopied({ ...base, mixesSounds: true })).toBe(false);
    expect(isSoundCopied({ ...base, paramsByStreamId: new Map([[path, new Map([[2, { audioGainDb: 3 }]])]]) })).toBe(false);
    // One clip's volume is enough: joined clips need the same tracks.
    expect(isSoundCopied({ ...base, segments: [base.segments[0]!, { ...base.segments[1]!, audioMuted: true }] })).toBe(false);
  });

  test('beside text, only when the clip keeps its speed and its sound to the end', () => {
    const drawn = { ...base, drawsOnPicture: true };
    expect(isSoundCopied(drawn)).toBe(true);
    expect(isSoundCopied({ ...drawn, willMerge: true })).toBe(false);
    expect(isSoundCopied({ ...drawn, segments: [{ start: 2, end: 7, speed: 2, originalIndex: 0 }] })).toBe(false);
    expect(isSoundCopied({ ...drawn, segments: [{ start: 2, end: 20, originalIndex: 0 }] })).toBe(false);
  });
});
