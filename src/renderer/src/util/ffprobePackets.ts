import { formatFfmpegNumber } from '../../../common/util';

/**
 * ffprobe's -read_intervals for the last keyframe before each of these times: it starts each stretch at a keyframe.
 * A second early, as it finds that keyframe by when it's decoded, which with B-frames is before it shows.
 */
// eslint-disable-next-line import/prefer-default-export
export const getIntervalsBefore = (times: readonly number[]) => times.map((time) => `${formatFfmpegNumber(Math.max(0, time - 1))}%${formatFfmpegNumber(time + 0.1)}`);
