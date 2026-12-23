import { getSegmentSpeed } from './segmentSpeed';

interface TimelinePiece {
  sourceStart: number,
  sourceEnd: number,
  displayStart: number,
  /** Display seconds per source second. */
  scale: number,
  /** A clip shown out of the recording's order (moved or copied there): its own piece, not the recording's. */
  segId?: string | undefined,
}

export interface TimelineMap {
  /** Source seconds → timeline (display) seconds, on the recording's own strip. */
  toDisplay: (sourceTime: number) => number,
  /** Timeline (display) seconds → source seconds. */
  toSource: (displayTime: number) => number,
  /** A clip's own times → timeline seconds: where that clip is drawn (moved, or in place up to its own end). */
  segmentToDisplay: (segId: string, sourceTime: number) => number,
  /** The clip shown at a timeline position, when it's one shown out of order. */
  movedSegmentAt: (displayTime: number) => string | undefined,
  displayDuration: number,
  pieces: TimelinePiece[],
}

export interface TimelineSegment {
  segId?: string | undefined,
  start: number,
  end?: number | undefined,
  speed?: number | undefined,
}

/**
 * Which clips the timeline shows out of the recording's order (Beta 7): left to right is the export's order, and the
 * recording stays in it with what's cut out in grey, so a clip that comes earlier in the recording than the one before
 * it is shown where it was put, after that one; its own spot stays grey. Returns, for each such clip, the recording
 * time it's shown at (the end of the clip in place before it). With the clips in order (almost always), none.
 */
export function getMovedSegments(segments: readonly TimelineSegment[]) {
  const insertAt = new Map<string, number>();
  let cursor = 0;
  for (const segment of segments) {
    if (segment.end != null && segment.end > segment.start && segment.segId != null) {
      if (segment.start >= cursor - 1e-6) cursor = Math.max(cursor, segment.end);
      else insertAt.set(segment.segId, cursor);
    }
  }
  return insertAt;
}

/**
 * Lays the source file out the way the edit plays: a retimed segment occupies its output
 * length and everything after it ripples, like Resolve's retime controls. Cut gaps stay at
 * normal speed. Where segments overlap, the first one in segment order sets the rate. Segments are in the export's
 * order: with `arrange` (the timeline, in either editor), one out of the recording's order is drawn where it was put
 * (getMovedSegments); without it every clip stays at its place in the recording.
 */
export function createTimelineMap(segments: TimelineSegment[], fileDuration: number, { arrange = false }: { arrange?: boolean } = {}): TimelineMap {
  const insertAt = arrange ? getMovedSegments(segments) : new Map<string, number>();
  const moved = segments.filter((segment): segment is typeof segment & { end: number, segId: string } => segment.segId != null && insertAt.has(segment.segId) && segment.end != null);
  const retimed = segments.filter((segment): segment is typeof segment & { end: number } => (
    segment.end != null && segment.end > segment.start && getSegmentSpeed(segment) !== 1 && !(segment.segId != null && insertAt.has(segment.segId))
  ));
  const clamp = (time: number) => Math.min(fileDuration, Math.max(0, time));
  const insertionTimes = [...new Set(insertAt.values())].map((time) => clamp(time));
  const edges = [...new Set([0, fileDuration, ...retimed.flatMap((segment) => [clamp(segment.start), clamp(segment.end)]), ...insertionTimes])].sort((a, b) => a - b);

  const pieces: TimelinePiece[] = [];
  let displayStart = 0;
  const addMovedAt = (time: number) => {
    for (const segment of moved) {
      if (clamp(insertAt.get(segment.segId)!) === time) {
        const scale = 1 / getSegmentSpeed(segment);
        pieces.push({ sourceStart: segment.start, sourceEnd: segment.end, displayStart, scale, segId: segment.segId });
        displayStart += (segment.end - segment.start) * scale;
      }
    }
  };
  for (let i = 0; i < edges.length - 1; i += 1) {
    const sourceStart = edges[i]!;
    const sourceEnd = edges[i + 1]!;
    addMovedAt(sourceStart);
    const owner = retimed.find((segment) => segment.start <= sourceStart && segment.end >= sourceEnd);
    const scale = owner != null ? 1 / getSegmentSpeed(owner) : 1;
    const last = pieces.at(-1);
    if (last != null && last.segId == null && last.scale === scale && last.sourceEnd === sourceStart) {
      last.sourceEnd = sourceEnd;
    } else {
      pieces.push({ sourceStart, sourceEnd, displayStart, scale });
    }
    displayStart += (sourceEnd - sourceStart) * scale;
  }
  addMovedAt(edges.at(-1) ?? fileDuration);
  if (pieces.length === 0) pieces.push({ sourceStart: 0, sourceEnd: fileDuration, displayStart: 0, scale: 1 });

  const displayDuration = displayStart;
  const strip = pieces.filter((piece) => piece.segId == null);
  const pieceEnd = (piece: TimelinePiece) => piece.displayStart + ((piece.sourceEnd - piece.sourceStart) * piece.scale);
  const within = (piece: TimelinePiece, sourceTime: number) => piece.displayStart + ((Math.min(Math.max(sourceTime, piece.sourceStart), piece.sourceEnd) - piece.sourceStart) * piece.scale);

  // Times outside the file extrapolate at normal speed from the nearest end.
  const toDisplay = (sourceTime: number) => {
    const piece = strip.find((candidate) => sourceTime < candidate.sourceEnd) ?? strip.at(-1)!;
    if (sourceTime < piece.sourceStart) return piece.displayStart - (piece.sourceStart - sourceTime);
    return within(piece, sourceTime) + Math.max(0, sourceTime - piece.sourceEnd);
  };
  // A time on the recording's strip, up to the end of the piece it ends: a clip in place before an inserted one ends
  // where that one begins, not after it.
  const toDisplayEnding = (sourceTime: number) => {
    const piece = strip.find((candidate) => sourceTime <= candidate.sourceEnd) ?? strip.at(-1)!;
    return within(piece, sourceTime);
  };

  const toSource = (displayTime: number) => {
    const piece = pieces.find((candidate) => displayTime < pieceEnd(candidate)) ?? pieces.at(-1)!;
    if (displayTime < piece.displayStart) return piece.sourceStart - (piece.displayStart - displayTime);
    const end = pieceEnd(piece);
    return piece.sourceStart + ((Math.min(displayTime, end) - piece.displayStart) / piece.scale) + Math.max(0, displayTime - end);
  };

  const ends = new Map(segments.flatMap((segment) => (segment.segId != null && segment.end != null ? [[segment.segId, segment.end] as const] : [])));
  const segmentToDisplay = (segId: string, sourceTime: number) => {
    const movedPiece = pieces.find((piece) => piece.segId === segId);
    if (movedPiece != null) return within(movedPiece, sourceTime);
    const end = ends.get(segId);
    return end != null && sourceTime >= end - 1e-9 ? toDisplayEnding(sourceTime) : toDisplay(sourceTime);
  };

  const movedSegmentAt = (displayTime: number) => pieces.find((piece) => piece.segId != null && displayTime >= piece.displayStart && displayTime < pieceEnd(piece))?.segId;

  return { toDisplay, toSource, segmentToDisplay, movedSegmentAt, displayDuration, pieces };
}

/**
 * The order the timeline plays in: the recording's strip and the clips shown out of order, each a stretch of the
 * recording, left to right. Playing jumps from one to the next.
 */
export function getPlaybackPieces(map: TimelineMap) {
  return map.pieces.map(({ sourceStart, sourceEnd, segId }) => ({ sourceStart, sourceEnd, segId }));
}

/**
 * The pieces playing follows when some clips are out of the recording's order (in either editor, as the export follows
 * that order too); undefined when they're all in order, or the clips are what's cut away.
 */
export function getArrangedPlaybackPieces(segments: TimelineSegment[], fileDuration: number, invertCutSegments: boolean) {
  if (invertCutSegments || !(fileDuration > 0) || !Number.isFinite(fileDuration)) return undefined;
  if (getMovedSegments(segments).size === 0) return undefined;
  return getPlaybackPieces(createTimelineMap(segments, fileDuration, { arrange: true }));
}

/** Where the playhead was last put, while some clips are out of the recording's order. */
export interface PlayheadPlace {
  /** The clip it was put on, or none: on the recording's own strip. */
  segId: string | undefined,
  /** The clip that was selected then. */
  selectedId: string | undefined,
  /** An edge of the clip is being dragged: the playhead stays on it, also while it goes past the edge the clip had. */
  held?: boolean | undefined,
}

/** Past the clip's own ends the playhead still counts as on it by this much: playing stops a frame or two late. */
const playheadPlaceTolerance = 0.1;

/**
 * The clip shown out of order that the playhead is on, if any: the moment it's at can be in the timeline more than
 * once (on such a clip, on the grey spot it left, on a copy). It's where the playhead was last put, unless a clip that
 * holds that moment was selected since; when it wasn't put anywhere, the selected clip.
 */
export function getPlayheadClip({ pieces, time, place, selectedId }: {
  pieces: readonly { segId?: string | undefined, sourceStart: number, sourceEnd: number }[],
  time: number,
  place: PlayheadPlace | undefined,
  selectedId: string | undefined,
}) {
  const find = (segId: string | undefined, tolerance = 0) => (segId != null
    ? pieces.find((piece) => piece.segId === segId && time >= piece.sourceStart - tolerance && time <= piece.sourceEnd + tolerance)?.segId
    : undefined);
  if (place == null) return find(selectedId);
  if (place.held && pieces.some((piece) => piece.segId != null && piece.segId === place.segId)) return place.segId;
  return (selectedId !== place.selectedId ? find(selectedId) : undefined) ?? find(place.segId, playheadPlaceTolerance);
}

/**
 * The stretches of the recording between two places on the timeline (display seconds): one per piece crossed, since a
 * drag over a clip shown out of order covers the end of one stretch and the start of another.
 */
export function getSourceRanges(map: TimelineMap, displayFrom: number, displayTo: number) {
  const from = Math.min(displayFrom, displayTo);
  const to = Math.max(displayFrom, displayTo);
  const ranges: { start: number, end: number }[] = [];
  for (const piece of map.pieces) {
    const pieceEnd = piece.displayStart + ((piece.sourceEnd - piece.sourceStart) * piece.scale);
    const lo = Math.max(from, piece.displayStart);
    const hi = Math.min(to, pieceEnd);
    if (hi > lo) {
      const start = piece.sourceStart + ((lo - piece.displayStart) / piece.scale);
      const end = piece.sourceStart + ((hi - piece.displayStart) / piece.scale);
      const last = ranges.at(-1);
      // Two pieces of the recording's own strip that run on are one stretch.
      if (last != null && Math.abs(last.end - start) < 1e-9) last.end = end;
      else ranges.push({ start, end });
    }
  }
  return ranges;
}

/** The stretch of the recording a view of the timeline (display seconds) shows the most of. */
export function getMainSourceRange(map: TimelineMap, displayFrom: number, displayTo: number) {
  const [first, ...rest] = getSourceRanges(map, displayFrom, displayTo);
  return rest.reduce((longest, range) => (longest == null || range.end - range.start > longest.end - longest.start ? range : longest), first);
}

/**
 * The stretch of the recording's own strip in a view of the timeline (display seconds): it runs on past the clips shown
 * out of order, which have no times of their own on the ruler. Empty, where such a clip fills the view.
 */
export function getVisibleStrip(map: TimelineMap, displayFrom: number, displayTo: number) {
  const strip = map.pieces.filter((piece) => piece.segId == null);
  const at = (display: number) => {
    const piece = strip.findLast((candidate) => candidate.displayStart <= display);
    return piece != null ? Math.min(piece.sourceEnd, piece.sourceStart + ((display - piece.displayStart) / piece.scale)) : (strip[0]?.sourceStart ?? 0);
  };
  return { start: at(displayFrom), end: at(displayTo) };
}

/**
 * Splits an image covering source [from, to] into one clipped span per timeline piece, so
 * waveforms stretch inside slowed segments and compress inside sped-up ones.
 * Percentages are relative to a lane spanning `laneDuration` (outer) and to each span (inner).
 */
export function getWarpedImageSpans(map: TimelineMap, from: number, to: number, laneDuration = map.displayDuration) {
  if (!(to > from) || !(laneDuration > 0)) return [];
  return map.pieces.flatMap((piece) => {
    const start = Math.max(from, piece.sourceStart);
    const end = Math.min(to, piece.sourceEnd);
    if (!(end > start)) return [];
    // Within the piece itself: a clip shown out of order has its own place on the timeline.
    const displayStart = piece.displayStart + ((start - piece.sourceStart) * piece.scale);
    const spanDisplay = (end - start) * piece.scale;
    if (!(spanDisplay > 0)) return [];
    return [{
      left: (displayStart / laneDuration) * 100,
      width: (spanDisplay / laneDuration) * 100,
      innerLeft: (-((start - from) * piece.scale) / spanDisplay) * 100,
      innerWidth: (((to - from) * piece.scale) / spanDisplay) * 100,
    }];
  });
}

/**
 * The most display seconds per source second between two source times: where the timeline is most stretched (a
 * slowed segment), so a pixel spans the least of the file.
 */
export function getMaxScale(map: TimelineMap, from: number, to: number) {
  const scales = map.pieces.filter((piece) => piece.sourceEnd > from && piece.sourceStart < to).map((piece) => piece.scale);
  return scales.length > 0 ? Math.max(...scales) : 1;
}

const retimeAutoScrollEdge = 40;
/** How far past the starting point the pointer must travel before a drag that began in an edge zone scrolls. */
const retimeAutoScrollArmDistance = 8;
const retimeAutoScrollMaxStep = 30;

/**
 * Pixels to scroll the timeline this frame while dragging a retime handle.
 *
 * Scrolling only starts when the pointer moves toward an edge beyond where the drag began. A
 * handle that already sits in the edge zone (a clip filling the timeline) must not scroll on a
 * plain click: scrolling moves the handle, which would keep retiming the clip with no movement.
 */
export function getRetimeAutoScrollStep({ pointerX, startX, left, right }: { pointerX: number, startX: number, left: number, right: number }) {
  const rightZone = Math.max(right - retimeAutoScrollEdge, startX + retimeAutoScrollArmDistance);
  const leftZone = Math.min(left + retimeAutoScrollEdge, startX - retimeAutoScrollArmDistance);
  let overshoot = 0;
  if (pointerX > rightZone) overshoot = pointerX - rightZone;
  else if (pointerX < leftZone) overshoot = pointerX - leftZone;
  return Math.max(-retimeAutoScrollMaxStep, Math.min(retimeAutoScrollMaxStep, overshoot / 2));
}
