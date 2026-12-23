import { describe, expect, it, vi } from 'vitest';

import { createValueStore } from './valueStore';

describe('createValueStore', () => {
  it('tells its listeners about a new value, once each, and not about the same one', () => {
    const store = createValueStore<number | undefined>(undefined);
    const listener = vi.fn(() => store.get());
    store.subscribe(listener);
    store.set(1);
    store.set(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveReturnedWith(1);
  });

  it('stops telling a listener that left', () => {
    const store = createValueStore(0);
    const listener = vi.fn();
    const leave = store.subscribe(listener);
    leave();
    store.set(1);
    expect(listener).not.toHaveBeenCalled();
    expect(store.get()).toBe(1);
  });
});
