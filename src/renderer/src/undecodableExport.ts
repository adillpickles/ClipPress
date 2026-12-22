import type { AllFilesMeta, CopyfileStreams, LiteFFprobeStream, ParamsByStreamId, SegmentToExport } from './types';
import { streamReachesTime } from './exportSegmentMath';
import { getSegmentPlaybackRate } from './segmentSpeed';
import { isClipVolumeChanged, isNeutralAudioGain } from './util/audioGain';
import { canDecodeSound } from './util/streams';

/** A kept sound FFmpeg has no decoder for: an export can copy it as it is, or leave it out. */
export interface UndecodableSound {
  path: string,
  stream: LiteFFprobeStream,
}

export const getKeptUndecodableSounds = ({ copyFileStreams, allFilesMeta }: { copyFileStreams: CopyfileStreams, allFilesMeta: AllFilesMeta }): UndecodableSound[] => (
  copyFileStreams.flatMap(({ path, streamIds }) => (allFilesMeta[path]?.streams ?? [])
    .filter((stream) => stream.codec_type === 'audio' && !canDecodeSound(stream) && streamIds.includes(stream.index))
    .map((stream) => ({ path, stream })))
);

/**
 * Whether the export copies a kept sound as it is into every file it makes: anything that changes, mixes, pads or joins
 * sounds has to decode them first. One answer for the whole export, so clips that are joined have the same tracks.
 */
export function isSoundCopied({ sound: { path, stream }, segments, fileFormat, paramsByStreamId, isSizeLimited, drawsOnPicture, willMerge, mixesSounds, outputPlaybackRate }: {
  sound: UndecodableSound,
  segments: readonly SegmentToExport[],
  /** The file's own format, for how long its sound lasts. */
  fileFormat: AllFilesMeta[string]['format'] | undefined,
  paramsByStreamId: ParamsByStreamId,
  isSizeLimited: boolean,
  /** Text, speed or zoom: the picture is encoded, and each clip's sound is made to fit it. */
  drawsOnPicture: boolean,
  willMerge: boolean,
  /** Added sounds or quiet stretches go into the export's sound. */
  mixesSounds: boolean,
  outputPlaybackRate: number,
}) {
  if (isSizeLimited || mixesSounds) return false;
  if (!isNeutralAudioGain(paramsByStreamId.get(path)?.get(stream.index)?.audioGainDb)) return false;
  if (segments.some((segment) => isClipVolumeChanged(segment))) return false;
  if (!drawsOnPicture) return true;
  return !willMerge && segments.every((segment) => getSegmentPlaybackRate(segment, outputPlaybackRate) === 1 && streamReachesTime({ stream, format: fileFormat, end: segment.end }));
}

export const withoutSounds = (copyFileStreams: CopyfileStreams, sounds: readonly UndecodableSound[]): CopyfileStreams => (
  sounds.length === 0 ? copyFileStreams : copyFileStreams.map(({ path, streamIds }) => ({
    path,
    streamIds: streamIds.filter((streamId) => !sounds.some((sound) => sound.path === path && sound.stream.index === streamId)),
  }))
);
