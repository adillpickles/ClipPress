import { describe, expect, it } from 'vitest';

import makeClipsAFewAtATime, { SideBySideEncodeFailedError } from './clipsSideBySide';

interface Made { index: number, onGpu: boolean }

/** Clips that take a moment each; records how they were asked for and how many ran at once. */
function setup({ onGpu = () => true, fail }: {
  onGpu?: (index: number) => boolean,
  fail?: (index: number, sideBySide: boolean) => unknown,
} = {}) {
  const calls: { index: number, sideBySide: boolean }[] = [];
  let running = 0;
  let mostAtOnce = 0;
  const makeClip = async (index: number, sideBySide: boolean, signal: AbortSignal): Promise<Made> => {
    calls.push({ index, sideBySide });
    running += 1;
    mostAtOnce = Math.max(mostAtOnce, running);
    try {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      signal.throwIfAborted();
      const error = fail?.(index, sideBySide);
      if (error != null) throw error;
      return { index, onGpu: onGpu(index) };
    } finally {
      running -= 1;
    }
  };
  return { calls, makeClip, getMostAtOnce: () => mostAtOnce };
}

const run = (count: number, test: ReturnType<typeof setup>, signal = new AbortController().signal) => {
  const results: (Made | undefined)[] = [];
  let stopped = 0;
  const done = makeClipsAFewAtATime({ count, atOnce: 3, signal, makeClip: test.makeClip, isProof: (made) => made.onGpu, stopRunning: () => { stopped += 1; }, results });
  return { results, done, getStopped: () => stopped };
};

describe('makeClipsAFewAtATime', () => {
  it('makes the first clip on its own, then the rest a few at a time', async () => {
    const test = setup();
    const { results, done } = run(6, test);
    await done;
    expect(results.map((made) => made?.index)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(test.calls[0]).toEqual({ index: 0, sideBySide: false });
    expect(test.calls.slice(1).every((call) => call.sideBySide)).toBe(true);
    expect(test.getMostAtOnce()).toBe(3);
  });

  it('stays one at a time while no clip was made on the GPU', async () => {
    const test = setup({ onGpu: () => false });
    await run(4, test).done;
    expect(test.calls.every((call) => !call.sideBySide)).toBe(true);
    expect(test.getMostAtOnce()).toBe(1);
  });

  it('waits for a clip made on the GPU before going side by side (the first was copied as it was)', async () => {
    const test = setup({ onGpu: (index) => index >= 1 });
    await run(5, test).done;
    expect(test.calls.slice(0, 2).map((call) => call.sideBySide)).toEqual([false, false]);
    expect(test.calls.slice(2).every((call) => call.sideBySide)).toBe(true);
  });

  it('makes one or two clips as before', async () => {
    const one = setup();
    await run(1, one).done;
    expect(one.calls).toEqual([{ index: 0, sideBySide: false }]);
    const two = setup();
    await run(2, two).done;
    // One clip left after the first: nothing to put beside it.
    expect(two.calls.every((call) => !call.sideBySide)).toBe(true);
  });

  it('makes a clip that failed beside others again on its own', async () => {
    const test = setup({ fail: (index, sideBySide) => (index === 2 && sideBySide ? new SideBySideEncodeFailedError(new Error('no free encoder')) : undefined) });
    const { results, done } = run(4, test);
    await done;
    expect(results.map((made) => made?.index)).toEqual([0, 1, 2, 3]);
    expect(test.calls.filter((call) => call.index === 2)).toEqual([{ index: 2, sideBySide: true }, { index: 2, sideBySide: false }]);
    expect(test.calls.at(-1)).toEqual({ index: 2, sideBySide: false });
    // Nothing was stopped for it.
    expect((await (async () => { const again = run(4, setup({ fail: (index, sideBySide) => (index === 1 && sideBySide ? new SideBySideEncodeFailedError(new Error('busy')) : undefined) })); await again.done; return again.getStopped(); })())).toBe(0);
  });

  it('stops the others on a real failure, throws it once they have stopped, and keeps what was made', async () => {
    const boom = new Error('cannot be made that small');
    const test = setup({ fail: (index) => (index === 2 ? boom : undefined) });
    const { results, done, getStopped } = run(6, test);
    await expect(done).rejects.toBe(boom);
    expect(getStopped()).toBe(1);
    expect(results[0]?.index).toBe(0);
    // Nothing was started after the failure, and nothing is left running.
    expect(test.calls.some((call) => call.index === 5)).toBe(false);
    expect(results[2]).toBeUndefined();
  });

  it('a failure on its own retry is thrown', async () => {
    const boom = new Error('still failing');
    const test = setup({ fail: (index, sideBySide) => (index === 3 ? (sideBySide ? new SideBySideEncodeFailedError(boom) : boom) : undefined) });
    await expect(run(4, test).done).rejects.toBe(boom);
  });

  it('stops on Cancel', async () => {
    const cancel = new AbortController();
    const test = setup();
    const { done } = run(6, test, cancel.signal);
    setTimeout(() => cancel.abort(), 8);
    await expect(done).rejects.toThrow();
    expect(test.calls.length).toBeLessThan(6);
  });
});
