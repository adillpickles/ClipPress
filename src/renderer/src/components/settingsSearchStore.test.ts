import { describe, expect, it, vi } from 'vitest';

import { createValueStore } from '../valueStore';
import { combineSearches } from './settingsSearch';

describe('combineSearches', () => {
  it('asks for both searches, and leaves out an empty one', () => {
    const outer = createValueStore('');
    const own = createValueStore('');
    const both = combineSearches(outer, own);
    expect(both.get()).toBe('');
    own.set('split');
    expect(both.get()).toBe('split');
    outer.set('clip');
    expect(both.get()).toBe('clip split');
    own.set('');
    expect(both.get()).toBe('clip');
  });

  it('tells of a change in either, until left', () => {
    const outer = createValueStore('');
    const own = createValueStore('');
    const listener = vi.fn();
    const leave = combineSearches(outer, own).subscribe(listener);
    outer.set('a');
    own.set('b');
    expect(listener).toHaveBeenCalledTimes(2);
    leave();
    outer.set('');
    own.set('');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
