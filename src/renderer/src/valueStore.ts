import { useSyncExternalStore } from 'react';

/** A value kept out of React state, for what changes often: only what shows it renders then, not the whole editor. */
export interface ValueStore<T> {
  get: () => T,
  subscribe: (listener: () => void) => () => void,
  set: (value: T) => void,
}

export function createValueStore<T>(initial: T): ValueStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set: (next) => {
      if (Object.is(next, value)) return;
      value = next;
      listeners.forEach((listener) => listener());
    },
  };
}

export const useStoredValue = <T>(store: ValueStore<T>) => useSyncExternalStore(store.subscribe, store.get);

/** Only while `enabled`; undefined, and never rendered for a change, the rest of the time. */
export const useStoredValueWhile = <T>(store: ValueStore<T>, enabled: boolean) => (
  useSyncExternalStore(store.subscribe, () => (enabled ? store.get() : undefined))
);
