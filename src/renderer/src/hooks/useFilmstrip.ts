import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { streamFilmstripFrames } from '../ffmpeg';
import { getFilmstripFrameHeight } from '../filmstrip';
import type { FilmstripView } from '../filmstrip';
import FilmstripSession from '../filmstripSession';
import type { FilmstripSnapshot } from '../filmstripSession';
import type { CachedStrip } from '../timelineCache';
import { loadStripFromDisk, saveStrip, stripMemory } from '../timelineCacheIo';
import { createValueStore, useStoredValue } from '../valueStore';
import type { ValueStore } from '../valueStore';

export interface Filmstrip {
  /** What's made so far. In a store, as frames come many times a second: only what draws them renders then. */
  store: ValueStore<FilmstripSnapshot>,
  /** The default strip is complete (or couldn't be made). */
  done: boolean,
  /** The video's displayed width / height, before any frame says it. */
  aspect: number | undefined,
  /** The timeline tells what it shows: stretches in view are made first, and zoomed in, denser frames. */
  setView: (view: FilmstripView) => void,
  /** The frames dropped from the strip aren't drawn any more: their memory goes. */
  releaseDropped: () => void,
}

const empty: FilmstripSnapshot = { frames: [], covered: [], aspect: undefined, done: false };

/**
 * Frames for the timeline filmstrip of the open recording (FilmstripSession): they show up as they're made,
 * at most once per display frame (useFilmstripSnapshot). A complete strip goes to the timeline cache, so the recording shows it at once
 * the next time it opens; denser frames for zooming in are freed when it closes.
 */
export default function useFilmstrip({ filePath, duration, enabled, timeOffset, cacheKey, aspect, whenReady }: {
  filePath: string | undefined,
  duration: number | undefined,
  enabled: boolean,
  /** The recording's start time, subtracted from FFmpeg's timestamps (the player starts at 0). */
  timeOffset: number,
  /** The recording as it is now (getTimelineCacheKey), once its size and time are known. */
  cacheKey: string | undefined,
  /** The video's displayed width / height, from probing it: the tiles have their shape before any frame comes. */
  aspect: number | undefined,
  /**
   * Resolves when FFmpeg may start (after the recording's first frame shows): starting it is a blocking call to the main
   * process, which may be busy as a recording opens, and the first frame would wait with the page.
   */
  whenReady?: ((path: string) => Promise<void>) | undefined,
}): Filmstrip {
  const owner = enabled && filePath != null && duration != null && duration > 0 ? `${filePath}|${duration}|${timeOffset}|${cacheKey}` : undefined;
  // A new one for each recording: the last one's frames are never shown for the new one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo(() => createValueStore(empty), [owner]);
  const [doneStore, setDoneStore] = useState<ValueStore<FilmstripSnapshot>>();
  const sessionRef = useRef<FilmstripSession>();
  // What the timeline last said it shows, and for which recording: a view of the last one would plan the new one's
  // coarse pass for the wrong tiles.
  const viewRef = useRef<{ view: FilmstripView, owner: string | undefined }>();
  const ownerRef = useRef(owner);
  // Before the timeline's effects say what it shows for the new recording (layout effects run first).
  useLayoutEffect(() => {
    ownerRef.current = owner;
  }, [owner]);
  // Frames dropped from the strip, revoked once the timeline has re-rendered without them.
  const retiredRef = useRef<string[]>([]);
  const releaseDropped = useCallback(() => {
    const retired = retiredRef.current;
    retiredRef.current = [];
    retired.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    if (owner == null || filePath == null || duration == null) return undefined;

    const frameHeight = getFilmstripFrameHeight(window.devicePixelRatio || 1);
    const stripKey = cacheKey != null ? `${cacheKey}|${frameHeight}` : undefined;
    let frame = 0;
    let markedFirst = false;
    let markedDone = false;
    let disposed = false;
    let inUse = false;
    let session: FilmstripSession | undefined;

    const show = () => {
      if (session == null) return;
      retiredRef.current.push(...session.takeRetired());
      const next = session.snapshot();
      // For measuring how fast the strip shows up (read by tests; costs nothing).
      if (!markedFirst && next.frames.length > 0) {
        markedFirst = true;
        performance.mark('clippress:filmstrip-first');
      }
      if (!markedDone && next.done) {
        markedDone = true;
        performance.mark('clippress:filmstrip-done');
      }
      store.set(next);
      setDoneStore(next.done ? store : undefined);
    };

    const begin = (cached: CachedStrip | undefined) => {
      if (disposed) return;
      if (cached != null && stripKey != null) {
        stripMemory.acquire(stripKey);
        inUse = true;
      }
      session = new FilmstripSession({
        filePath,
        duration,
        timeOffset,
        frameHeight,
        aspect,
        cached,
        viewWaitMs: 80,
        run: streamFilmstripFrames,
        revoke: (url) => URL.revokeObjectURL(url),
        onChange: () => {
          if (frame !== 0) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            show();
          });
        },
        onComplete: stripKey != null ? (strip) => {
          // In use from now on (the cache owns its frames), so it isn't evicted while it's on screen.
          stripMemory.acquire(stripKey);
          inUse = true;
          saveStrip(stripKey, strip);
        } : undefined,
      });
      sessionRef.current = session;
      if (viewRef.current != null && viewRef.current.owner === owner) session.setView(viewRef.current.view);
      // From the cache: shown with this render rather than the next display frame.
      if (session.done) show();
      else if (whenReady == null) session.start();
      // Closed or switched meanwhile, the session is disposed and starts nothing.
      else whenReady(filePath).then(() => session?.start());
    };

    const inMemory = stripKey != null ? stripMemory.get(stripKey) : undefined;
    if (stripKey == null || inMemory != null) begin(inMemory);
    else loadStripFromDisk(stripKey).catch(() => undefined).then(begin);

    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      sessionRef.current = undefined;
      session?.dispose();
      if (inUse && stripKey != null) stripMemory.release(stripKey);
      releaseDropped();
    };
  }, [aspect, cacheKey, duration, filePath, owner, releaseDropped, store, timeOffset, whenReady]);

  const setView = useCallback((view: FilmstripView) => {
    viewRef.current = { view, owner: ownerRef.current };
    sessionRef.current?.setView(view);
  }, []);

  const done = owner != null && doneStore === store;
  return useMemo(() => ({ store, done, aspect, setView, releaseDropped }), [aspect, done, releaseDropped, setView, store]);
}

/** The strip as it is now, for what draws it (the timeline). */
export function useFilmstripSnapshot({ store, aspect, releaseDropped }: Filmstrip): FilmstripSnapshot {
  const snapshot = useStoredValue(store);
  useEffect(() => releaseDropped(), [releaseDropped, snapshot]);
  return useMemo(() => ({ ...snapshot, aspect: snapshot.aspect ?? aspect }), [aspect, snapshot]);
}
