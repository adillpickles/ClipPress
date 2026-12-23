// These value imports carry their extension because `script/benchmarkSizeLimited.ts`
// loads this module in plain Node, which (unlike Vite) will not guess it. Type-only
// imports are erased before Node sees them, so they follow the usual house style.
import { getResolvedVideoArgs, toKbitrateArg } from './sizeLimitedEncoderArgs.ts';
import type { SizeLimitedEncodedFrame } from './sizeLimitedEncoderArgs.ts';
import { buildSizeLimitedVideoFilter, sizeLimitedSwsFlags } from './sizeLimitedResolution.ts';
import { isMutedAudioGain } from './util/audioGain.ts';
import { getAudioTempoFilter } from './segmentSpeed.ts';
import type { SizeLimitedVideoTransformProfile } from './sizeLimitedResolution';
import type { SizeLimitedResolvedStrategy } from './sizeLimitedTypes';

/**
 * The ffmpeg output arguments a size-limited encode is made of.
 *
 * Kept free of `window`, the renderer's DOM types and the ffmpeg runner, so the same
 * argument list can be built from a plain Node process. That is what lets the benchmark
 * measure the commands ClipPress actually runs instead of a parallel copy of them that
 * drifts.
 *
 * `experimentalArgs` is passed in rather than derived here, because deciding whether the
 * experimental flag is on belongs to the app's settings, not to argument assembly.
 */

/** Input option: place before every video input so autorotation precedes cropping. */
export function getSizeLimitedRotationArgs(rotation: number | undefined) {
  return rotation !== undefined ? ['-display_rotation:v:0', String(360 - rotation)] : [];
}

export function getSizeLimitedSwsFlagsArgs() {
  return ['-sws_flags', sizeLimitedSwsFlags];
}

export function getSizeLimitedAudioArgs({ audioInputLabel, audioBitrate, audioGainDb, audioPlaybackRate = 1 }: {
  audioInputLabel: string | undefined,
  audioBitrate: number,
  audioGainDb?: number | undefined,
  audioPlaybackRate?: number | undefined,
}) {
  if (audioInputLabel == null) return ['-an'];
  const filters = [
    getAudioTempoFilter(audioPlaybackRate),
    audioGainDb != null && Math.abs(audioGainDb) >= 0.01 ? (isMutedAudioGain(audioGainDb) ? 'volume=0' : `volume=${audioGainDb.toFixed(2)}dB`) : '',
  ].filter(Boolean);
  return [
    '-map', audioInputLabel,
    ...(filters.length > 0 ? ['-filter:a', filters.join(',')] : []),
    '-c:a', 'aac', '-b:a', toKbitrateArg(audioBitrate), '-ac', '2',
  ];
}

/** Without `-pix_fmt`: frames that stay on the GPU can't be converted, and are in the right format already. */
function withoutPixelFormat(args: string[]) {
  const at = args.indexOf('-pix_fmt');
  return at === -1 ? args : args.toSpliced(at, 2);
}

export function getSizeLimitedCommonEncodeArgs({
  framesOnGpu = false,
  strategy,
  videoBitrate,
  audioBitrate,
  videoInputLabel,
  audioInputLabel,
  videoProfile,
  experimentalArgs,
  outPath,
  sourceFps,
  outputPlaybackRate,
  audioGainDb,
  audioPlaybackRate,
  qualityCapOffset,
  frame,
}: {
  /** The frames come to the encoder on the GPU (canKeepFramesToTheEnd). */
  framesOnGpu?: boolean | undefined,
  strategy: SizeLimitedResolvedStrategy,
  videoBitrate: number,
  audioBitrate: number,
  videoInputLabel: string,
  audioInputLabel: string | undefined,
  videoProfile: SizeLimitedVideoTransformProfile,
  experimentalArgs: string[],
  outPath: string,
  sourceFps: number | undefined,
  outputPlaybackRate: number,
  audioGainDb?: number | undefined,
  audioPlaybackRate?: number | undefined,
  qualityCapOffset?: number | undefined,
  frame?: SizeLimitedEncodedFrame | undefined,
}) {
  const videoFilter = buildSizeLimitedVideoFilter({ videoProfile });
  const videoArgs = getResolvedVideoArgs({ strategy, videoBitrate, twoPass: false, videoProfile, sourceFps, outputPlaybackRate, qualityCapOffset, frame });
  return [
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-sn',
    '-dn',
    '-ignore_unknown',
    '-map', videoInputLabel,
    ...(framesOnGpu ? withoutPixelFormat(videoArgs) : videoArgs),
    ...(videoFilter != null ? ['-vf', videoFilter] : []),
    ...getSizeLimitedAudioArgs({ audioInputLabel, audioBitrate, audioGainDb, audioPlaybackRate }),
    '-movflags', '+faststart',
    ...experimentalArgs,
    '-f', 'mp4',
    '-y', outPath,
  ];
}

export function getSizeLimitedTwoPassEncodeArgs({
  strategy,
  videoBitrate,
  audioBitrate,
  videoInputLabel,
  audioInputLabel,
  videoProfile,
  experimentalArgs,
  passlogFile,
  outPath,
  passNumber,
  sourceFps,
  outputPlaybackRate,
  audioGainDb,
  audioPlaybackRate,
  qualityCapOffset,
  frame,
}: {
  strategy: SizeLimitedResolvedStrategy,
  videoBitrate: number,
  audioBitrate: number,
  videoInputLabel: string,
  audioInputLabel: string | undefined,
  videoProfile: SizeLimitedVideoTransformProfile,
  experimentalArgs: string[],
  passlogFile: string,
  outPath: string,
  passNumber: 1 | 2,
  sourceFps: number | undefined,
  outputPlaybackRate: number,
  audioGainDb?: number | undefined,
  audioPlaybackRate?: number | undefined,
  qualityCapOffset?: number | undefined,
  frame?: SizeLimitedEncodedFrame | undefined,
}) {
  const videoFilter = buildSizeLimitedVideoFilter({ videoProfile });
  return [
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-sn',
    '-dn',
    '-ignore_unknown',
    '-map', videoInputLabel,
    ...getResolvedVideoArgs({ strategy, videoBitrate, twoPass: true, passNumber, videoProfile, sourceFps, outputPlaybackRate, qualityCapOffset, frame }),
    ...(videoFilter != null ? ['-vf', videoFilter] : []),
    '-pass', String(passNumber),
    // x265 keeps its own stats file (and `.cutree` beside it); passed as an option, never in -x265-params, where a
    // Windows path's colon would split the list.
    ...(strategy.encoder === 'libx265' ? ['-x265-stats', passlogFile] : ['-passlogfile', passlogFile]),
    ...(passNumber === 1 ? ['-an'] : getSizeLimitedAudioArgs({ audioInputLabel, audioBitrate, audioGainDb, audioPlaybackRate })),
    ...(passNumber === 2 ? ['-movflags', '+faststart'] : []),
    ...experimentalArgs,
    '-f', 'mp4',
    '-y', outPath,
  ];
}

/**
 * What a two-pass encode leaves beside its pass log: FFmpeg's names for x264 and SVT-AV1 (`-passlogfile`), x265's
 * (`-x265-stats`: the file itself and its `.cutree`), and the `.temp` copies x264 and x265 write until the encoder
 * closes, which a Cancel leaves behind.
 */
export function getPassArtifactPaths(basePath: string) {
  return [
    basePath,
    `${basePath}-0.log`,
    `${basePath}-0.log.mbtree`,
    `${basePath}.log`,
    `${basePath}.log.mbtree`,
    `${basePath}.cutree`,
  ].flatMap((path) => [path, `${path}.temp`]);
}
