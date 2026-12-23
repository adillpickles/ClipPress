import { describe, expect, it } from 'vitest';

import makeClipsAFewAtATime, { makeClipsTogether, SideBySideEncodeFailedError } from './clipsSideBySide';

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
  const done = makeClipsAFewAtATime({ count, atOnce: 3, signal, makeClip: test.makeClip, isProof: (made) => made.onGpu, results });
  return { results, done };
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
  });

  it('starts nothing more after a real failure, throws it once the others have ended, and keeps what was made', async () => {
    const boom = new Error('cannot be made that small');
    const test = setup({ fail: (index) => (index === 2 ? boom : undefined) });
    const { results, done } = run(6, test);
    await expect(done).rejects.toBe(boom);
    expect(results[0]?.index).toBe(0);
    // Nothing was started after the failure, and nothing is left running.
    expect(test.calls.some((call) => call.index === 5)).toBe(false);
    expect(results[2]).toBeUndefined();
  });

  it('stops the clips being made beside one that really failed', async () => {
    const boom = new Error('cannot be made that small');
    const stopped: number[] = [];
    const makeClip = async (index: number, _sideBySide: boolean, signal: AbortSignal): Promise<Made> => {
      if (index === 1) {
        await new Promise((resolve) => { setTimeout(resolve, 5); });
        throw boom;
      }
      // An encode that only ends when it's stopped.
      if (index > 1) {
        await new Promise((_resolve, reject) => {
          const onAbort = () => { stopped.push(index); reject(signal.reason); };
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort);
        });
      }
      return { index, onGpu: true };
    };
    const { signal } = new AbortController();
    await expect(makeClipsAFewAtATime({ count: 4, atOnce: 3, signal, makeClip, isProof: () => true, results: [] })).rejects.toBe(boom);
    expect(stopped.sort()).toEqual([2, 3]);
    // The export's own Cancel wasn't pressed.
    expect(signal.aborted).toBe(false);
  });

  it('a failure on its own retry is thrown', async () => {
    const boom = new Error('still failing');
    const test = setup({ fail: (index, sideBySide) => (index === 3 ? (sideBySide ? new SideBySideEncodeFailedError(boom) : boom) : undefined) });
    await expect(run(4, test).done).rejects.toBe(boom);
  });

  it('goes side by side at once when the session has shown the same works', async () => {
    const getProofKey = async () => 'same card, same settings';
    const runWith = async (test: ReturnType<typeof setup>, count: number, key = getProofKey) => {
      const results: (Made | undefined)[] = [];
      await makeClipsAFewAtATime({ count, atOnce: 3, signal: new AbortController().signal, makeClip: test.makeClip, isProof: (made) => made.onGpu, getProofKey: key, results });
      expect(results.map((made) => made?.index)).toEqual(Array.from({ length: count }, (_, i) => i));
    };
    const modes = (test: ReturnType<typeof setup>) => test.calls.map((call) => call.sideBySide);

    // The first export has to see a clip made on the GPU.
    const cpu = setup({ onGpu: () => false });
    await runWith(cpu, 2);
    const two = setup();
    await runWith(two, 2);
    expect(modes(two)).toEqual([false, false]);
    const twoAgain = setup();
    await runWith(twoAgain, 2);
    expect(modes(twoAgain)).toEqual([true, true]);
    // One clip: nothing to put beside it.
    const one = setup();
    await runWith(one, 1);
    expect(modes(one)).toEqual([false]);
    // Other settings, another encoder: shown anew.
    const other = setup();
    await runWith(other, 2, async () => 'same card, other settings');
    expect(modes(other)).toEqual([false, false]);

    // A clip fails beside another: made on its own, and from then on every export like it starts with one clip again.
    const failing = setup({ fail: (index, sideBySide) => (index === 1 && sideBySide ? new SideBySideEncodeFailedError(new Error('no free encoder')) : undefined) });
    await runWith(failing, 2);
    expect(modes(failing)).toEqual([true, true, false]);
    for (let i = 0; i < 2; i += 1) {
      const next = setup();
      // eslint-disable-next-line no-await-in-loop
      await runWith(next, 3);
      expect(modes(next)).toEqual([false, true, true]);
    }
  });

  it('exports as before when what the session knows cannot be asked', async () => {
    const test = setup();
    await makeClipsAFewAtATime({ count: 3, atOnce: 3, signal: new AbortController().signal, makeClip: test.makeClip, isProof: () => true, getProofKey: async () => { throw new Error('no FFmpeg'); }, results: [] });
    expect(test.calls.map((call) => call.sideBySide)).toEqual([false, true, true]);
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

describe('makeClipsTogether', () => {
  const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); });
  });

  it('makes them a few at a time and returns them in order', async () => {
    let running = 0;
    let most = 0;
    const results = await makeClipsTogether({ count: 7,
      atOnce: 3,
      makeClip: async (index, signal) => {
        running += 1;
        most = Math.max(most, running);
        await wait(index % 2 === 0 ? 8 : 2, signal);
        running -= 1;
        return index * 10;
      } });
    expect(results).toEqual([0, 10, 20, 30, 40, 50, 60]);
    expect(most).toBe(3);
  });

  it('stops the others and throws the first failure once they have ended', async () => {
    const boom = new Error('disk full');
    const started: number[] = [];
    const ended: number[] = [];
    const done = makeClipsTogether({ count: 6,
      atOnce: 3,
      makeClip: async (index, signal) => {
        started.push(index);
        try {
          await wait(index === 1 ? 3 : 10_000, signal);
          throw boom;
        } finally {
          ended.push(index);
        }
      } });
    await expect(done).rejects.toBe(boom);
    expect(started).toEqual([0, 1, 2]);
    expect(ended.sort()).toEqual([0, 1, 2]);
  });

  it('stops on Cancel', async () => {
    const cancel = new AbortController();
    const done = makeClipsTogether({ count: 4, atOnce: 2, signal: cancel.signal, makeClip: async (_index, signal) => wait(10_000, signal) });
    setTimeout(() => cancel.abort(), 3);
    await expect(done).rejects.toThrow();
  });
});
