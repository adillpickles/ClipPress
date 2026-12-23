import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type createKeyframeStepperType from './keyframeStepper';

// ffmpeg.ts reaches Electron through `window.require` as it loads; the reads here are the tests' own.
let createKeyframeStepper: typeof createKeyframeStepperType;
beforeAll(async () => {
  const electronStub: object = new Proxy(() => electronStub, { get: (_target, key) => (key === 'then' ? undefined : electronStub) });
  vi.stubGlobal('window', { require: () => electronStub, process: {}, startupInfo: {} });
  ({ default: createKeyframeStepper } = await import('./keyframeStepper'));
});

const frame = 0.1;
const settle = async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }; // eslint-disable-line no-await-in-loop

/** A recording with a keyframe every `every` seconds, whose reads are answered when the test says so. */
function setup({ every = 2, duration = 1000, start = 0 } = {}) {
  let time = start;
  const reads: { from: number, to: number, answer: () => Promise<void>, fail: () => Promise<void> }[] = [];
  const seek = vi.fn((to: number) => { time = to; });
  const stepper = createKeyframeStepper({
    filePath: 'recording.mp4',
    streamIndex: 0,
    getTime: () => time,
    getCommandedTime: () => time,
    seek,
    readKeyframes: async ({ aroundTime, window }) => new Promise((resolve, reject) => {
      const from = Math.max(0, aroundTime - (window / 2));
      const to = aroundTime + (window / 2);
      const keyframes = Array.from({ length: Math.ceil(duration / every) }, (_v, i) => i * every)
        .filter((keyframe) => keyframe >= from && keyframe <= to)
        .map((keyframe) => ({ time: keyframe, keyframe: true, createdAt: new Date(0) }));
      reads.push({
        from,
        to,
        answer: async () => { resolve(keyframes); await settle(); },
        fail: async () => { reject(new Error('no')); await settle(); },
      });
    }),
  });
  return { stepper, reads, seek, seeks: () => seek.mock.calls.map(([to]) => to), userSeek: (to: number) => { time = to; } };
}

describe('createKeyframeStepper', () => {
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('reads nothing until a step is asked for, then goes to the next keyframe', async () => {
    const { stepper, reads, seeks } = setup({ start: 20.5 });
    expect(reads).toHaveLength(0);
    stepper.step(1, frame);
    expect(seeks()).toEqual([]);
    await reads[0]!.answer();
    expect(seeks()).toEqual([22]);
  });

  it('goes several keyframes on for several quick steps, from one read', async () => {
    const { stepper, reads, seeks } = setup({ every: 1, start: 20.5 });
    stepper.step(1, frame);
    stepper.step(1, frame);
    stepper.step(1, frame);
    await reads[0]!.answer();
    expect(seeks()).toEqual([21, 22, 23]);
    expect(reads).toHaveLength(1);
  });

  it('takes steps inside what was read at once, both ways', async () => {
    const { stepper, reads, seeks } = setup({ every: 1, start: 20.5 });
    stepper.step(1, frame);
    await reads[0]!.answer();
    stepper.step(1, frame);
    expect(seeks()).toEqual([21, 22]);
    stepper.step(-1, frame);
    stepper.step(-1, frame);
    expect(seeks()).toEqual([21, 22, 21, 20]);
    expect(reads).toHaveLength(1);
  });

  it('reads further where the known part ends, and skips no keyframe there', async () => {
    const { stepper, reads, seeks } = setup({ every: 1, start: 100.5 });
    for (let i = 0; i < 12; i += 1) stepper.step(1, frame);
    await reads[0]!.answer();
    expect(reads).toHaveLength(2);
    expect(reads[1]!.to - reads[1]!.from).toBeCloseTo(60);
    await reads[1]!.answer();
    expect(seeks()).toEqual([101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112]);
    expect(reads).toHaveLength(2);
  });

  it('looks further when no keyframe is near, and remembers when there is none at all', async () => {
    const { stepper, reads, seeks } = setup({ every: 20, duration: 40, start: 21 });
    stepper.step(1, frame);
    await reads[0]!.answer();
    await reads[1]!.answer();
    expect(seeks()).toEqual([]);
    stepper.step(1, frame);
    await settle();
    expect(reads).toHaveLength(2);
    stepper.step(-1, frame);
    expect(seeks()).toEqual([20]);
  });

  it('does nothing before the start', () => {
    const { stepper, reads, seek } = setup();
    stepper.step(-1, frame);
    expect(reads).toHaveLength(0);
    expect(seek).not.toHaveBeenCalled();
  });

  it('drops the steps from before a newer seek, and steps on from there', async () => {
    const { stepper, reads, seeks, userSeek } = setup({ start: 20.5 });
    stepper.step(1, frame);
    stepper.step(1, frame);
    userSeek(300.5);
    stepper.step(1, frame);
    await reads[0]!.answer();
    expect(seeks()).toEqual([]);
    await reads[1]!.answer();
    expect(seeks()).toEqual([302]);
  });

  it('drops an answer for a recording that was closed', async () => {
    const { stepper, reads, seek } = setup({ start: 20.5 });
    stepper.step(1, frame);
    stepper.dispose();
    await reads[0]!.answer();
    expect(seek).not.toHaveBeenCalled();
  });

  it('still steps after a read failed', async () => {
    const { stepper, reads, seeks } = setup({ start: 20.5 });
    stepper.step(1, frame);
    await reads[0]!.fail();
    expect(seeks()).toEqual([]);
    stepper.step(1, frame);
    await reads[1]!.answer();
    expect(seeks()).toEqual([22]);
  });
});
