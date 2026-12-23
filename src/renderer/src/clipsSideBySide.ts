import pMap from 'p-map';

// Several clips of one export, each into its own file (Beta 8): a GPU encodes a few at once in about half the time it
// takes one after another. But how many it takes at once depends on the card and on what else is using it, and a
// failure for that reason looks like any other. So nothing is concluded from a clip that fails beside others: it's
// made again on its own, the way every clip was made before.

/** Clips made at once on the GPU, once its encoder is seen to work. */
export const gpuClipsAtOnce = 3;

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
 * What this session's exports have shown to work on the GPU (`getProofKey`): the next export just like one of them needs
 * no clip on its own first, so two clips go together too. All forgotten when a clip fails beside others.
 */
const proven = new Set<string>();
/** What failed beside others in this session: always one clip on its own first, as in a session's first export. */
const failedTogether = new Set<string>();

/**
 * Makes `count` clips. One at a time until one of them shows the fast way works (`isProof`: made on the GPU, with
 * every fallback, so it's settled what works on this PC), unless this session has shown it already (`getProofKey`); the
 * rest then `atOnce` at a time. A clip that throws
 * {@link SideBySideEncodeFailedError} is made again on its own afterwards. After any other failure the clips being made
 * are stopped (`clipSignal`), none is started or tried again, and the failure is thrown once they have ended.
 *
 * `results` is filled as clips finish, so what was made before a failure is still known.
 */
export default async function makeClipsAFewAtATime<T>({ count, atOnce, signal, makeClip, isProof, getProofKey, results }: {
  count: number,
  atOnce: number,
  signal: AbortSignal,
  /** Makes one clip. `sideBySide`: other clips are being made too. */
  makeClip: (index: number, sideBySide: boolean, clipSignal: AbortSignal) => Promise<T>,
  isProof: (result: T) => boolean,
  /** Everything that decides how the GPU is used for these clips, as it is now: only the same again counts as shown. */
  getProofKey?: (() => Promise<string>) | undefined,
  results: (T | undefined)[],
}) {
  let next = 0;
  // Only ever saves time: an export never fails over it.
  const getKey = async () => getProofKey?.().catch(() => undefined);
  const keyBefore = await getKey();
  let settled = keyBefore != null && proven.has(keyBefore);
  while (next < count && !(settled && count - next >= 2)) {
    signal.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop
    const result = await makeClip(next, false, signal);
    // eslint-disable-next-line no-param-reassign
    results[next] = result;
    settled = isProof(result);
    next += 1;
  }
  // Asked again: a clip's fallbacks may have settled on another encoder.
  const key = await getKey();
  if (key != null && settled && !failedTogether.has(key)) proven.add(key);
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
    }
  }, { concurrency: atOnce });
  if (onTheirOwn.length > 0) {
    proven.clear();
    if (key != null) failedTogether.add(key);
  }
  if (failure != null) throw failure.error;

  for (const index of onTheirOwn.sort((a, b) => a - b)) {
    signal.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop, no-param-reassign
    results[index] = await makeClip(index, false, signal);
  }
}

/**
 * Makes `count` clips that need no GPU, `atOnce` at a time. When one fails, no new one starts and the ones being made are
 * stopped (`clipSignal`); the failure is thrown once they have ended: nothing may still be writing (or need a file they
 * share) once the user can export again.
 */
export async function makeClipsTogether<T>({ count, atOnce, signal, makeClip }: {
  count: number,
  atOnce: number,
  signal?: AbortSignal | undefined,
  makeClip: (index: number, clipSignal: AbortSignal) => Promise<T>,
}) {
  const stopOthers = new AbortController();
  const clipSignal = signal != null ? AbortSignal.any([signal, stopOthers.signal]) : stopOthers.signal;
  let failure: { error: unknown } | undefined;
  const results = await pMap(Array.from({ length: count }, (_, i) => i), async (index) => {
    if (failure != null) return undefined;
    try {
      return await makeClip(index, clipSignal);
    } catch (error) {
      failure ??= { error };
      stopOthers.abort();
      return undefined;
    }
  }, { concurrency: atOnce });
  if (failure != null) throw failure.error;
  return results as T[];
}
