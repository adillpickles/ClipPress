/** FFmpeg's "no time" is the smallest 64-bit number. */
const noTime = -(2 ** 62);

/**
 * When FFmpeg's `framecrc` output says the first packet plays, in seconds: "#tb 0: 1/15360", then a line per packet with
 * its stream, decoding time, showing time, length, size and checksum.
 */
export default function getFirstPacketTime(framecrc: string) {
  const lines = framecrc.split(/\r?\n/);
  const timeBase = lines.map((line) => /^#tb \d+: (\d+)\/(\d+)/.exec(line)).find((match) => match != null);
  const packet = lines.find((line) => /^\d+,/.test(line));
  if (timeBase == null || packet == null) return undefined;
  const [, decodedAt, shownAt] = packet.split(',').map((field) => Number(field.trim()));
  // Some formats (AVI) leave out when it shows.
  const time = [shownAt, decodedAt].find((value) => value != null && value > noTime);
  return time != null ? time * (Number(timeBase[1]) / Number(timeBase[2])) : undefined;
}
