import { describe, expect, test } from 'vitest';

import { findSearchMatches, isFoundInHelp, matchesSearch, settingMatchesSearch } from './settingsSearch';

describe('matchesSearch', () => {
  test('every word typed is somewhere in the text, in any case and order', () => {
    expect(matchesSearch('p', 'Review before exporting')).toBe(true);
    expect(matchesSearch('P', 'Clips are')).toBe(true);
    expect(matchesSearch('clip start', 'Start playing when a clip opens')).toBe(true);
    expect(matchesSearch('zz', 'Clips are')).toBe(false);
  });

  test('an empty search finds everything', () => {
    expect(matchesSearch('  ', 'Anything')).toBe(true);
  });
});

describe('settingMatchesSearch', () => {
  const imageFormat = { label: 'Image format', description: 'For frames captured from the video.', group: 'Snapshots' };
  const recycleOriginal = { label: 'Move the original to the Recycle Bin', description: 'After each export.', keywords: 'delete', group: 'After exporting' };

  test('finds a setting by its name, explanation, extra words or the heading it sits under', () => {
    expect(settingMatchesSearch('format', imageFormat)).toBe(true);
    expect(settingMatchesSearch('captured', imageFormat)).toBe(true);
    expect(settingMatchesSearch('snapshot', imageFormat)).toBe(true);
    expect(settingMatchesSearch('delete', recycleOriginal)).toBe(true);
    expect(settingMatchesSearch('after exporting', recycleOriginal)).toBe(true);
    expect(settingMatchesSearch('snapshot jpeg', imageFormat)).toBe(false);
  });

  test('finds a setting by the words its simple-editor wording dropped, kept as its extra words', () => {
    const recycleEdits = {
      label: 'Recycle edits with the original',
      details: 'A clean-up after exporting follows its own "Move the recording\'s edits" choice instead.',
      keywords: 'project file',
      group: 'Your edits projects',
    };
    expect(settingMatchesSearch('project file', recycleEdits)).toBe(true);
    expect(settingMatchesSearch('file', recycleEdits)).toBe(true);
    // Words from its heading and its own text together.
    expect(settingMatchesSearch('projects recycle', recycleEdits)).toBe(true);
    // Not by its explanation, which doesn't show the word: its "i" stays unlit.
    expect(isFoundInHelp('file', recycleEdits)).toBe(false);
  });

  test("lights the \"i\" only when the explanation found it and the name didn't", () => {
    expect(isFoundInHelp('captured', imageFormat)).toBe(true);
    expect(isFoundInHelp('image', imageFormat)).toBe(false);
    // The heading shows its own match.
    expect(isFoundInHelp('snapshot', imageFormat)).toBe(false);
    expect(isFoundInHelp('', imageFormat)).toBe(false);
    expect(isFoundInHelp('captured', { label: 'Image format' })).toBe(false);
  });
});

describe('findSearchMatches', () => {
  test("each word's first place in the text, merged and in order", () => {
    expect(findSearchMatches('Clips are', 'p')).toEqual([[3, 4]]);
    expect(findSearchMatches('Use the GPU', 'p')).toEqual([[9, 10]]);
    expect(findSearchMatches('Start playing', 'pla play')).toEqual([[6, 10]]);
    expect(findSearchMatches('Zoom / crop the clip', 'c')).toEqual([[7, 8]]);
    expect(findSearchMatches('Review', 'x')).toEqual([]);
  });
});
