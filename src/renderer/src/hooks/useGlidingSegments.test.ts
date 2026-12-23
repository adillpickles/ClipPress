import { describe, expect, it, vi } from 'vitest';

import { createShownEdges } from './useGlidingSegments';

const clips = [{ segId: 'a', start: 1, end: 4 }, { segId: 'b', start: 6, end: 9 }, { segId: 'marker', start: 12, end: undefined }];

describe('createShownEdges', () => {
  it('draws a step of a glide, and only the clips that move', () => {
    const edges = createShownEdges(clips);
    const listener = vi.fn();
    edges.subscribe(listener);
    const [a, b] = [edges.get().get('a'), edges.get().get('b')];
    edges.show([{ segId: 'a', start: 1, end: 3.5 }, clips[1]!, clips[2]!]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(edges.get().get('a')).toEqual({ start: 1, end: 3.5 });
    // Another object for the one that moved (what was drawn stays as it was, for a glide from there), the same otherwise.
    expect(a).toEqual({ start: 1, end: 4 });
    expect(edges.get().get('b')).toBe(b);
  });

  it('remembers edges drawn already without drawing anything', () => {
    const edges = createShownEdges(clips);
    const listener = vi.fn();
    edges.subscribe(listener);
    const [all, a] = [edges.get(), edges.get().get('a')];
    edges.catchUp([{ segId: 'a', start: 2, end: 4 }, { segId: 'new', start: 20, end: 21 }]);
    expect(listener).not.toHaveBeenCalled();
    // The same objects, or what draws them would be drawn again for nothing.
    expect(edges.get()).toBe(all);
    expect(edges.get().get('a')).toBe(a);
    expect([...edges.get()]).toEqual([['a', { start: 2, end: 4 }], ['new', { start: 20, end: 21 }]]);
  });
});
