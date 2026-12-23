import { useEffect, useMemo, useState } from 'react';

import { renderAudioPeaks } from '../ffmpeg';
import type { AudioPeaks } from '../audioPeaks';
import { loadPeaksFromDisk, peaksMemory, savePeaks } from '../timelineCacheIo';
import { isAbortedError } from '../util';
import { createValueStore, useStoredValue } from '../valueStore';
import type { ValueStore } from '../valueStore';

export type AudioPeaksStore = ValueStore<AudioPeaks | undefined>;

/**
 * The waveform for the audio track of the open recording; made when it opens (shown as it fills in), and kept in the
 * timeline cache once complete, so the recording shows it at once the next time. `done` once it's complete or
 * couldn't be made. In a store, as it's shown filling in many times a second: only what draws it renders then.
 */
export function useAudioPeaksStore({ filePath, streamIndex, duration, enabled, cacheKey, whenReady }: {
  filePath: string | undefined,
  streamIndex: number | undefined,
  duration: number | undefined,
  enabled: boolean,
  /** The recording as it is now (getTimelineCacheKey), once its size and time are known. */
  cacheKey: string | undefined,
  /** Resolves when FFmpeg may start reading the recording (after its first frame shows). */
  whenReady?: ((path: string) => Promise<void>) | undefined,
}): { store: AudioPeaksStore, done: boolean } {
  const owner = enabled && filePath != null && duration != null && duration > 0 ? `${filePath}|${streamIndex}|${duration}|${cacheKey}` : undefined;
  // A new one for each recording: the last one's waveform is never shown for the new one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const store = useMemo<AudioPeaksStore>(() => createValueStore<AudioPeaks | undefined>(undefined), [owner]);
  const [doneStore, setDoneStore] = useState<AudioPeaksStore>();

  useEffect(() => {
    if (owner == null || filePath == null || duration == null) return undefined;
    const abortController = new AbortController();
    const peaksKey = cacheKey != null ? `${cacheKey}|${streamIndex ?? 'a'}` : undefined;
    const finish = (peaks: AudioPeaks | undefined) => {
      // For measuring how fast a recording opens (read by tests; costs nothing).
      if (peaks != null) performance.mark('clippress:waveform-done');
      store.set(peaks);
      setDoneStore(store);
    };
    const inMemory = peaksKey != null ? peaksMemory.get(peaksKey) : undefined;
    if (inMemory != null) {
      finish(inMemory);
      return () => abortController.abort();
    }
    (async () => {
      const fromDisk = peaksKey != null ? await loadPeaksFromDisk(peaksKey).catch(() => undefined) : undefined;
      if (abortController.signal.aborted) return;
      if (fromDisk != null) {
        finish(fromDisk);
        return;
      }
      await whenReady?.(filePath);
      if (abortController.signal.aborted) return;
      let last: AudioPeaks | undefined;
      const onPeaks = (peaks: AudioPeaks) => {
        last = peaks;
        store.set(peaks);
      };
      // The app's Abort button (of an export, say) stops every FFmpeg, this one too: then it's made again rather
      // than left half drawn (a few times at most).
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await renderAudioPeaks({ filePath, streamIndex, duration, signal: abortController.signal, onPeaks });
          if (abortController.signal.aborted) return;
          if (peaksKey != null && last != null) savePeaks(peaksKey, last);
          finish(last);
          return;
        } catch (err) {
          if (abortController.signal.aborted) return;
          if (!isAbortedError(err)) {
            console.warn('Audio waveform failed', err);
            break;
          }
        }
      }
      store.set(last);
      setDoneStore(store);
    })();
    return () => abortController.abort();
  }, [cacheKey, duration, filePath, owner, store, streamIndex, whenReady]);

  return { store, done: owner != null && doneStore === store };
}

/** The same, for what draws the waveform itself. */
export default function useAudioPeaks(options: Parameters<typeof useAudioPeaksStore>[0]) {
  const { store, done } = useAudioPeaksStore(options);
  return { peaks: useStoredValue(store), done };
}
