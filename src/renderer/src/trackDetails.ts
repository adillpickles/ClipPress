import prettyBytes from 'pretty-bytes';

import type { FileStream } from './ffmpeg';
import { getStreamFps } from './ffmpeg';

/** What's worth knowing about a track, in a few short parts: codec, language, size or channels, length, bitrate. */
export default function getTrackDetails(stream: FileStream, { language, fileDuration, formatDuration, formatFrames }: {
  language: string | undefined,
  /** Used when the track doesn't say its own length. */
  fileDuration: number | undefined,
  formatDuration: (seconds: number) => string,
  formatFrames: (count: number) => string,
}) {
  const codecTag = stream.codec_tag !== '0x0000' && stream.codec_tag_string ? ` (${stream.codec_tag_string})` : '';
  const streamDuration = parseFloat(stream.duration);
  const duration = Number.isNaN(streamDuration) ? fileDuration : streamDuration;
  const bitrate = parseInt(stream.bit_rate ?? '', 10);
  const frames = parseInt(String(stream.nb_frames ?? ''), 10);
  const fps = stream.codec_type === 'video' ? getStreamFps(stream) : undefined;

  return [
    `${stream.codec_name ?? '?'}${codecTag}`,
    language,
    stream.width && stream.height ? `${stream.width}×${stream.height}` : undefined,
    fps != null ? `${Number(fps.toFixed(2))} fps` : undefined,
    stream.channel_layout ?? (stream.channels ? `${stream.channels}c` : undefined),
    duration != null ? formatDuration(duration) : undefined,
    !Number.isNaN(frames) ? formatFrames(frames) : undefined,
    !Number.isNaN(bitrate) ? (stream.codec_type === 'audio' ? `${Math.round(bitrate / 1000)} kbps` : prettyBytes(bitrate, { bits: true })) : undefined,
  ].filter((part) => part != null && part !== '');
}
