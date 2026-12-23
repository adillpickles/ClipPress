import { useCallback, useEffect, useMemo, useState } from 'react';

import { readKeyframesBefore } from '../ffmpeg';
import type { FFprobeStream } from '../../../common/ffprobe';
import type { FindNearestKeyframeTime } from './useKeyframes';

const noKeyframes: ReadonlyMap<number, number> = new Map();

/**
 * The simple editor's keyframes: only the one before each clip's start, for the line in the export options about a clip
 * that may start earlier. Read once the options are open (`enabled`), all the clips in one ffprobe run, and none until
 * every one is there, so the line never goes by a keyframe far away. Kept while the clips' starts stay the same.
 * A start whose keyframe can't be told counts as on one: no line, rather than a wrong one.
 */
export default function useClipStartKeyframes({ enabled, filePath, formatName, videoStream, clips }: {
  enabled: boolean,
  filePath: string | undefined,
  /** The recording's container, as ffprobe names it. */
  formatName: string | undefined,
  videoStream: FFprobeStream | undefined,
  clips: readonly { start: number }[],
}) {
  // A clip from the very start has nothing before it.
  const startsKey = useMemo(() => [...new Set(clips.map(({ start }) => start))].filter((start) => start > 0).sort((a, b) => a - b).join(','), [clips]);
  const [read, setRead] = useState<{ filePath: string, videoStream: FFprobeStream, startsKey: string, keyframes: ReadonlyMap<number, number> }>();
  const isRead = read != null && read.filePath === filePath && read.videoStream === videoStream && read.startsKey === startsKey;

  useEffect(() => {
    if (!enabled || isRead || filePath == null || videoStream == null || startsKey === '') return undefined;
    let cancelled = false;
    readKeyframesBefore({ filePath, formatName, streamIndex: videoStream.index, times: startsKey.split(',').map(Number) }).then((keyframes) => {
      if (!cancelled) setRead({ filePath, videoStream, startsKey, keyframes });
    }, (err: unknown) => console.error('Failed to read keyframes', err));
    return () => { cancelled = true; };
  }, [enabled, filePath, formatName, isRead, startsKey, videoStream]);

  const keyframes = isRead ? read.keyframes : noKeyframes;
  const clipStartKeyframes = useMemo(() => [...keyframes.values()].map((time) => ({ time })), [keyframes]);
  const findClipStartKeyframe = useCallback<FindNearestKeyframeTime>(({ time }) => keyframes.get(time) ?? time, [keyframes]);
  return { clipStartKeyframes, findClipStartKeyframe };
}
