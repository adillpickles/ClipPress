export function parseFfmpegProgressLine({ line, customMatcher, duration: durationIn }: {
  line: string,
  customMatcher?: ((a: string) => void) | undefined,
  duration: number | undefined,
}) {
  let match = line.match(/frame=\s*\S+\s+fps=\s*\S+\s+q=\s*\S+\s+(?:size|Lsize)=\s*\S+\s+time=\s*(\S+)\s+/);
  if (!match) {
    // Audio only looks like this: "size=  233422kB time=01:45:50.68 bitrate= 301.1kbits/s speed= 353x    "
    match = line.match(/(?:size|Lsize)=\s*\S+\s+time=\s*(\S+)\s+/);
  }
  if (!match) {
    customMatcher?.(line);
    return undefined;
  }

  if (durationIn == null) return undefined;
  const duration = Math.max(0, durationIn);
  if (duration === 0) return undefined;

  const timeStr = match[1];
  if (timeStr == null) return undefined;
  if (timeStr.toUpperCase() === 'N/A') return undefined;
  // console.log(timeStr);
  const match2 = timeStr!.match(/^(-?)(\d+):(\d+):(\d+)\.(\d+)$/);
  if (!match2) throw new Error(`Invalid time from ffmpeg progress ${timeStr}`);

  const sign = match2[1];

  if (sign === '-') {
    // For some reason, ffmpeg sometimes gives a negative progress, e.g. "-00:00:06.46"
    // let's just ignore those lines
    return undefined;
  }

  const h = parseInt(match2[2]!, 10);
  const m = parseInt(match2[3]!, 10);
  const s = parseInt(match2[4]!, 10);
  const fraction = Number(`0.${match2[5]}`);
  const time = (((h * 60) + m) * 60 + s) + fraction;
  // console.log(time);

  const progressTime = Math.max(0, time);
  // console.log(progressTime);

  const progress = Math.min(progressTime / duration, 1); // sometimes progressTime will be greater than cutDuration
  return progress;
}

/** A ten-thousandth of the export: a hundredth of a percent, and far less than a pixel of the bar. */
const smallestVisibleStep = 0.0001;

/**
 * Tells which progress reports are worth sending to the page. FFmpeg makes ten a second, and each crosses to the page:
 * those that wouldn't move anything there are left out (in a long export most of them, or the same time again while
 * it isn't getting further). The rest go at once, so the bar moves exactly as often as it would.
 */
export function createProgressFilter() {
  let sent = 0;
  return (progress: number) => {
    if (progress === sent || (progress < 1 && Math.abs(progress - sent) < smallestVisibleStep)) return false;
    sent = progress;
    return true;
  };
}
