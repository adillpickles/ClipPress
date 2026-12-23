import { describe, expect, test } from 'vitest';
import type { TFunction } from 'i18next';

import { getFileOpenExtras, getFilesOpenExtras } from './fileOpenChoices';

const t = ((key: string) => key) as unknown as TFunction;
const open = { simpleMode: false, isFileOpened: true, invertCutSegments: false, hasBatch: false };
const video = { kind: 'media' as const, hasPicture: true, hasSound: true };
const keys = (extras: readonly { key: string }[]) => extras.map(({ key }) => key);

describe('opening a file with a recording open', () => {
  test('the simple editor adds it after or adds its sound, whatever else is loaded', () => {
    expect(keys(getFileOpenExtras({ ...open, ...video, simpleMode: true, hasBatch: true }, t))).toEqual(['addAfter', 'tracksAudio']);
    expect(keys(getFileOpenExtras({ ...open, simpleMode: true, kind: 'project', hasPicture: false, hasSound: false }, t))).toEqual([]);
  });

  test('advanced mode offers the same, with its own choices under More options', () => {
    const extras = getFileOpenExtras({ ...open, ...video, hasBatch: true }, t);
    expect(keys(extras.filter(({ add }) => add != null))).toEqual(['addAfter', 'tracksAudio']);
    expect(keys(extras.filter(({ add }) => add == null))).toEqual(['tracks', 'mergeWithCurrentFile', 'addToBatch']);
    expect(keys(getFileOpenExtras({ ...open, ...video }, t))).not.toContain('addToBatch');
  });

  test('only what the file has', () => {
    expect(keys(getFileOpenExtras({ ...open, simpleMode: true, kind: 'media', hasPicture: false, hasSound: true }, t))).toEqual(['tracksAudio']);
    expect(keys(getFileOpenExtras({ ...open, simpleMode: true, kind: 'media', hasPicture: true, hasSound: false }, t))).toEqual(['addAfter']);
  });

  test('no added sound in advanced mode while the clips are cut away: the export would leave it out', () => {
    expect(keys(getFileOpenExtras({ ...open, ...video, invertCutSegments: true }, t))).toEqual(['addAfter', 'tracks', 'mergeWithCurrentFile']);
  });

  test('a project or subtitles offer their segments first', () => {
    expect(getFileOpenExtras({ ...open, kind: 'project', hasPicture: false, hasSound: false }, t)).toEqual([{ key: 'project', label: 'Load its segments', add: 'segments' }]);
    expect(keys(getFileOpenExtras({ ...open, kind: 'subtitles', hasPicture: false, hasSound: false }, t))).toEqual(['subtitles', 'tracks']);
  });
});

test('with nothing open, a file can still go to the batch list in advanced mode', () => {
  expect(getFileOpenExtras({ ...open, ...video, isFileOpened: false, hasBatch: true }, t)).toEqual([{ key: 'addToBatch', label: 'Add it to the batch list', add: 'batch' }]);
});

test('several files: both editors join them, advanced mode also lists them', () => {
  expect(keys(getFilesOpenExtras({ simpleMode: true }, t))).toEqual(['mergeWithCurrentFile']);
  expect(keys(getFilesOpenExtras({ simpleMode: false }, t))).toEqual(['addToBatch', 'mergeWithCurrentFile']);
});
