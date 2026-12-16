import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeRecordingSession, recordOnRelease, swallowWheelUntilStill, wheelRestMs } from './shortcutRecording';

const fire = (target: EventTarget, type: string) => {
  const e = new Event(type, { cancelable: true });
  target.dispatchEvent(e);
  return e;
};

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('makeRecordingSession', () => {
  it('records once when a second wheel event comes before anything re-renders', () => {
    const target = new EventTarget();
    const session = makeRecordingSession(target);
    let recorded = 0;
    session.listen('wheel', () => {
      if (session.end()) recorded += 1;
    });
    fire(target, 'wheel');
    fire(target, 'wheel');
    expect(recorded).toBe(1);
  });

  it('takes every listener away the moment it ends', () => {
    const target = new EventTarget();
    const session = makeRecordingSession(target);
    const keyDown = vi.fn();
    session.listen('keydown', keyDown);
    session.listen('wheel', () => session.end());
    fire(target, 'wheel');
    fire(target, 'keydown');
    expect(keyDown).not.toHaveBeenCalled();
    expect(session.ended).toBe(true);
    expect(session.end()).toBe(false);
  });
});

describe('swallowWheelUntilStill', () => {
  it('swallows the rest of a scroll until the wheel rests', () => {
    const target = new EventTarget();
    swallowWheelUntilStill(target);
    vi.advanceTimersByTime(wheelRestMs - 50);
    expect(fire(target, 'wheel').defaultPrevented).toBe(true);
    vi.advanceTimersByTime(wheelRestMs - 50);
    expect(fire(target, 'wheel').defaultPrevented).toBe(true);
    vi.advanceTimersByTime(wheelRestMs);
    expect(fire(target, 'wheel').defaultPrevented).toBe(false);
  });
});

describe('recordOnRelease', () => {
  it('records when the button comes up and swallows only the click that follows', () => {
    const target = new EventTarget();
    const onRelease = vi.fn();
    recordOnRelease(target, onRelease);
    fire(target, 'pointerup');
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(fire(target, 'click').defaultPrevented).toBe(true);
    vi.runAllTimers();
    expect(fire(target, 'click').defaultPrevented).toBe(false);
  });

  it('stops swallowing once the release has passed, also when no click came', () => {
    const target = new EventTarget();
    recordOnRelease(target, vi.fn());
    fire(target, 'pointerup');
    vi.runAllTimers();
    expect(fire(target, 'click').defaultPrevented).toBe(false);
  });

  it.each(['blur', 'pointercancel'])('lets the next click through when the press is lost (%s)', (type) => {
    const target = new EventTarget();
    const onRelease = vi.fn();
    recordOnRelease(target, onRelease);
    fire(target, type);
    expect(fire(target, 'click').defaultPrevented).toBe(false);
    fire(target, 'pointerup');
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('lets the next click through when the field goes mid-press', () => {
    const target = new EventTarget();
    const onRelease = vi.fn();
    recordOnRelease(target, onRelease).abort();
    fire(target, 'pointerup');
    expect(fire(target, 'click').defaultPrevented).toBe(false);
    expect(onRelease).not.toHaveBeenCalled();
  });
});
