import { useCallback, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useReducedMotionConfig } from 'motion/react';

/** I, O, undo and the like move a clip's edges with a short glide: quick, but clearly a move. */
export const glideMs = 180;
const easeOut = (progress: number) => 1 - ((1 - progress) ** 3);

interface Edges { start: number, end: number | undefined }
type Shown = ReadonlyMap<string, Edges>;
type EdgedSegment = Edges & { segId: string };

const sameEdges = (a: Edges | undefined, b: Edges) => a != null && a.start === b.start && a.end === b.end;
const getEdges = (segments: readonly { segId: string, start: number, end?: number | undefined }[]) => segments.map(({ segId, start, end }): EdgedSegment => ({ segId, start, end }));

/**
 * The clips' edges as they're on screen right now, for what draws them and for a glide that starts mid-way through
 * another. A clip whose edges stay keeps the same object, so in a glide only the clips that move are drawn.
 */
export function createShownEdges(edges: readonly EdgedSegment[]) {
  let shown = new Map(edges.map(({ segId, start, end }): [string, Edges] => [segId, { start, end }]));
  const listeners = new Set<() => void>();
  return {
    get: (): Shown => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** A step of a glide, to be drawn. */
    show: (next: readonly EdgedSegment[]) => {
      shown = new Map(next.map(({ segId, start, end }): [string, Edges] => {
        const was = shown.get(segId);
        return [segId, was != null && sameEdges(was, { start, end }) ? was : { start, end }];
      }));
      listeners.forEach((listener) => listener());
    },
    /** Edges that are drawn already (a drag's, a clip's just added): remembered in place, without a render of its own. */
    catchUp: (drawn: readonly EdgedSegment[]) => {
      const left = new Set(shown.keys());
      for (const { segId, start, end } of drawn) {
        left.delete(segId);
        const was = shown.get(segId);
        if (was != null) Object.assign(was, { start, end });
        else shown.set(segId, { start, end });
      }
      left.forEach((segId) => shown.delete(segId));
    },
  };
}

/** Where the clips are drawn: `edges` has the edges shown, unless they're `still`, drawn right where they are. */
export interface Glide { edges: ReturnType<typeof createShownEdges>, still: boolean }

/**
 * The clips as the timeline draws them: when an edit moves a clip's edges, they glide from where they're shown to the
 * new place. Every lane draws from these edges (the clip block with its frames, its audio and the waveform, its speed
 * band: useShownEdges, useShownSegments), all in one update, so they move as one, in every frame, and nothing else is
 * drawn. At once while something is dragged (`instant`: the edge follows the pointer) and with Reduce motion. Only for
 * drawing: everything else uses the clips themselves.
 */
export default function useGlide(segments: readonly { segId: string, start: number, end?: number | undefined }[], instant: boolean): Glide {
  const reduceMotion = useReducedMotionConfig() === true;
  const still = instant || reduceMotion;
  const [shownEdges] = useState(() => createShownEdges(getEdges(segments)));

  // Started before the edit's frame is painted, and timed from then, so the first frame already moves.
  useLayoutEffect(() => {
    const targets = getEdges(segments);
    const from = shownEdges.get();
    // Nothing to glide (a clip added or removed, or a drag): they're drawn where they are.
    if (still || !targets.some((to) => from.has(to.segId) && !sameEdges(from.get(to.segId), to))) {
      shownEdges.catchUp(targets);
      return undefined;
    }
    // Counted from a frame ago: the key's own frame (whose clock reads earlier than now) already takes the first step.
    const startAt = performance.now() - (1000 / 60);
    let frame = requestAnimationFrame(function step(time) {
      const progress = Math.min(1, Math.max(0, time - startAt) / glideMs);
      const eased = easeOut(progress);
      const lerp = (a: number, b: number) => a + ((b - a) * eased);
      // Drawn in this very frame (an update from here would otherwise wait for the next one).
      flushSync(() => shownEdges.show(targets.map((to) => {
        const was = from.get(to.segId);
        if (was == null || progress >= 1) return to;
        return { segId: to.segId, start: lerp(was.start, to.start), end: was.end != null && to.end != null ? lerp(was.end, to.end) : to.end };
      })));
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [segments, shownEdges, still]);

  return useMemo(() => ({ edges: shownEdges, still }), [shownEdges, still]);
}

/** One clip's edges as they're drawn. */
export function useShownEdges<E extends number | undefined>({ edges, still }: Glide, segId: string, start: number, end: E): { start: number, end: E } {
  const shown = useSyncExternalStore(edges.subscribe, useCallback(() => edges.get().get(segId), [edges, segId]));
  return still || shown == null ? { start, end } : { start: shown.start, end: (end != null && shown.end != null ? shown.end : end) as E };
}

/** All of them, with their edges as they're drawn (the same list while nothing glides). */
export function useShownSegments<T extends { segId: string, start: number, end?: number | undefined }>({ edges: shownEdges, still }: Glide, segments: readonly T[]): readonly T[] {
  const shown = useSyncExternalStore(shownEdges.subscribe, shownEdges.get);
  return useMemo(() => {
    if (still) return segments;
    let any = false;
    const drawn = segments.map((seg) => {
      const edges = shown.get(seg.segId);
      if (edges == null || sameEdges(edges, { start: seg.start, end: seg.end })) return seg;
      any = true;
      return { ...seg, start: edges.start, end: edges.end };
    });
    return any ? drawn : segments;
  }, [segments, shown, still]);
}
