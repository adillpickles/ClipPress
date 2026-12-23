/**
 * An exported file's picture and length in one FFmpeg run. The picture is the first keyframe from 1 s in, or for a clip
 * without one (shorter than the distance between its keyframes) the first: both come out, and the last one counts.
 */
export const getExportedPictureArgs = ({ filePath, height }: { filePath: string, height: number }) => [
  '-hide_banner',
  '-threads', '1',
  '-skip_frame', 'nokey',
  '-i', filePath,
  '-map', '0:v:0',
  '-an', '-sn', '-dn',
  '-vf', `select='eq(n,0)+gte(t,1)',scale=-2:${height}`,
  '-fps_mode', 'passthrough',
  '-frames:v', '2',
  '-q:v', '6',
  '-f', 'image2pipe',
  '-c:v', 'mjpeg',
  '-',
];

/** The last of the JPEGs written one after the other. */
export function getLastJpeg(data: Uint8Array) {
  // One ends with FF D9 and the next starts with FF D8 FF, which never come together inside a JPEG.
  for (let i = data.length - 5; i > 0; i -= 1) {
    if (data[i] === 0xFF && data[i + 1] === 0xD9 && data[i + 2] === 0xFF && data[i + 3] === 0xD8 && data[i + 4] === 0xFF) return data.subarray(i + 2);
  }
  return data;
}

/**
 * The file's length as FFmpeg says it on opening it ("Duration: 00:01:05.62"), or undefined where only ffprobe can tell.
 * It's rounded to hundredths, and lengths show truncated to tenths: 5.598 s reads "5.60" there and has to show as 5.5 s.
 */
export function parseExportedDuration(log: string) {
  const match = log.match(/^\s*Duration: (\d+):(\d\d):(\d\d)\.(\d\d),/m);
  if (match == null) return undefined;
  const [hours, minutes, seconds, hundredths] = match.slice(1).map(Number) as [number, number, number, number];
  // Under a tenth of a second hundredths show.
  if (hundredths % 10 === 0 || (hours === 0 && minutes === 0 && seconds === 0 && hundredths <= 10)) return undefined;
  return hours * 3600 + minutes * 60 + seconds + hundredths / 100;
}

/** A file with sound only, by the tracks FFmpeg lists on opening it: there's no picture to look for in any other way. */
export const hasNoPicture = (log: string) => /^\s*Stream #0:\d.*: Audio:/m.test(log) && !/^\s*Stream #0:\d.*: Video:/m.test(log);
