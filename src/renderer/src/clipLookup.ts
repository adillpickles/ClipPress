/**
 * The first clip in the list that plays a time, for asking about many times one after another (each pixel of the waveform):
 * the list is only searched again once the time has passed a clip's edge.
 */
export default function createClipLookup<T extends { start: number, end?: number | undefined }>(clips: readonly T[]) {
  // The stretch around the last time asked that no clip starts or ends in, and the clip there.
  let from = 0;
  let to = 0;
  let found: T | undefined;
  return (time: number) => {
    if (time >= from && time < to) return found;
    from = -Infinity;
    to = Infinity;
    found = undefined;
    for (const clip of clips) {
      const { start, end = start } = clip;
      if (found == null && time >= start && time < end) found = clip;
      for (const edge of [start, end]) {
        if (edge <= time) from = Math.max(from, edge);
        else to = Math.min(to, edge);
      }
    }
    return found;
  };
}
