import { formatFfmpegNumber } from '../../../common/util';

/**
 * ffprobe's -read_intervals for the last keyframe before each of these times: it starts each stretch at a keyframe.
 * A second early, as it finds that keyframe by when it's decoded, which with B-frames is before it shows.
 */
export const getIntervalsBefore = (times: readonly number[]) => times.map((time) => `${formatFfmpegNumber(Math.max(0, time - 1))}%${formatFfmpegNumber(time + 0.1)}`);

/**
 * ffprobe's packets as `-show_entries packet=pts_time,flags -of csv=p=0` lists them, one "time,flags" line each: a sixth
 * of the text the same list is as JSON. Packets without a time are left out.
 */
export function parsePacketLines(text: string) {
  return text.split('\n').flatMap((line) => {
    const [ptsTime = '', flags = ''] = line.split(',');
    const time = parseFloat(ptsTime);
    return Number.isNaN(time) ? [] : [{ time, keyframe: flags[0] === 'K' }];
  });
}
