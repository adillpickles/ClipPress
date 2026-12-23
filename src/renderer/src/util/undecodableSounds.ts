import type { FFprobeStream } from '../../../common/ffprobe';

// An iPhone records its sound twice: an ordinary one, and Apple's spatial audio, which FFmpeg can copy but has no decoder
// for. Which sounds are like that isn't a list of codecs here: the ffprobe that reads a recording says so itself, on the
// same run ("Unsupported codec with id 86125 for input stream 2"), so it's always true of the FFmpeg in use.

type SoundStream = Pick<FFprobeStream, 'index' | 'codec_type' | 'sample_fmt' | 'undecodable'>;

// A decoder is what gives a sound its sample format, so nearly every recording is settled without looking further.
const mayBeUndecodable = (stream: SoundStream) => stream.codec_type === 'audio' && stream.sample_fmt == null;

/** Whether a probe saved by an earlier version has a sound nobody asked about yet. */
export const hasUncheckedSound = (streams: readonly SoundStream[]) => streams.some((stream) => mayBeUndecodable(stream) && stream.undecodable == null);

/** `getStderr`: what ffprobe printed beside its answer, read only when a sound is in doubt. */
export function markUndecodableSounds<T extends SoundStream>(streams: T[], getStderr: () => string): T[] {
  if (!hasUncheckedSound(streams)) return streams;
  const withoutDecoder = new Set([...getStderr().matchAll(/Unsupported codec with id \d+ for input stream (\d+)/g)].map((match) => Number(match[1])));
  return streams.map((stream) => (mayBeUndecodable(stream) ? { ...stream, undecodable: withoutDecoder.has(stream.index) } : stream));
}
