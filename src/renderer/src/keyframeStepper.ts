import sortBy from 'lodash/sortBy';
import uniqBy from 'lodash/uniqBy';

import type { Frame } from './ffmpeg';
import { findKeyframeNearTime, findNearestKeyFrameTime, readKeyframesAroundTime } from './ffmpeg';

/** A part of the recording whose keyframes are all known. */
interface Stretch { from: number, to: number, keyframes: Frame[] }

/** A stretch read from a time on can start a little after it (MPEG-TS): no answers from its very start. */
const stretchStartMargin = 1;

/**
 * Steps from keyframe to keyframe without the list advanced mode keeps up to date: the keyframes are read when a step is
 * asked for, and what was read is kept, so steps inside it are taken at once. Steps asked for while one is being read
 * wait their turn: three quick ones go three keyframes on. A seek made meanwhile (or `dispose`, for another recording)
 * calls off the steps from before it.
 */
export default function createKeyframeStepper({ filePath, streamIndex, getTime, getCommandedTime, seek, readKeyframes = readKeyframesAroundTime }: {
  filePath: string,
  streamIndex: number,
  /** Where the playhead is, playing or not. */
  getTime: () => number,
  /** Where the user last put it: another time than before means a newer seek. */
  getCommandedTime: () => number,
  seek: (time: number) => void,
  readKeyframes?: typeof readKeyframesAroundTime | undefined,
}) {
  interface Steps { waiting: { direction: number, frame: number }[], commandedTime: number }
  let stretches: Stretch[] = [];
  let current: Steps | undefined;

  const findStretch = (from: number, to: number) => stretches.find((stretch) => stretch.from <= from && stretch.to >= to);

  const readAndKeep: typeof readKeyframesAroundTime = async (options) => {
    const from = Math.max(0, options.aroundTime - (options.window / 2));
    const to = options.aroundTime + (options.window / 2);
    const known = findStretch(from, to);
    if (known != null) return known.keyframes;
    const keyframes = await readKeyframes(options);
    // Joined with the stretches it touches, so going on past the end of one is still inside what's known.
    const touching = stretches.filter((stretch) => stretch.from + stretchStartMargin <= to && stretch.to >= from + stretchStartMargin);
    const joined = {
      from: Math.min(from, ...touching.map((stretch) => stretch.from)),
      to: Math.max(to, ...touching.map((stretch) => stretch.to)),
      keyframes: sortBy(uniqBy([keyframes, ...touching.map((stretch) => stretch.keyframes)].flat(), 'time'), 'time'),
    };
    stretches = [...stretches.filter((stretch) => !touching.includes(stretch)), joined];
    return joined.keyframes;
  };

  /** The keyframe to go to, from what's known already; `undefined` when that can't tell. */
  const findKnown = (time: number, direction: number) => {
    const stretch = findStretch(Math.max(0, time - stretchStartMargin), time);
    if (stretch == null) return { isNearKnown: false };
    const found = findNearestKeyFrameTime({ frames: stretch.keyframes, time, direction });
    return { isNearKnown: true, found: found != null && found <= stretch.to ? found : undefined };
  };

  const isOvertaken = (steps: Steps) => current !== steps || getCommandedTime() !== steps.commandedTime;

  const takeSteps = async (steps: Steps) => {
    // Kept here between steps: while playing, the video can still be on its way to the last one.
    let position = getTime();
    for (let next = steps.waiting.shift(); next != null; next = steps.waiting.shift()) {
      // From one frame on, so a step doesn't find the keyframe it's already at.
      const time = position + (next.direction * next.frame);
      // Nothing is before the start.
      if (time >= 0) {
        const { isNearKnown, found: known } = findKnown(time, next.direction);
        const found = known ?? await findKeyframeNearTime({
          filePath,
          streamIndex,
          time,
          mode: next.direction > 0 ? 'after' : 'before',
          // Going on from what was read: further at once, for the steps likely to follow.
          windows: isNearKnown ? [60] : [10, 60],
          readKeyframes: readAndKeep,
        });
        if (isOvertaken(steps)) return;
        if (found != null) {
          seek(found);
          position = found;
          // eslint-disable-next-line no-param-reassign
          steps.commandedTime = getCommandedTime();
        }
      }
    }
    current = undefined;
  };

  return {
    /** `frame`: how long a frame is, in seconds. */
    step: (direction: number, frame: number) => {
      if (current != null && !isOvertaken(current)) {
        current.waiting.push({ direction, frame });
        return;
      }
      const steps: Steps = { waiting: [{ direction, frame }], commandedTime: getCommandedTime() };
      current = steps;
      takeSteps(steps).catch((err: unknown) => {
        console.error('Failed to read keyframes', err);
        if (current === steps) current = undefined;
      });
    },
    dispose: () => { current = undefined; },
  };
}
