/** A stretch FFmpeg found, in seconds from where it started reading. */
export interface DetectedInterval { start: number, end: number }

// The filter's name in brackets first: "[blackdetect @ 0x55d0c8]" in older versions of FFmpeg, "[Parsed_blackdetect_0 @
// 0000022b51a9b240]" in newer ones.
const blackRegex = /^\[[^\]]*blackdetect[^\]]*] black_start:\s*([\d.]+) black_end:\s*([\d.]+)/;
const silenceRegex = /^\[[^\]]*silencedetect[^\]]*] silence_end:\s*([\d.]+)[\s|]+silence_duration:\s*([\d.]+)/;

function toInterval(start: number, end: number): DetectedInterval | undefined {
  return Number.isNaN(start) || Number.isNaN(end) || start >= end ? undefined : { start, end };
}

/** The black scene a line of FFmpeg's log reports, if it does. */
export function parseBlackScene(line: string) {
  const match = blackRegex.exec(line);
  return match != null ? toInterval(parseFloat(match[1]!), parseFloat(match[2]!)) : undefined;
}

/** The silence a line of FFmpeg's log reports, if it does. */
export function parseSilence(line: string) {
  const match = silenceRegex.exec(line);
  if (match == null) return undefined;
  const end = parseFloat(match[1]!);
  // Both numbers are rounded, so one from the very start can come out just below 0.
  return toInterval(Math.max(0, end - parseFloat(match[2]!)), end);
}
