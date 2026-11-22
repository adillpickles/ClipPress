import { useSyncExternalStore } from 'react';

// The playhead's time, kept out of React state: playing reports a new time about 4 times a second and scrubbing on
// every mouse move, and only what shows the time should render then, not the whole editor.

export interface PlayheadTime {
  /** Where the user put the playhead. */
  commandedTime: number,
  /** Where the playhead is now: the player's position while playing, otherwise the commanded time. */
  relevantTime: number,
}

interface TimeState {
  commandedTime: number,
  playerTime: number | undefined,
  playing: boolean,
}

export interface TimeStore {
  subscribe: (listener: () => void) => () => void,
  getCommandedTime: () => number,
  getPlayerTime: () => number | undefined,
  getRelevantTime: () => number,
  getTime: () => PlayheadTime,
  /** One notification however many values change. */
  update: (change: Partial<TimeState>) => void,
}

export function createTimeStore(): TimeStore {
  let state: TimeState = { commandedTime: 0, playerTime: undefined, playing: false };
  const listeners = new Set<() => void>();

  const getRelevantTime = () => (state.playing ? state.playerTime : state.commandedTime) || 0;

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getCommandedTime: () => state.commandedTime,
    getPlayerTime: () => state.playerTime,
    getRelevantTime,
    getTime: () => ({ commandedTime: state.commandedTime, relevantTime: getRelevantTime() }),
    update: (change) => {
      const next = { ...state, ...change };
      if (next.commandedTime === state.commandedTime && next.playerTime === state.playerTime && next.playing === state.playing) return;
      state = next;
      listeners.forEach((listener) => listener());
    },
  };
}

export const useCommandedTime = (store: TimeStore) => useSyncExternalStore(store.subscribe, store.getCommandedTime);

export const useRelevantTime = (store: TimeStore) => useSyncExternalStore(store.subscribe, store.getRelevantTime);

/**
 * Something worked out from the playhead's time (the clip under it, whether a text shows) that only renders when its
 * result changes. The result has to be a primitive or an object that stays the same while nothing changed.
 */
export const useTimeSelector = <T>(store: TimeStore, selector: (time: PlayheadTime) => T) => (
  useSyncExternalStore(store.subscribe, () => selector(store.getTime()))
);
