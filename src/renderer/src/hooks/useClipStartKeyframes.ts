import { useCallback, useEffect, useMemo, useState } from 'react';

import type { Frame } from '../ffmpeg';
import { findNearestKeyFrameTime as ffmpegFindNearestKeyFrameTime, readKeyframesBefore } from '../ffmpeg';
import type { FFprobeStream } from '../../../common/ffprobe';
import type { FindNearestKeyframeTime } from './useKeyframes';

const noKeyframes: Frame[] = [];

/**
 * The simple editor's keyframes: only the one before each clip's start, for the line in the export options about a clip
 * that may start earlier. Read once the options are open (`enabled`), all the clips in one ffprobe run, and none until
 * every one is there, so the line never goes by a keyframe far away. Kept while the clips' starts stay the same.
 */
export default function useClipStartKeyframes({ enabled, filePath, videoStream, clips }: {
  enabled: boolean,
  filePath: string | undefined,
  videoStream: FFprobeStream | undefined,
  clips: readonly { start: number }[],
}) {
  // A clip from the very start has nothing before it.
  const startsKey = useMemo(() => [...new Set(clips.map(({ start }) => start))].filter((start) => start > 0).sort((a, b) => a - b).join(','), [clips]);
  const [read, setRead] = useState<{ filePath: string, videoStream: FFprobeStream, startsKey: string, keyframes: Frame[] }>();
  const isRead = read != null && read.filePath === filePath && read.videoStream === videoStream && read.startsKey === startsKey;

  useEffect(() => {
    if (!enabled || isRead || filePath == null || videoStream == null || startsKey === '') return undefined;
    let cancelled = false;
    readKeyframesBefore({ filePath, streamIndex: videoStream.index, times: startsKey.split(',').map(Number) }).then((keyframes) => {
      if (!cancelled) setRead({ filePath, videoStream, startsKey, keyframes });
    }, (err: unknown) => console.error('Failed to read keyframes', err));
    return () => { cancelled = true; };
  }, [enabled, filePath, isRead, startsKey, videoStream]);

  const clipStartKeyframes = isRead ? read.keyframes : noKeyframes;
  const findClipStartKeyframe = useCallback<FindNearestKeyframeTime>(({ time, direction }) => ffmpegFindNearestKeyFrameTime({ frames: clipStartKeyframes, time, direction }), [clipStartKeyframes]);
  return { clipStartKeyframes, findClipStartKeyframe };
}
