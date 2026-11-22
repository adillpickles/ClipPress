import { describe, expect, it } from 'vitest';

import { addDamagedStretch, createRecoveryBudget, getResumeTimes, getSeekTimeAvoidingDamage } from './damageRecovery';

describe('getResumeTimes', () => {
  it('tries the keyframes after the error, nearest first', () => {
    expect(getResumeTimes({ keyframes: [5, 3, 4, 6], errorTime: 3.79, duration: 120 })).toEqual([4, 5, 6]);
  });

  it('skips a keyframe right at the error time', () => {
    expect(getResumeTimes({ keyframes: [4, 5], errorTime: 4, duration: 120 })).toEqual([5]);
  });

  it('stops at the end of the recording and at the maximum', () => {
    expect(getResumeTimes({ keyframes: [1, 2, 3, 4, 5, 6, 7, 8], errorTime: 0.5, duration: 120, max: 3 })).toEqual([1, 2, 3]);
    expect(getResumeTimes({ keyframes: [118, 119, 121], errorTime: 117.5, duration: 120 })).toEqual([118, 119]);
  });

  it('falls back to whole seconds when no keyframes could be read', () => {
    expect(getResumeTimes({ keyframes: [], errorTime: 9.3, duration: 12 })).toEqual([10, 11]);
  });
});

describe('damaged stretches', () => {
  it('joins stretches that touch', () => {
    let stretches = addDamagedStretch([], { from: 3.3, to: 4 });
    stretches = addDamagedStretch(stretches, { from: 9.3, to: 10 });
    stretches = addDamagedStretch(stretches, { from: 3.1, to: 3.5 });
    expect(stretches).toEqual([{ from: 3.1, to: 4 }, { from: 9.3, to: 10 }]);
  });

  it('sends a seek inside a stretch to its end, and leaves others alone', () => {
    const stretches = [{ from: 3.3, to: 4 }];
    expect(getSeekTimeAvoidingDamage(stretches, 3.5)).toBe(4);
    expect(getSeekTimeAvoidingDamage(stretches, 4)).toBe(4);
    expect(getSeekTimeAvoidingDamage(stretches, 2)).toBe(2);
  });
});

describe('createRecoveryBudget', () => {
  it('allows only so many recoveries in a short while', () => {
    const budget = createRecoveryBudget({ max: 2, windowMs: 1000 });
    expect(budget.take(0)).toBe(true);
    expect(budget.take(100)).toBe(true);
    expect(budget.take(200)).toBe(false);
    expect(budget.take(1150)).toBe(true);
  });
});
