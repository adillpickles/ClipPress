/** FFmpeg's "no time" is the smallest 64-bit number. */
const noTime = -(2 ** 62);

/** When each packet plays, in seconds (`undefined`: the format doesn't say); the first `count` of them. */
function readPacketTimes(framecrc: string, count?: number) {
  const lines = framecrc.split(/\r?\n/);
  const timeBase = lines.map((line) => /^#tb \d+: (\d+)\/(\d+)/.exec(line)).find((match) => match != null);
  if (timeBase == null) return [];
  return lines.filter((line) => /^\d+,/.test(line)).slice(0, count).map((packet) => {
    const [, decodedAt, shownAt] = packet.split(',').map((field) => Number(field.trim()));
    // Some formats (AVI) leave out when it shows.
    const time = [shownAt, decodedAt].find((value) => value != null && value > noTime);
    return time != null ? time * (Number(timeBase[1]) / Number(timeBase[2])) : undefined;
  });
}

/**
 * When FFmpeg's `framecrc` output says the first packet plays, in seconds: "#tb 0: 1/15360", then a line per packet with
 * its stream, decoding time, showing time, length, size and checksum.
 */
export default function getFirstPacketTime(framecrc: string) {
  return readPacketTimes(framecrc, 1)[0];
}

/** How many of the packets it lists play from 0 until `duration` (a copy's start before what it was seeked to is below 0). */
export function countPacketsWithin(framecrc: string, duration: number) {
  // A time can be off by the rounding of a clip's edges.
  const rounding = 0.0005;
  return readPacketTimes(framecrc).filter((time) => time != null && time > -rounding && time < duration - rounding).length;
}
