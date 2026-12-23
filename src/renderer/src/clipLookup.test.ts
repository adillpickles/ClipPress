import { describe, expect, it } from 'vitest';

import createClipLookup from './clipLookup';

const clips = [{ id: 'b', start: 5, end: 9 }, { id: 'a', start: 1, end: 6 }, { id: 'empty', start: 7, end: 7 }, { id: 'c', start: 9, end: 12.5 }, { id: 'marker', start: 3 }];
const search = (time: number) => clips.find((clip) => time >= clip.start && clip.end != null && time < clip.end);

describe('createClipLookup', () => {
  it('finds what a search of the list finds, in order, on and beside every edge', () => {
    const lookup = createClipLookup(clips);
    for (let time = -1; time < 14; time += 0.25) expect(lookup(time)?.id).toBe(search(time)?.id);
    expect(lookup(5)?.id).toBe('b');
    expect(lookup(9)?.id).toBe('c');
  });

  it('finds the same whatever order the times come in (a moved clip shows another part of the recording)', () => {
    const lookup = createClipLookup(clips);
    for (const time of [12, 2, 12.5, 5.9, 6, 0, 8.99, 9, 1, 20, 4]) expect(lookup(time)?.id).toBe(search(time)?.id);
  });

  it('finds nothing without clips', () => {
    const lookup = createClipLookup([]);
    expect(lookup(1)).toBeUndefined();
    expect(lookup(2)).toBeUndefined();
  });
});
