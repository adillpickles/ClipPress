import { describe, expect, it } from 'vitest';

import { createTimelineMap, getArrangedPlaybackPieces, getMainSourceRange, getMaxScale, getPlayheadClip, getRetimeAutoScrollStep, getSourceRanges, getVisibleStrip, getWarpedImageSpans, getMovedSegments, getPlaybackPieces } from './timelineMap';

describe('createTimelineMap', () => {
  it('is the identity without speed changes', () => {
    const map = createTimelineMap([{ start: 10, end: 20 }], 60);
    expect(map.displayDuration).toBe(60);
    expect(map.toDisplay(15)).toBe(15);
    expect(map.toSource(42)).toBe(42);
  });

  it('stretches slowed segments and ripples everything after them', () => {
    const map = createTimelineMap([{ start: 10, end: 20, speed: 0.5 }, { start: 30, end: 40 }], 60);
    expect(map.displayDuration).toBe(70);
    expect(map.toDisplay(10)).toBe(10);
    expect(map.toDisplay(20)).toBe(30);
    expect(map.toDisplay(30)).toBe(40);
    expect(map.toSource(25)).toBe(17.5);
    expect(map.toSource(40)).toBe(30);
  });

  it('compresses sped-up segments', () => {
    const map = createTimelineMap([{ start: 0, end: 60, speed: 2 }], 60);
    expect(map.displayDuration).toBe(30);
    expect(map.toDisplay(60)).toBe(30);
    expect(map.toSource(15)).toBe(30);
  });

  it('lets the first overlapping segment set the rate and ignores markers', () => {
    const map = createTimelineMap([{ start: 0, end: 10, speed: 2 }, { start: 5, end: 15, speed: 0.5 }, { start: 20, speed: 4 }], 30);
    expect(map.toDisplay(10)).toBe(5);
    expect(map.toDisplay(15)).toBe(15);
    expect(map.displayDuration).toBe(30);
  });

  it('round-trips and extrapolates outside the file', () => {
    const map = createTimelineMap([{ start: 5, end: 15, speed: 0.25 }], 20);
    for (const time of [0, 5, 7.5, 15, 19]) expect(map.toSource(map.toDisplay(time))).toBeCloseTo(time);
    expect(map.toDisplay(22)).toBe(map.displayDuration + 2);
    expect(map.toSource(-1)).toBe(-1);
  });
});

describe('getWarpedImageSpans', () => {
  it('splits an image across pieces with matching inner offsets', () => {
    const map = createTimelineMap([{ start: 10, end: 20, speed: 0.5 }], 20);
    const spans = getWarpedImageSpans(map, 0, 20);
    expect(spans).toHaveLength(2);
    expect(spans[0]).toMatchObject({ left: 0, width: (10 / 30) * 100, innerLeft: -0, innerWidth: 200 });
    expect(spans[1]!.left).toBeCloseTo((10 / 30) * 100);
    expect(spans[1]!.innerLeft).toBeCloseTo(-100);
    expect(spans[1]!.innerWidth).toBeCloseTo(200);
  });
});

describe('getMaxScale', () => {
  it('is how stretched the most stretched part between two times is', () => {
    const map = createTimelineMap([{ start: 10, end: 20, speed: 0.5 }, { start: 30, end: 40, speed: 2 }], 60);
    expect(getMaxScale(map, 0, 9)).toBe(1);
    expect(getMaxScale(map, 5, 15)).toBe(2);
    expect(getMaxScale(map, 12, 18)).toBe(2);
    expect(getMaxScale(map, 32, 38)).toBe(0.5);
    expect(getMaxScale(map, 25, 38)).toBe(1);
    expect(getMaxScale(createTimelineMap([], 60), 0, 60)).toBe(1);
  });
});

describe('getSourceRanges (a drag across the timeline, in seconds of the recording)', () => {
  it('is one stretch on a plain timeline, whichever way it was dragged', () => {
    const map = createTimelineMap([{ start: 10, end: 20, speed: 0.5 }], 60);
    expect(getSourceRanges(map, 5, 20)).toEqual([{ start: 5, end: 15 }]);
    expect(getSourceRanges(map, 20, 5)).toEqual([{ start: 5, end: 15 }]);
  });

  it('is a stretch per clip across a clip shown out of order', () => {
    // 30-40, then 0-10 put after it, then 60-70: the timeline shows 0-40, the moved 0-10, then 40-90.
    const map = createTimelineMap([{ segId: 'a', start: 30, end: 40 }, { segId: 'b', start: 0, end: 10 }, { segId: 'c', start: 60, end: 70 }], 90, { arrange: true });
    expect(getSourceRanges(map, 38, 42)).toEqual([{ start: 38, end: 40 }, { start: 0, end: 2 }]);
  });
});

describe('getRetimeAutoScrollStep', () => {
  const lane = { left: 0, right: 1000 };

  it('does not scroll on a click or hold, even when the handle starts in the edge zone', () => {
    expect(getRetimeAutoScrollStep({ ...lane, startX: 995, pointerX: 995 })).toBe(0);
    expect(getRetimeAutoScrollStep({ ...lane, startX: 995, pointerX: 1001 })).toBe(0);
    expect(getRetimeAutoScrollStep({ ...lane, startX: 995, pointerX: 980 })).toBe(0);
  });

  it('scrolls once the pointer keeps moving outward past the start', () => {
    expect(getRetimeAutoScrollStep({ ...lane, startX: 995, pointerX: 1013 })).toBe(5);
    expect(getRetimeAutoScrollStep({ ...lane, startX: 500, pointerX: 980 })).toBe(10);
    expect(getRetimeAutoScrollStep({ ...lane, startX: 500, pointerX: 20 })).toBe(-10);
  });

  it('caps the speed', () => {
    expect(getRetimeAutoScrollStep({ ...lane, startX: 500, pointerX: 2000 })).toBe(30);
  });
});

describe('clips out of the recording\'s order (Beta 7)', () => {
  // A 90 s recording: Opening 4–16, Clutch 31–44, Clip 3 58–71.
  const opening = { segId: 'opening', start: 4, end: 16 };
  const clutch = { segId: 'clutch', start: 31, end: 44 };
  const clip3 = { segId: 'clip3', start: 58, end: 71 };

  it('keeps clips in order where they are', () => {
    expect(getMovedSegments([opening, clutch, clip3]).size).toBe(0);
    const map = createTimelineMap([opening, clutch, clip3], 90, { arrange: true });
    expect(map.displayDuration).toBe(90);
    expect(map.toDisplay(31)).toBe(31);
  });

  it('shows a clip put after a later one right after it, its own spot left in the recording', () => {
    // Clip 3 dragged between Opening and Clutch: Clutch now comes after Clip 3 and is shown out of order.
    const map = createTimelineMap([opening, clip3, clutch], 90, { arrange: true });
    expect([...getMovedSegments([opening, clip3, clutch])]).toEqual([['clutch', 71]]);
    expect(map.displayDuration).toBe(90 + 13);
    // The recording up to Clip 3's end, then Clutch, then the rest of the recording.
    expect(map.segmentToDisplay('clip3', 71)).toBe(71);
    expect(map.segmentToDisplay('clutch', 31)).toBe(71);
    expect(map.segmentToDisplay('clutch', 44)).toBe(84);
    expect(map.toDisplay(80)).toBe(93);
    // Clutch's own spot is still the recording (grey now).
    expect(map.toDisplay(35)).toBe(35);
    expect(map.toSource(75)).toBe(35);
    expect(map.movedSegmentAt(75)).toBe('clutch');
    expect(map.movedSegmentAt(35)).toBeUndefined();
  });

  it('puts a copy right after the clip it was copied from', () => {
    const copy = { segId: 'copy', start: 4, end: 16 };
    const map = createTimelineMap([opening, copy, clutch], 90, { arrange: true });
    expect(map.segmentToDisplay('opening', 16)).toBe(16);
    expect(map.segmentToDisplay('copy', 4)).toBe(16);
    expect(map.segmentToDisplay('clutch', 31)).toBe(31 + 12);
  });

  it('plays a moved clip at its own speed', () => {
    const map = createTimelineMap([opening, clip3, { ...clutch, speed: 0.5 }], 90, { arrange: true });
    expect(map.segmentToDisplay('clutch', 44)).toBe(71 + 26);
    // Its spot in the recording isn't slowed: it isn't exported from there.
    expect(map.toDisplay(44)).toBe(44);
  });

  it('lists what plays, left to right', () => {
    const map = createTimelineMap([opening, clip3, clutch], 90, { arrange: true });
    expect(getPlaybackPieces(map)).toEqual([{ sourceStart: 0, sourceEnd: 71, segId: undefined }, { sourceStart: 31, sourceEnd: 44, segId: 'clutch' }, { sourceStart: 71, sourceEnd: 90, segId: undefined }]);
  });
});

describe('getPlayheadClip (which clip out of order the playhead is on)', () => {
  // Clip 1 at 4–16, its copy after Clutch, and Clutch (31–44) in its place.
  const { pieces } = createTimelineMap([{ segId: 'one', start: 4, end: 16 }, { segId: 'clutch', start: 31, end: 44 }, { segId: 'copy', start: 4, end: 16 }], 90, { arrange: true });
  const on = (time: number, place: Parameters<typeof getPlayheadClip>[0]['place'], selectedId: string) => getPlayheadClip({ pieces, time, place, selectedId });

  it('is the clip that was pressed, whichever is selected', () => {
    expect(on(10, { segId: 'copy', selectedId: 'one' }, 'one')).toBe('copy');
    expect(on(10, { segId: 'copy', selectedId: 'one' }, 'copy')).toBe('copy');
    // Pressed on the recording's strip (clip 1, or a grey spot) with the copy selected.
    expect(on(10, { segId: undefined, selectedId: 'copy' }, 'copy')).toBeUndefined();
    expect(on(10, { segId: undefined, selectedId: 'copy' }, 'one')).toBeUndefined();
  });

  it('leaves it once the time does, but for the frame or two playing stops late', () => {
    expect(on(16.03, { segId: 'copy', selectedId: 'copy' }, 'copy')).toBe('copy');
    expect(on(17, { segId: 'copy', selectedId: 'copy' }, 'copy')).toBeUndefined();
    // An edge being dragged out past where it was.
    expect(on(17, { segId: 'copy', selectedId: 'copy', held: true }, 'copy')).toBe('copy');
  });

  it('is the selected clip when it holds the time and was selected since, or nothing was pressed', () => {
    expect(on(10, undefined, 'copy')).toBe('copy');
    expect(on(35, undefined, 'copy')).toBeUndefined();
    expect(on(10, { segId: undefined, selectedId: 'one' }, 'copy')).toBe('copy');
    // A clip in its own place is on the strip.
    expect(on(10, undefined, 'one')).toBeUndefined();
    expect(on(35, { segId: 'clutch', selectedId: 'clutch' }, 'clutch')).toBeUndefined();
  });
});

describe('what a view of the timeline shows, with a clip out of order in it', () => {
  // The recording up to 71, Clutch (31–44) at 71–84, then the rest of it.
  const map = createTimelineMap([{ segId: 'clip3', start: 58, end: 71 }, { segId: 'clutch', start: 31, end: 44 }], 90, { arrange: true });

  it('takes the longest stretch for the filmstrip', () => {
    expect(getMainSourceRange(map, 60, 75)).toEqual({ start: 60, end: 71 });
    expect(getMainSourceRange(map, 69, 80)).toEqual({ start: 31, end: 40 });
    expect(getMainSourceRange(map, 75, 80)).toEqual({ start: 35, end: 40 });
  });

  it("takes the recording's own strip for the ruler", () => {
    expect(getVisibleStrip(map, 60, 75)).toEqual({ start: 60, end: 71 });
    expect(getVisibleStrip(map, 69, 90)).toEqual({ start: 69, end: 77 });
    expect(getVisibleStrip(map, 75, 80)).toEqual({ start: 71, end: 71 });
  });
});

describe('getArrangedPlaybackPieces', () => {
  const opening = { segId: 'opening', start: 4, end: 16 };
  const clutch = { segId: 'clutch', start: 31, end: 44 };
  const clip3 = { segId: 'clip3', start: 58, end: 71 };

  it('plays clips put out of order where they are, in either editor', () => {
    expect(getArrangedPlaybackPieces([opening, clip3, clutch], 90, false)).toEqual([{ sourceStart: 0, sourceEnd: 71, segId: undefined }, { sourceStart: 31, sourceEnd: 44, segId: 'clutch' }, { sourceStart: 71, sourceEnd: 90, segId: undefined }]);
  });

  it('leaves playing alone with the clips in order, cut away, or no length yet', () => {
    expect(getArrangedPlaybackPieces([opening, clutch, clip3], 90, false)).toBeUndefined();
    expect(getArrangedPlaybackPieces([opening, clip3, clutch], 90, true)).toBeUndefined();
    expect(getArrangedPlaybackPieces([opening, clip3, clutch], Number.NaN, false)).toBeUndefined();
  });
});
