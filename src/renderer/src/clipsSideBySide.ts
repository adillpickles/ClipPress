import pMap from 'p-map';

// Several clips of one export, each into its own file (Beta 8): a GPU encodes a few at once in about half the time it
// takes one after another. But how many it takes at once depends on the card and on what else is using it, and a
// failure for that reason looks like any other. So nothing is concluded from a clip that fails beside others: it's
// made again on its own, the way every clip was made before.

/**
 * A clip made while other clips were being made failed in a way that may be the others' doing. Nothing was concluded
 * from it about the GPU: the clip is to be made again on its own.
 */
export class SideBySideEncodeFailedError extends Error {
  constructor(cause: unknown) {
    super('A clip made beside others failed', { cause });
    this.name = 'SideBySideEncodeFailedError';
  }
}

/**
 * Makes `count` clips. One at a time until one of them shows the fast way works (`isProof`: made on the GPU, with
 * every fallback, so it's settled what works on this PC); the rest then `atOnce` at a time. A clip that throws
 * {@link SideBySideEncodeFailedError} is made again on its own afterwards. Any other failure (Cancel too) stops the
 * clips still being made and is thrown once they have stopped.
 *
 * `results` is filled as clips finish, so what was made before a failure is still known.
 */
export default async function makeClipsAFewAtATime<T>({ count, atOnce, signal, makeClip, isProof, stopRunning, results }: {
  count: number,
  atOnce: number,
  signal: AbortSignal,
  /** Makes one clip. `sideBySide`: other clips are being made too. */
  makeClip: (index: number, sideBySide: boolean, clipSignal: AbortSignal) => Promise<T>,
  isProof: (result: T) => boolean,
  /** Stops the clips being made right now (their signal alone only keeps them from going on to another try). */
  stopRunning?: (() => void) | undefined,
  results: (T | undefined)[],
}) {
  let next = 0;
  let proven = false;
  while (next < count && !(proven && count - next >= 2)) {
    signal.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop
    const result = await makeClip(next, false, signal);
    // eslint-disable-next-line no-param-reassign
    results[next] = result;
    proven = isProof(result);
    next += 1;
  }
  if (next >= count) return;

  const stopOthers = new AbortController();
  const anySignal = AbortSignal.any([signal, stopOthers.signal]);
  const onTheirOwn: number[] = [];
  let failure: { error: unknown } | undefined;
  await pMap(Array.from({ length: count - next }, (_, i) => next + i), async (index) => {
    if (failure != null) return;
    try {
      // eslint-disable-next-line no-param-reassign
      results[index] = await makeClip(index, true, anySignal);
    } catch (error) {
      if (failure != null) return;
      if (error instanceof SideBySideEncodeFailedError) {
        console.warn('A clip made beside others failed; it will be made on its own', error.cause);
        onTheirOwn.push(index);
        return;
      }
      failure = { error };
      stopOthers.abort();
      stopRunning?.();
    }
  }, { concurrency: atOnce });
  if (failure != null) throw failure.error;

  for (const index of onTheirOwn.sort((a, b) => a - b)) {
    signal.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop, no-param-reassign
    results[index] = await makeClip(index, false, signal);
  }
}
