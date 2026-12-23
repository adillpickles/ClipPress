import { formatFfmpegNumber } from '../../../common/util';

// ffprobe's names for the containers whose stretches it starts at the keyframe before the time asked for.
const keyframeSeekingFormats = new Set(['mov', 'mp4', 'matroska', 'webm', 'flv']);

const startsAtKeyframe = (formatName: string | undefined) => formatName != null && formatName.split(',').some((name) => keyframeSeekingFormats.has(name));

/**
 * The parts of a recording to read for the last keyframe before each of these times, in order, overlapping ones as one.
 * Where a read starts at a keyframe, a second early is enough: it finds that keyframe by when it's decoded, which with
 * B-frames is before it shows. Elsewhere (MPEG-TS, MPEG-PS) it starts about at the time asked for, wherever the
 * keyframes are, so half a minute early.
 */
export function getStretchesBefore(times: readonly number[], formatName: string | undefined) {
  const early = startsAtKeyframe(formatName) ? 1 : 30;
  const stretches: { from: number, to: number }[] = [];
  for (const time of [...times].sort((a, b) => a - b)) {
    const from = Math.max(0, time - early);
    const to = time + 0.1;
    const last = stretches.at(-1);
    if (last != null && from <= last.to) last.to = to;
    else stretches.push({ from, to });
  }
  return stretches;
}

export const formatStretch = ({ from, to }: { from: number, to: number }) => `${formatFfmpegNumber(from)}%${formatFfmpegNumber(to)}`;

/**
 * The last keyframe before each of these times, from the packets read in their stretches. A time whose own stretch has
 * none is left out: the keyframe before it isn't known, and one from another time's stretch would be a wrong answer.
 */
export function findKeyframesBefore({ packets, times, formatName }: {
  packets: readonly { time: number, keyframe: boolean }[],
  times: readonly number[],
  formatName: string | undefined,
}) {
  const keyframeTimes = packets.filter((packet) => packet.keyframe).map((packet) => packet.time).sort((a, b) => a - b);
  const stretches = getStretchesBefore(times, formatName);
  return new Map(times.flatMap((time): [number, number][] => {
    const found = keyframeTimes.findLast((keyframeTime) => keyframeTime <= time);
    const stretch = stretches.findLast(({ from }) => from <= time);
    if (found == null || stretch == null) return [];
    return startsAtKeyframe(formatName) || found >= stretch.from ? [[time, found]] : [];
  }));
}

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
