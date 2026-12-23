/** How much of what's left of a job's stretch one encode fills before the next one (if any) carries on from there. */
const encodeShare = 0.9;

/**
 * One export job's progress as the simple editor shows it, only ever moving forward. A size-limited job's first encode
 * fills 90% of its stretch; if a second one runs (sharper, or smaller), it carries on from there instead of starting
 * the strip again, so nothing gives it away. A job done in one encode goes from 90% to done as it
 * finishes. Progress reported without an attempt (a lossless copy, a job that was skipped) is a step of its own like
 * an encode: a copy that turns out too big after all still leaves room for the encode that follows it.
 */
export default function createForwardJobProgress() {
  let step: number | undefined;
  let from = 0;
  let to = 0;
  let shown = 0;
  return (progress: number, attemptNumber: number | undefined) => {
    const clamped = Math.min(1, Math.max(0, progress));
    const thisStep = attemptNumber ?? 0;
    if (thisStep !== step) {
      step = thisStep;
      from = shown;
      to = shown + (1 - shown) * encodeShare;
    }
    shown = Math.max(shown, from + (to - from) * clamped);
    return shown;
  };
}

/**
 * The progress of `count` clips that may be made side by side, as one number that never goes back: a clip counts with the
 * furthest it got. FFmpeg's last line can come after its clip is done, and a clip that's made again starts from nothing.
 */
export function createClipsProgress({ count, onProgress }: { count: number, onProgress: (progress: number) => void }) {
  const furthest = Array.from({ length: count }, () => 0);
  return (index: number, progress: number) => {
    furthest[index] = Math.max(furthest[index] ?? 0, progress);
    onProgress(furthest.reduce((total, clip) => total + clip, 0) / count);
  };
}
