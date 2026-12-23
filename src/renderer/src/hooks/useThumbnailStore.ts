import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { renderShelfThumbnail } from '../ffmpeg';
import { shelfThumbnailKey } from '../shelf';
import type { ShelfFile } from '../shelf';
import ShelfThumbnails from '../shelfThumbnails';
import type { ShelfThumbnail } from '../shelfThumbnails';

export interface ThumbnailStore {
  /** Undefined while it isn't made. */
  get: (key: string) => ShelfThumbnail | undefined,
  /** Calls back when this one picture arrives or goes. */
  subscribe: (key: string, listener: () => void) => () => void,
  request: (file: ShelfFile) => void,
  /** Makes these in the background, in this order. */
  prefetch: (files: readonly ShelfFile[]) => void,
  stopPrefetch: () => void,
}

const getJob = (file: ShelfFile) => ({ key: shelfThumbnailKey(file), path: file.path });

function createThumbnailStore() {
  let thumbnails: ShelfThumbnails | undefined;
  const listeners = new Map<string, Set<() => void>>();

  const store: ThumbnailStore = {
    get: (key) => thumbnails?.get(key),
    subscribe: (key, listener) => {
      const own = listeners.get(key) ?? new Set();
      listeners.set(key, own.add(listener));
      return () => {
        own.delete(listener);
        if (own.size === 0 && listeners.get(key) === own) listeners.delete(key);
      };
    },
    request: (file) => thumbnails?.request(getJob(file)),
    prefetch: (files) => thumbnails?.prefetch(files.map((file) => getJob(file))),
    stopPrefetch: () => thumbnails?.stopPrefetch(),
  };

  const start = () => {
    const started = new ShelfThumbnails({
      render: renderShelfThumbnail,
      revoke: (url) => URL.revokeObjectURL(url),
      onChange: (key) => listeners.get(key)?.forEach((listener) => listener()),
    });
    thumbnails = started;
    return () => {
      started.dispose();
      thumbnails = undefined;
      listeners.forEach((own) => own.forEach((listener) => listener()));
    };
  };

  return { store, start };
}

/**
 * One store of clip pictures for the start screen's Your clips and Recent and the clips panel, so a clip in two of
 * them is made once: in memory only (never on disk), made when its row first shows, the least used dropped beyond
 * the store's limit. It stays the same object: a picture that arrives draws only the rows that show it (useThumbnail),
 * not the editor.
 */
export default function useThumbnailStore(): ThumbnailStore {
  const [{ store, start }] = useState(createThumbnailStore);
  useEffect(() => start(), [start]);
  return store;
}

/** A clip's picture, and again when it arrives: undefined while it's made, null when there's none to make (or no file). */
export function useThumbnail(store: ThumbnailStore, file: ShelfFile | undefined) {
  const key = file != null ? shelfThumbnailKey(file) : undefined;
  const subscribe = useCallback((listener: () => void) => (key != null ? store.subscribe(key, listener) : () => undefined), [key, store]);
  return useSyncExternalStore(subscribe, () => (key != null ? store.get(key) : null));
}
