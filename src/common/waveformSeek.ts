/**
 * Containers (ffprobe's format names) FFmpeg finds a place in without reading up to it, and where the packets then
 * keep their exact times. Not AVI: one packet of an MP3 track in it can come out twice or not at all. The others (FLV,
 * MP3, raw AAC) are read from the start either way.
 */
const seekableFormats = new Set(['mov', 'matroska', 'mpegts', 'flac', 'ogg']);

/** The coarse seek lands this much early: sound is often stored a little before the picture it belongs to. */
const earlySeconds = 5;

/**
 * Where a slice of the waveform starts, for FFmpeg: `inputSeek` before the input, so a slice deep in a long recording
 * doesn't read everything before it, and `outputSeek` after it. The second is what makes it exact: the packets are
 * copied, and a seek before the input alone starts them at the keyframe before, which would shift the picture.
 */
export default function getWaveformSeek({ start, formatName }: { start: number, formatName: string | undefined }) {
  const canSeek = (formatName ?? '').split(',').some((format) => seekableFormats.has(format));
  const inputSeek = canSeek ? Math.max(0, start - earlySeconds) : 0;
  return { inputSeek, outputSeek: start - inputSeek };
}
