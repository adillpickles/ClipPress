import type { SizeLimitControlMode, SizeLimitPreset, SizeLimitSimpleFps, SizeLimitSimpleResolution } from '../../common/types.js';
import { getCropOutputSize } from './segmentCrop';

const simpleResolutionSteps = [1440, 1080, 720] as const;
const maxAutoDisplayHeight = 1440;
const autoBitratePerPixelFrameThreshold = 0.035;
/** The frame rate a size-limited export is lowered to when its bitrate is low. */
export const targetLowFps = 30;
export const sizeLimitedSwsFlags = 'lanczos+accurate_rnd';

export type SizeLimitedResolutionDecision = 'keep_source' | 'scale_to_720p' | 'scale_to_1080p' | 'scale_to_1440p';
export type SizeLimitedFpsDecision = 'keep_source' | 'drop_to_30';

export interface SizeLimitedDisplayDimensions {
  width: number,
  height: number,
}

export interface SizeLimitedOutputDimensions extends SizeLimitedDisplayDimensions {
  targetDisplayHeight: number,
}

export interface ResolvedSizeLimitedVideoProfile {
  outputWidth: number | undefined,
  outputHeight: number | undefined,
  outputFps: number | undefined,
  targetDisplayHeight: number | undefined,
  resolutionDecision: SizeLimitedResolutionDecision,
  fpsDecision: SizeLimitedFpsDecision,
}

export interface SizeLimitedVideoTransformProfile {
  outputWidth: number | undefined,
  outputHeight: number | undefined,
  outputFps: number | undefined,
  /** Fill the output size without stretching: scaled to cover it, the few pixels over cropped from the middle. */
  fillOutput?: boolean | undefined,
}

/** What an encoder needs of the picture's size. */
export interface EncoderSizeRules {
  /**
   * The size must be a multiple of these. AMD's AV1 encoder on RX 7000 cards and current Ryzen chips pads the picture
   * to 64×16 blocks, and players (Discord's too) show the padding as black bars: 2 rows at 1080p, 32 columns at 1440
   * wide.
   */
  alignWidth: number,
  alignHeight: number,
  /** The longest side it encodes (every GPU's H.264 encoder stops at 4096). */
  maxSide?: number | undefined,
}

export interface ResolvedSizeLimitedTransformSettings {
  resolution: SizeLimitSimpleResolution,
  fps: SizeLimitSimpleFps,
}

function normalizeRotation(rotation: number | undefined) {
  if (rotation == null || Number.isNaN(rotation)) return 0;
  const normalized = ((Math.round(rotation) % 360) + 360) % 360;
  return normalized === 90 || normalized === 180 || normalized === 270 ? normalized : 0;
}

function isQuarterTurnRotation(rotation: number | undefined) {
  const normalized = normalizeRotation(rotation);
  return normalized === 90 || normalized === 270;
}

function roundDownToEven(value: number) {
  return Math.max(2, Math.floor(value / 2) * 2);
}

function canReduceFpsTo30(sourceFps: number | undefined) {
  return sourceFps != null && Number.isFinite(sourceFps) && sourceFps > targetLowFps;
}

function parseSimpleResolutionHeight(value: SizeLimitSimpleResolution) {
  switch (value) {
    case '720p': {
      return 720;
    }
    case '1080p': {
      return 1080;
    }
    case '1440p': {
      return 1440;
    }
    default: {
      return undefined;
    }
  }
}

function getResolutionDecision(targetDisplayHeight: number | undefined): SizeLimitedResolutionDecision {
  switch (targetDisplayHeight) {
    case 720: {
      return 'scale_to_720p';
    }
    case 1080: {
      return 'scale_to_1080p';
    }
    case 1440: {
      return 'scale_to_1440p';
    }
    default: {
      return 'keep_source';
    }
  }
}

function buildResolvedVideoProfile({
  outputWidth,
  outputHeight,
  outputFps,
  targetDisplayHeight,
}: {
  outputWidth: number | undefined,
  outputHeight: number | undefined,
  outputFps: number | undefined,
  targetDisplayHeight: number | undefined,
}) {
  return {
    outputWidth,
    outputHeight,
    outputFps,
    targetDisplayHeight,
    resolutionDecision: getResolutionDecision(targetDisplayHeight),
    fpsDecision: outputFps != null ? 'drop_to_30' : 'keep_source',
  } satisfies ResolvedSizeLimitedVideoProfile;
}

function buildKeepSourceProfile() {
  return buildResolvedVideoProfile({
    outputWidth: undefined,
    outputHeight: undefined,
    outputFps: undefined,
    targetDisplayHeight: undefined,
  });
}

/**
 * A video stream as the export's shape makes it (Beta 7): its size is the shaped picture's, in the stream's own
 * orientation (before turning), so everything that works out an export's size from the stream follows the shape.
 */
export function getShapedVideoStream<T extends { width?: number | undefined, height?: number | undefined }>(stream: T, cropRatio: number, rotation: number | undefined): T {
  if (Math.abs(cropRatio - 1) < 1e-6 || stream.width == null || stream.height == null) return stream;
  const quarterTurn = isQuarterTurnRotation(rotation);
  const shown = quarterTurn ? { width: stream.height, height: stream.width } : { width: stream.width, height: stream.height };
  const output = getCropOutputSize(cropRatio, shown.width, shown.height);
  return { ...stream, width: quarterTurn ? output.height : output.width, height: quarterTurn ? output.width : output.height };
}

export function getSizeLimitedDisplayDimensions({
  sourceWidth,
  sourceHeight,
  rotation,
}: {
  sourceWidth: number | undefined,
  sourceHeight: number | undefined,
  rotation: number | undefined,
}) {
  if (sourceWidth == null || sourceHeight == null || sourceWidth <= 0 || sourceHeight <= 0) return undefined;
  if (isQuarterTurnRotation(rotation)) {
    return { width: sourceHeight, height: sourceWidth } satisfies SizeLimitedDisplayDimensions;
  }
  return { width: sourceWidth, height: sourceHeight } satisfies SizeLimitedDisplayDimensions;
}

function getAutoSourceFpsCandidateHeights(sourceDisplayHeight: number) {
  if (sourceDisplayHeight <= 720) return [undefined];
  if (sourceDisplayHeight <= 1080) return [undefined, 720];
  if (sourceDisplayHeight <= 1440) return [undefined, 1080, 720];
  return [maxAutoDisplayHeight, 1080, 720];
}

function getAuto30FpsCandidateHeights(sourceDisplayHeight: number) {
  if (sourceDisplayHeight <= 720) return [undefined];
  if (sourceDisplayHeight <= 1080) return [undefined, 720];
  return [1080, 720];
}

function buildTargetDisplayHeightCandidates({
  resolution,
  sourceDisplayHeight,
  prefer30Fps,
}: {
  resolution: SizeLimitSimpleResolution,
  sourceDisplayHeight: number,
  prefer30Fps: boolean,
}) {
  if (resolution !== 'auto') return [parseSimpleResolutionHeight(resolution)];
  return prefer30Fps ? getAuto30FpsCandidateHeights(sourceDisplayHeight) : getAutoSourceFpsCandidateHeights(sourceDisplayHeight);
}

export function getSizeLimitedSimpleResolutionOptions({
  sourceWidth,
  sourceHeight,
  rotation,
}: {
  sourceWidth: number | undefined,
  sourceHeight: number | undefined,
  rotation: number | undefined,
}) {
  const displayDimensions = getSizeLimitedDisplayDimensions({ sourceWidth, sourceHeight, rotation });
  if (displayDimensions == null) {
    return ['auto', 'source'] satisfies SizeLimitSimpleResolution[];
  }

  return [
    'auto',
    'source',
    ...simpleResolutionSteps
      .filter((height) => height < displayDimensions.height)
      .map((height) => `${height}p` as const),
  ] satisfies SizeLimitSimpleResolution[];
}

export function getSizeLimitedSimpleFpsOptions({
  sourceFps,
}: {
  sourceFps: number | undefined,
}) {
  if (!canReduceFpsTo30(sourceFps)) {
    return ['auto', 'source'] satisfies SizeLimitSimpleFps[];
  }

  return ['auto', 'source', '30fps'] satisfies SizeLimitSimpleFps[];
}

export function resolveEffectiveSizeLimitedTransformSettings({
  controlMode,
  preset,
  simpleResolution,
  simpleResolutionTouched,
  simpleFps,
  simpleFpsTouched,
  advancedResolution,
  advancedFps,
}: {
  controlMode: SizeLimitControlMode,
  preset: SizeLimitPreset,
  simpleResolution: SizeLimitSimpleResolution,
  simpleResolutionTouched: boolean,
  simpleFps: SizeLimitSimpleFps,
  simpleFpsTouched: boolean,
  advancedResolution: SizeLimitSimpleResolution,
  advancedFps: SizeLimitSimpleFps,
}) {
  if (controlMode === 'advanced') {
    return {
      resolution: advancedResolution,
      fps: advancedFps,
    } satisfies ResolvedSizeLimitedTransformSettings;
  }

  if (preset !== 'max_quality') {
    return {
      resolution: simpleResolution,
      fps: simpleFps,
    } satisfies ResolvedSizeLimitedTransformSettings;
  }

  return {
    resolution: !simpleResolutionTouched && simpleResolution === 'auto' ? 'source' : simpleResolution,
    fps: !simpleFpsTouched && simpleFps === 'auto' ? 'source' : simpleFps,
  } satisfies ResolvedSizeLimitedTransformSettings;
}

function getReferenceFpsForProfile({
  outputFps,
  sourceFps,
}: {
  outputFps: number | undefined,
  sourceFps: number | undefined,
}) {
  if (outputFps != null) return outputFps;
  if (sourceFps == null || !Number.isFinite(sourceFps) || sourceFps <= 0) return undefined;
  return Math.min(sourceFps, 60);
}

function buildVideoProfileForTargetDisplayHeight({
  targetDisplayHeight: requestedDisplayHeight,
  displayDimensions,
  outputFps,
}: {
  targetDisplayHeight: number | undefined,
  displayDimensions: SizeLimitedDisplayDimensions,
  outputFps: number | undefined,
}) {
  let outputWidth: number | undefined;
  let outputHeight: number | undefined;
  let targetDisplayHeight: number | undefined;

  if (requestedDisplayHeight != null && requestedDisplayHeight < displayDimensions.height) {
    const scaleFactor = requestedDisplayHeight / displayDimensions.height;
    if (scaleFactor < 1) {
      // FFmpeg turns a rotated video upright before the scale filter, so it's the upright size that's scaled.
      const scaledWidth = roundDownToEven(displayDimensions.width * scaleFactor);
      const scaledHeight = roundDownToEven(displayDimensions.height * scaleFactor);

      if (scaledWidth < displayDimensions.width || scaledHeight < displayDimensions.height) {
        outputWidth = scaledWidth;
        outputHeight = scaledHeight;
        targetDisplayHeight = requestedDisplayHeight;
      }
    }
  }

  return buildResolvedVideoProfile({
    outputWidth,
    outputHeight,
    outputFps,
    targetDisplayHeight,
  });
}

function isVideoProfileSupported({
  videoProfile,
  sourceWidth,
  sourceHeight,
  sourceFps,
  plannedVideoBitrate,
}: {
  videoProfile: ResolvedSizeLimitedVideoProfile,
  sourceWidth: number,
  sourceHeight: number,
  sourceFps: number | undefined,
  plannedVideoBitrate: number,
}) {
  const referenceFps = getReferenceFpsForProfile({
    outputFps: videoProfile.outputFps,
    sourceFps,
  });
  if (referenceFps == null) return true;

  const resolvedWidth = videoProfile.outputWidth ?? sourceWidth;
  const resolvedHeight = videoProfile.outputHeight ?? sourceHeight;
  const bitratePerPixelFrame = plannedVideoBitrate / (resolvedWidth * resolvedHeight * referenceFps);
  return bitratePerPixelFrame >= autoBitratePerPixelFrameThreshold;
}

function findSupportedVideoProfile({
  candidateHeights,
  displayDimensions,
  sourceWidth,
  sourceHeight,
  outputFps,
  sourceFps,
  plannedVideoBitrate,
}: {
  candidateHeights: (number | undefined)[],
  displayDimensions: SizeLimitedDisplayDimensions,
  sourceWidth: number,
  sourceHeight: number,
  outputFps: number | undefined,
  sourceFps: number | undefined,
  plannedVideoBitrate: number,
}) {
  return candidateHeights
    .map((targetDisplayHeight) => buildVideoProfileForTargetDisplayHeight({
      targetDisplayHeight,
      displayDimensions,
      outputFps,
    }))
    .find((videoProfile) => isVideoProfileSupported({
      videoProfile,
      sourceWidth,
      sourceHeight,
      sourceFps,
      plannedVideoBitrate,
    }));
}

function getLastVideoProfile({
  candidateHeights,
  displayDimensions,
  outputFps,
}: {
  candidateHeights: (number | undefined)[],
  displayDimensions: SizeLimitedDisplayDimensions,
  outputFps: number | undefined,
}) {
  const lastCandidateHeight = candidateHeights.at(-1);
  if (lastCandidateHeight === undefined && candidateHeights.length === 0) return undefined;

  return buildVideoProfileForTargetDisplayHeight({
    targetDisplayHeight: lastCandidateHeight,
    displayDimensions,
    outputFps,
  });
}

export function resolveSizeLimitedVideoProfile({
  resolution,
  fps,
  sourceWidth,
  sourceHeight,
  rotation,
  sourceFps,
  plannedVideoBitrate,
}: {
  resolution: SizeLimitSimpleResolution,
  fps: SizeLimitSimpleFps,
  sourceWidth: number | undefined,
  sourceHeight: number | undefined,
  rotation: number | undefined,
  sourceFps: number | undefined,
  plannedVideoBitrate: number,
}) {
  const displayDimensions = getSizeLimitedDisplayDimensions({ sourceWidth, sourceHeight, rotation });
  if (displayDimensions == null || sourceWidth == null || sourceHeight == null) {
    return buildKeepSourceProfile();
  }

  const sourceCandidateHeights = buildTargetDisplayHeightCandidates({
    resolution,
    sourceDisplayHeight: displayDimensions.height,
    prefer30Fps: false,
  });
  const sourceProfile = findSupportedVideoProfile({
    candidateHeights: sourceCandidateHeights,
    displayDimensions,
    sourceWidth,
    sourceHeight,
    outputFps: undefined,
    sourceFps,
    plannedVideoBitrate,
  });

  if (fps === 'source') {
    return sourceProfile ?? getLastVideoProfile({
      candidateHeights: sourceCandidateHeights,
      displayDimensions,
      outputFps: undefined,
    }) ?? buildKeepSourceProfile();
  }

  if (fps === 'auto' && sourceProfile != null) return sourceProfile;

  if (!canReduceFpsTo30(sourceFps)) {
    return sourceProfile ?? getLastVideoProfile({
      candidateHeights: sourceCandidateHeights,
      displayDimensions,
      outputFps: undefined,
    }) ?? buildKeepSourceProfile();
  }

  const reducedFpsCandidateHeights = buildTargetDisplayHeightCandidates({
    resolution,
    sourceDisplayHeight: displayDimensions.height,
    prefer30Fps: true,
  });
  const reducedFpsProfile = findSupportedVideoProfile({
    candidateHeights: reducedFpsCandidateHeights,
    displayDimensions,
    sourceWidth,
    sourceHeight,
    outputFps: targetLowFps,
    sourceFps,
    plannedVideoBitrate,
  });
  if (reducedFpsProfile != null) return reducedFpsProfile;

  return getLastVideoProfile({
    candidateHeights: reducedFpsCandidateHeights,
    displayDimensions,
    outputFps: targetLowFps,
  }) ?? sourceProfile ?? getLastVideoProfile({
    candidateHeights: sourceCandidateHeights,
    displayDimensions,
    outputFps: undefined,
  }) ?? buildKeepSourceProfile();
}

export function resolveSizeLimitedOutputDimensions({
  resolution,
  sourceWidth,
  sourceHeight,
  rotation,
  plannedVideoBitrate,
}: {
  resolution: SizeLimitSimpleResolution,
  sourceWidth: number | undefined,
  sourceHeight: number | undefined,
  rotation: number | undefined,
  plannedVideoBitrate: number,
}) {
  const videoProfile = resolveSizeLimitedVideoProfile({
    resolution,
    fps: 'source',
    sourceWidth,
    sourceHeight,
    rotation,
    sourceFps: undefined,
    plannedVideoBitrate,
  });

  if (videoProfile.outputWidth == null || videoProfile.outputHeight == null || videoProfile.targetDisplayHeight == null) return undefined;

  return {
    width: videoProfile.outputWidth,
    height: videoProfile.outputHeight,
    targetDisplayHeight: videoProfile.targetDisplayHeight,
  } satisfies SizeLimitedOutputDimensions;
}

export function buildSizeLimitedScaleFilter(outputWidth: number | undefined, outputHeight: number | undefined, fillOutput?: boolean) {
  if (outputWidth == null || outputHeight == null) return undefined;
  if (fillOutput) return `scale=${outputWidth}:${outputHeight}:flags=${sizeLimitedSwsFlags}:force_original_aspect_ratio=increase,crop=${outputWidth}:${outputHeight}`;
  return `scale=${outputWidth}:${outputHeight}:flags=${sizeLimitedSwsFlags}`;
}

/** Up to this share of the picture's height (or width) is cropped to fit an encoder's size rules without a smaller size. */
const preferredEncoderFitCrop = 0.01;
/** Never more than this: a tiny picture keeps its size (and the encoder its padding) rather than lose more. */
const maxEncoderFitCrop = 0.03;
/** Nor a size below this share of the width. */
const minEncoderFitScale = 0.9;

/**
 * The video profile with a size the encoder takes as it is: within its longest side, and on its block alignment. The
 * aligned size closest to the picture's shape is used (a step or two smaller if that needs less cropping), so at most
 * a few pixels are cropped from the middle and nothing is stretched or padded.
 */
export function fitVideoProfileToEncoder<T extends SizeLimitedVideoTransformProfile>({ videoProfile, displayDimensions, rules }: {
  videoProfile: T,
  /** The picture's size as shown (turned, after any crop's scaling back). */
  displayDimensions: SizeLimitedDisplayDimensions | undefined,
  rules: EncoderSizeRules | undefined,
}): T {
  if (rules == null || displayDimensions == null) return videoProfile;
  const { alignWidth, alignHeight, maxSide } = rules;
  let width = videoProfile.outputWidth ?? displayDimensions.width;
  let height = videoProfile.outputHeight ?? displayDimensions.height;
  let resized = false;
  if (maxSide != null && Math.max(width, height) > maxSide) {
    const scale = maxSide / Math.max(width, height);
    width = roundDownToEven(width * scale);
    height = roundDownToEven(height * scale);
    resized = true;
  }
  if (width % alignWidth === 0 && height % alignHeight === 0) {
    return resized ? { ...videoProfile, outputWidth: width, outputHeight: height } : videoProfile;
  }

  let best: { width: number, height: number, crop: number } | undefined;
  for (let step = 0; ; step += 1) {
    const candidateWidth = (Math.floor(width / alignWidth) - step) * alignWidth;
    if (candidateWidth < alignWidth || candidateWidth < width * minEncoderFitScale) break;
    const exactHeight = (candidateWidth * height) / width;
    const candidateHeight = Math.min(Math.floor(height / alignHeight) * alignHeight, Math.round(exactHeight / alignHeight) * alignHeight);
    if (candidateHeight >= alignHeight) {
      const crop = Math.abs(candidateHeight - exactHeight) / exactHeight;
      if (best == null || crop < best.crop) best = { width: candidateWidth, height: candidateHeight, crop };
      if (crop <= preferredEncoderFitCrop) break;
    }
  }
  if (best == null || best.crop > maxEncoderFitCrop) return resized ? { ...videoProfile, outputWidth: width, outputHeight: height } : videoProfile;
  return { ...videoProfile, outputWidth: best.width, outputHeight: best.height, fillOutput: true };
}

export function buildSizeLimitedVideoTransformFilters({
  videoProfile,
}: {
  videoProfile: SizeLimitedVideoTransformProfile,
}) {
  const filters: string[] = [];

  // Resolution is chosen before FPS reduction, but fps runs first so we avoid scaling frames we will discard.
  if (videoProfile.outputFps != null) filters.push(`fps=${videoProfile.outputFps}`);

  const scaleFilter = buildSizeLimitedScaleFilter(videoProfile.outputWidth, videoProfile.outputHeight, videoProfile.fillOutput);
  if (scaleFilter != null) filters.push(scaleFilter);

  return filters;
}

export function buildSizeLimitedVideoFilter({
  videoProfile,
}: {
  videoProfile: SizeLimitedVideoTransformProfile,
}) {
  const filters = buildSizeLimitedVideoTransformFilters({ videoProfile });
  return filters.length > 0 ? filters.join(',') : undefined;
}
