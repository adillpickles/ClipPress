import { describe, expect, test, vi } from 'vitest';

import lazyRemote from './lazyRemote';

describe('lazyRemote', () => {
  test('asks for the object only once, when one of its functions is first called', () => {
    const get = vi.fn(() => ({ add: (a: number, b: number) => a + b, name: () => 'x' }));
    // As the modules do it: taken apart while loading.
    const { add, name } = lazyRemote(get);
    expect(get).not.toHaveBeenCalled();
    expect(add(1, 2)).toBe(3);
    expect(name()).toBe('x');
    expect(get).toHaveBeenCalledTimes(1);
  });

  test('asks again after a failure', () => {
    const get = vi.fn(() => ({ ok: () => true })).mockImplementationOnce(() => { throw new Error('gone'); });
    const { ok } = lazyRemote(get);
    expect(() => ok()).toThrow('gone');
    expect(ok()).toBe(true);
  });
});
