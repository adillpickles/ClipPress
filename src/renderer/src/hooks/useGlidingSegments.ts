import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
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

/** The clips' edges as they're on screen right now, for a glide that starts mid-way through another. */
function createShownEdges(edges: readonly EdgedSegment[]) {
  const toMap = (list: readonly EdgedSegment[]) => new Map(list.map(({ segId, start, end }): [string, Edges] => [segId, { start, end }]));
  let shown = toMap(edges);
  const listeners = new Set<() => void>();
  return {
    get: (): Shown => shown,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    /** A step of a glide, to be drawn. */
    show: (next: readonly EdgedSegment[]) => {
      shown = toMap(next);
      listeners.forEach((listener) => listener());
    },
    /** Edges that are drawn already (a drag's, a clip's just added): remembered in place, without a render of its own. */
    catchUp: (drawn: readonly EdgedSegment[]) => {
      shown.clear();
      toMap(drawn).forEach((value, segId) => shown.set(segId, value));
    },
  };
}

/**
 * The clips as the timeline draws them: when an edit moves a clip's edges, they glide from where they're shown to the
 * new place. Every lane draws from this one list (the clip block with its frames, its audio and the waveform, its speed
 * band), so they move as one, in every frame. At once while something is dragged (`instant`: the edge follows the
 * pointer) and with Reduce motion. Only for drawing: everything else uses the clips themselves.
 */
export default function useGlidingSegments<T extends { segId: string, start: number, end?: number | undefined }>(segments: readonly T[], instant: boolean): readonly T[] {
  const reduceMotion = useReducedMotionConfig() === true;
  const still = instant || reduceMotion;
  const [shownEdges] = useState(() => createShownEdges(getEdges(segments)));
  const shown = useSyncExternalStore(shownEdges.subscribe, shownEdges.get);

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
