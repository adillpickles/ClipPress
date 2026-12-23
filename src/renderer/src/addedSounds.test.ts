import { describe, expect, test } from 'vitest';

import { addQuietStretch, getExportedClipTimes, getExportSounds, getOutputTimeAt, getQuietFactorAt, getSoundFileTime, getSoundPieces, hasExportSounds, removeQuietStretchAt } from './addedSounds';

const clips = getExportedClipTimes([
  { segId: 'a', start: 4, end: 14 },
  { segId: 'b', start: 30, end: 40, speed: 0.5 },
  { segId: 'c', start: 50 },
]);

describe('exported clip times', () => {
  test('one after the other, at their speeds; markers left out', () => {
    expect(clips.map(({ segId, outStart, outEnd }) => [segId, outStart, outEnd])).toEqual([['a', 0, 10], ['b', 10, 30]]);
  });

  test('a time of the recording in the finished video', () => {
    expect(getOutputTimeAt(clips, 9)).toBe(5);
    expect(getOutputTimeAt(clips, 35)).toBe(20);
    expect(getOutputTimeAt(clips, 20)).toBeUndefined();
  });

  test('a copied clip: the one being played', () => {
    const copied = getExportedClipTimes([{ segId: 'a', start: 4, end: 14 }, { segId: 'a2', start: 4, end: 14 }]);
    expect(getOutputTimeAt(copied, 9)).toBe(5);
    expect(getOutputTimeAt(copied, 9, 'a2')).toBe(15);
  });
});

describe('a sound under the clips', () => {
  const sound = { at: 5, start: 2, end: 22 };
  test('its file time at a time of the finished video', () => {
    expect(getSoundFileTime(sound, 4)).toBeUndefined();
    expect(getSoundFileTime(sound, 5)).toBe(2);
    expect(getSoundFileTime(sound, 24.9)).toBeCloseTo(21.9);
    expect(getSoundFileTime(sound, 25)).toBeUndefined();
  });

  test('pieces: straight through, across clips, at the slowed clip half as much recording per second', () => {
    expect(getSoundPieces(sound, clips)).toEqual([
      { segId: 'a', sourceStart: 9, sourceEnd: 14, fileStart: 2, fileEnd: 7, outStart: 5, outEnd: 10 },
      { segId: 'b', sourceStart: 30, sourceEnd: 37.5, fileStart: 7, fileEnd: 22, outStart: 10, outEnd: 25 },
    ]);
  });
});

describe('quiet stretches', () => {
  test('the newest wins where they overlap; the same volume merges', () => {
    let quiet = addQuietStretch(undefined, { start: 2, end: 6, muted: true });
    quiet = addQuietStretch(quiet, { start: 4, end: 8, gainDb: -12 });
    expect(quiet).toEqual([{ start: 2, end: 4, muted: true }, { start: 4, end: 8, gainDb: -12 }]);
    quiet = addQuietStretch(quiet, { start: 8, end: 9, gainDb: -12 });
    expect(quiet).toEqual([{ start: 2, end: 4, muted: true }, { start: 4, end: 9, gainDb: -12 }]);
    expect(getQuietFactorAt(quiet, 3)).toBe(0);
    expect(getQuietFactorAt(quiet, 5)).toBeCloseTo(0.251, 3);
    expect(getQuietFactorAt(quiet, 10)).toBe(1);
  });

  test('dragged right to left; one inside another splits it', () => {
    const quiet = addQuietStretch([{ start: 0, end: 10, muted: true }], { start: 6, end: 4, gainDb: -6 });
    expect(quiet).toEqual([{ start: 0, end: 4, muted: true }, { start: 4, end: 6, gainDb: -6 }, { start: 6, end: 10, muted: true }]);
    expect(removeQuietStretchAt(quiet, 5)).toEqual([{ start: 0, end: 4, muted: true }, { start: 6, end: 10, muted: true }]);
  });
});

describe('sounds in an export', () => {
  const sound = { soundId: 's', path: 'music.mp3', at: 0, start: 0, end: 5, duration: 5 };

  test('go in for an added sound or a quiet stretch, whichever editor made them', () => {
    expect(hasExportSounds({ added: [sound], recordingQuiet: [] })).toBe(true);
    expect(hasExportSounds({ added: [], recordingQuiet: [{ start: 1, end: 2, muted: true }] })).toBe(true);
    expect(hasExportSounds({ added: [], recordingQuiet: [] })).toBe(false);
  });

  test('when the clips are what is cut away, a muted part still goes in, an added sound does not', () => {
    const recordingQuiet = [{ start: 1, end: 2, muted: true }];
    expect(getExportSounds({ added: [sound], recordingQuiet }, true)).toEqual({ added: [], recordingQuiet });
    expect(getExportSounds({ added: [sound], recordingQuiet }, false)).toEqual({ added: [sound], recordingQuiet });
  });
});
