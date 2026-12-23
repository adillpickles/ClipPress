import { useCallback } from 'react';
import { nanoid } from 'nanoid';
import flatMap from 'lodash/flatMap';
import sum from 'lodash/sum';
import pMap from 'p-map';
import invariant from 'tiny-invariant';
import i18n from 'i18next';

import { getSuffixedOutPath, transferTimestamps, getOutFileExtension, getOutDir, deleteDispositionValue, getHtml5ifiedPath, unlinkWithRetry, getFrameDuration, isMac, html5ifiedPrefix, html5dummySuffix, assertFileExists, moveExportWithRetry, isExecaError, getStdioString } from '../util';
import { assertOutPathsNotSource } from '../util/sourceProtection';
import { decodeText, isCuttingStart, isCuttingEnd, runFfmpegWithProgress, getFfCommandLine, getDuration, createChaptersFromSegments, readFileFfprobeMeta, getExperimentalArgs, getVideoTimescaleArgs, logStdoutStderr, runFfmpegConcat, RefuseOverwriteError, runFfmpeg, readFirstCopiedPacketTime } from '../ffmpeg';
import { attachedPicDisposition, canDecodeSound, getEffectiveAvoidNegativeTs, getKeyframeCutSeekCompensation, getMapStreamsArgs, getRealVideoStreams, getStreamIdsToCopy, isMov, isNeutralAudioGain } from '../util/streams';
import type { ClipVolume } from '../util/audioGain';
import { combineAudioGain, getVolumeFilter } from '../util/audioGain';
import { needsSmartCut, getCodecParams } from '../smartcut';
import { createClipsProgress } from '../exportProgress';
import makeClipsAFewAtATime, { gpuClipsAtOnce, makeClipsTogether } from '../clipsSideBySide';
import { getGuaranteedSegments, isDurationValid } from '../segments';
import { getOverlayFontSize, getRotatedVideoDimensions, renderTextOverlayPng } from '../textOverlays';
import { buildAddedAudioInputArgs, buildAudioMixFilter, buildMagnifySteps, buildOverlayImageInputArgs, chainSteps, getMagnifyAssets, getRelativeSegmentOverlapWindow, getSegmentMagnifyWindows, planOneRunJoin, streamReachesTime } from '../exportSegmentMath';
import type { MagnifyAsset, MixedAudioTrack } from '../exportSegmentMath';
import { getFrameDropFilter, getGpuFramesFilter, getHardwareDecodeArgs, getRegularExportVideoArgs, maxGpuH264Side, pickGpuEncoder } from '../gpuEncoders';
import { canUseHardwareDecode, getConcatFilter, getKeptGpuFramesFormat, getMergeInputArgs, getSideBySideProofKey, getSizeLimitedEncoderCapabilities, markGpuEncoderBasicOnly, markGpuEncoderFailed, runKeepingFramesOnGpu, runOnceSideBySide, runWithGpuFallbacks } from '../sizeLimitedExport';
import { getCropOutputSize, getSegmentCropFilter, getSegmentsCropRatio } from '../segmentCrop';
import { getSizeLimitedRotationArgs } from '../sizeLimitedFfmpegArgs';
import { getAudioTempoFilter, getSegmentOutputDuration, getSegmentPlaybackRate, getVideoTimingFilter } from '../segmentSpeed';
import type { FFprobeStream } from '../../../common/ffprobe';
import type { AvoidNegativeTs, FfmpegHwAccel, Html5ifyMode, PreserveMetadata } from '../../../common/types';
import type { AllFilesMeta, Chapter, CopyfileStreams, CustomTagsByFile, LiteFFprobeStream, OverlayClip, ParamsByStreamId, SegmentToExport, TextOverlayClip } from '../types';
import type { LossyMode } from '../../../main';
import { UserFacingError } from '../../errors';
import mainApi from '../mainApi';
import { formatFfmpegNumber, getHwaccelArgs, parseFfprobeDuration } from '../../../common/util';
import { getTempWorkDir } from '../util/tempFiles';
import { waitUntilAborted } from '../util/ffmpegCancel';

const { join, resolve, dirname, extname, parse } = window.require('path');
const { writeFile, mkdir, access, rm, constants: { W_OK } } = window.require('fs/promises');

/**
 * Where an export's FFmpeg writes before the finished file is put in place: beside it, with the same extension (FFmpeg
 * tells the format from it where none is given). So a cancelled or failed export leaves no half-written file, and
 * doesn't wipe an earlier export of the same name.
 */
function getPartialPath(outPath: string) {
  // A short name of its own, so a long export name can't grow past the file system's limit.
  return join(dirname(outPath), `.clippress-partial-${nanoid(8)}${extname(outPath)}`);
}
const removePartial = async (path: string) => rm(path, { force: true }).catch((err: unknown) => console.warn('Could not remove a temporary export file', path, err));


export class OutputNotWritableError extends Error {
  constructor() {
    super();
    this.name = 'OutputNotWritableError';
  }
}

// The folder each caller used to pass is kept in the signature; the file goes to ClipPress's temporary folder.
async function writeChaptersFfmetadata(_outDir: string, chapters: Chapter[] | undefined) {
  if (!chapters || chapters.length === 0) return undefined;

  const path = join(getTempWorkDir(), `ffmetadata-${nanoid()}.txt`);

  const ffmetadata = chapters.map(({ start, end, name }) => (
    `[CHAPTER]\nTIMEBASE=1/1000\nSTART=${Math.floor(start * 1000)}\nEND=${Math.floor(end * 1000)}\ntitle=${name || ''}`
  )).join('\n\n');
  console.log('Writing chapters', ffmetadata);
  await writeFile(path, ffmetadata, { flag: 'wx' });
  return path;
}

function getMovFlags({ preserveMovData, movFastStart }: { preserveMovData: boolean, movFastStart: boolean }) {
  const flags: string[] = [];

  // https://video.stackexchange.com/a/26084/29486
  // https://github.com/mifi/lossless-cut/issues/331#issuecomment-623401794
  if (preserveMovData) flags.push('use_metadata_tags');

  // https://github.com/mifi/lossless-cut/issues/347
  if (movFastStart) flags.push('+faststart');

  if (flags.length === 0) return [];
  return flatMap(flags, (flag) => ['-movflags', flag]);
}

function getMatroskaFlags() {
  return [
    '-default_mode', 'infer_no_subs',
    // because it makes sense to not force subtitles disposition to "default" if they were not default in the input file
    // after some testing, it seems that default is actually "infer", contrary to what is documented (ffmpeg doc says "passthrough" is default)
    // https://ffmpeg.org/ffmpeg-formats.html#Options-8
    // https://github.com/mifi/lossless-cut/issues/972#issuecomment-1015176316
  ];
}

const getChaptersInputArgs = (ffmetadataPath: string | undefined) => (ffmetadataPath ? ['-f', 'ffmetadata', '-i', ffmetadataPath] : []);

/**
 * A copied sound starts at the keyframe before the clip. MP4 and MOV hide that part; elsewhere it would play, seconds of
 * sound from before the clip with no picture yet, so it's left out. So is a subtitle already showing there: it would
 * push the picture and the sound back.
 */
const getCopiedSoundStartArgs = (outFormat: string | undefined) => (isMov(outFormat) ? [] : ['-copypriorss:a', '0', '-copypriorss:s', '0']);

function getAdjustedAudioEncodeArgs({ outFormat, outputIndex }: { outFormat: string | undefined, outputIndex: number }) {
  if (outFormat === 'webm' || outFormat === 'opus' || outFormat === 'oga' || outFormat === 'ogg') return [`-c:${outputIndex}`, 'libopus', `-b:${outputIndex}`, '160k'];
  if (outFormat === 'mp3') return [`-c:${outputIndex}`, 'libmp3lame', `-b:${outputIndex}`, '192k'];
  if (outFormat === 'flac') return [`-c:${outputIndex}`, 'flac'];
  if (outFormat === 'wav') return [`-c:${outputIndex}`, 'pcm_s16le'];
  return [`-c:${outputIndex}`, 'aac', `-b:${outputIndex}`, '192k'];
}

/**
 * A track's sound inside one clip: copied when neither the track nor the clip volume changes it, otherwise
 * filtered and encoded. `forceEncode` encodes even unchanged clips, so every piece of a merge has the same codec.
 */
export function getClipAudioArgs({ trackGainDb, clipVolume, forceEncode = false, outFormat, outputIndex }: {
  trackGainDb: number | undefined,
  clipVolume: ClipVolume | undefined,
  forceEncode?: boolean | undefined,
  outFormat: string | undefined,
  outputIndex: number,
}) {
  const audioGainDb = combineAudioGain(trackGainDb, clipVolume);
  const neutral = isNeutralAudioGain(audioGainDb);
  if (neutral && !forceEncode) return undefined;
  return [
    ...(neutral ? [] : [`-filter:${outputIndex}`, getVolumeFilter(audioGainDb)]),
    ...getAdjustedAudioEncodeArgs({ outFormat, outputIndex }),
  ];
}

async function tryDeleteFiles(paths: string[]) {
  return pMap(paths, (path) => unlinkWithRetry(path).catch((err) => console.error('Failed to delete', path, err)), { concurrency: 5 });
}

export async function maybeMkDeepOutDir({ outputDir, fileOutPath }: { outputDir: string, fileOutPath: string }) {
  // cutFileNames might contain slashes and therefore might have a subdir(tree) that we need to mkdir
  // https://github.com/mifi/lossless-cut/issues/1532
  const actualOutputDir = dirname(fileOutPath);
  if (actualOutputDir !== outputDir) await mkdir(actualOutputDir, { recursive: true });
}

interface PreparedTextOverlayAsset {
  overlayId: string,
  imagePath: string,
  x: number,
  y: number,
  start: number,
  end: number,
}

async function prepareTextOverlayAssets({
  overlayClips,
  videoWidth,
  videoHeight,
  rotation,
  frameRatio,
}: {
  overlayClips: OverlayClip[],
  videoWidth: number,
  videoHeight: number,
  rotation: number | undefined,
  /** The clips' crop ratio: the texts sit on the exported picture, the shape's size when there is one. */
  frameRatio?: number | undefined,
}) {
  const shown = getRotatedVideoDimensions({ width: videoWidth, height: videoHeight, rotation });
  const rotatedVideoDimensions = frameRatio != null && Math.abs(frameRatio - 1) > 1e-6 ? getCropOutputSize(frameRatio, shown.width, shown.height) : shown;
  const written: string[] = [];
  const texts = overlayClips.filter((clip): clip is TextOverlayClip => clip.type === 'text');
  const assets = await pMap(texts, async (overlayClip, index) => {
    const width = Math.max(8, Math.round(rotatedVideoDimensions.width * overlayClip.box.width));
    const imageData = await renderTextOverlayPng({ text: overlayClip.text, width, fontSize: getOverlayFontSize(overlayClip) * rotatedVideoDimensions.height, style: overlayClip });
    // In ClipPress's temporary folder, so nothing appears next to the export while it runs (#51).
    const imagePath = join(getTempWorkDir(), `text-overlay-${nanoid()}-${index}.png`);
    try {
      await writeFile(imagePath, imageData, { flag: 'wx' });
    } catch (err) {
      // A partly written image, and the ones before it: the export that would remove them never starts.
      await tryDeleteFiles([imagePath, ...written]);
      throw err;
    }
    written.push(imagePath);
    return {
      overlayId: overlayClip.overlayId,
      imagePath,
      x: Math.max(0, Math.round(rotatedVideoDimensions.width * overlayClip.box.x)),
      y: Math.max(0, Math.round(rotatedVideoDimensions.height * overlayClip.box.y)),
      start: overlayClip.start,
      end: overlayClip.end,
    } satisfies PreparedTextOverlayAsset;
  }, { concurrency: 1 });

  return { assets, rotatedVideoDimensions, magnifyAssets: getMagnifyAssets(overlayClips, rotatedVideoDimensions) };
}

/** Clips exported as sound files made at once. */
const soundFilesAtOnce = 3;

async function pickRegularExportH264(signal: AbortSignal | undefined) {
  const capabilities = await waitUntilAborted(getSizeLimitedEncoderCapabilities(), signal);
  const gpu = pickGpuEncoder(capabilities, 'h264');
  return gpu == null ? undefined : { ...gpu, basic: capabilities.basicSettingsOnly?.includes(gpu.capability) === true };
}

/** After a failed encode: the same encoder's basic settings first (an older card or driver may need them), then the next one. */
async function getNextRegularExportH264(failed: NonNullable<Awaited<ReturnType<typeof pickRegularExportH264>>>, error: unknown, signal: AbortSignal | undefined) {
  console.warn(`${failed.encoder} failed; continuing on the next encoder`, error);
  if (failed.basic) markGpuEncoderFailed(failed.encoder);
  else markGpuEncoderBasicOnly(failed.encoder);
  return pickRegularExportH264(signal);
}

function buildTextOverlayFilterGraph({
  videoInputLabel,
  imageInputStartIndex,
  overlayAssets,
  magnifyAssets,
  segmentStart,
  segmentEnd,
  outputPlaybackRate,
  cropFilter,
  framesFilter,
}: {
  videoInputLabel: string,
  imageInputStartIndex: number,
  overlayAssets: PreparedTextOverlayAsset[],
  /** Magnifies (Beta 7), drawn under the texts. */
  magnifyAssets: readonly MagnifyAsset[],
  segmentStart: number,
  segmentEnd: number,
  outputPlaybackRate: number,
  cropFilter: string | undefined,
  /** Right after `setpts`: the frames kept (`getGpuFramesFilter` or `getFrameDropFilter`). */
  framesFilter: string | undefined,
}) {
  const graph: string[] = [];
  const baseFilters = [getVideoTimingFilter(outputPlaybackRate), framesFilter, cropFilter].filter(Boolean);
  let currentLabel = '[video0]';
  graph.push(`${videoInputLabel}${baseFilters.length > 0 ? baseFilters.join(',') : 'null'}${currentLabel}`);

  const overlappingAssets = overlayAssets.filter((overlayAsset) => overlayAsset.start < segmentEnd && overlayAsset.end > segmentStart);
  const textSteps = overlappingAssets.map((overlayAsset, index) => (inputLabel: string, outputLabel: string) => {
    const overlapWindow = getRelativeSegmentOverlapWindow({
      overlayStart: overlayAsset.start,
      overlayEnd: overlayAsset.end,
      segmentStart,
      segmentEnd,
      outputPlaybackRate,
    });
    invariant(overlapWindow != null);
    return [`${inputLabel}[${imageInputStartIndex + index}:v]overlay=${overlayAsset.x}:${overlayAsset.y}:enable='between(t,${overlapWindow.start.toFixed(5)},${overlapWindow.end.toFixed(5)})'${outputLabel}`];
  });
  const magnifySteps = buildMagnifySteps(magnifyAssets, getSegmentMagnifyWindows(magnifyAssets, segmentStart, segmentEnd, outputPlaybackRate), 'magnify');
  const chained = chainSteps([...magnifySteps, ...textSteps], currentLabel, '[videoOverlays]', 'overlaid');
  graph.push(...chained.graph);
  currentLabel = chained.outputLabel;

  return { filterGraph: graph.join(';'), videoOutputLabel: currentLabel };
}


function useFfmpegOperations({ filePath, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart, isEncoding, lossyMode, enableOverwriteOutput, outputPlaybackRate, cutFromAdjustmentFrames, cutToAdjustmentFrames, appendLastCommandsLog, encCustomBitrate, appendFfmpegCommandLog, ffmpegHwaccel, exportGpuAcceleration }: {
  filePath: string | undefined,
  treatInputFileModifiedTimeAsStart: boolean,
  treatOutputFileModifiedTimeAsStart: boolean | null | undefined,
  enableOverwriteOutput: boolean,
  isEncoding: boolean,
  lossyMode: LossyMode | undefined,
  outputPlaybackRate: number,
  cutFromAdjustmentFrames: number,
  cutToAdjustmentFrames: number,
  appendLastCommandsLog: (a: string) => void,
  encCustomBitrate: number | undefined,
  appendFfmpegCommandLog: (args: string[]) => void,
  ffmpegHwaccel: FfmpegHwAccel,
  exportGpuAcceleration: boolean,
}) {
  /**
   * ffmpeg is invoked with `-y`, so an output path that resolves to one of its inputs
   * would truncate that file mid-read. The naming layer already refuses to produce such a
   * path; this sits directly on the write calls so no future caller can route around it.
   *
   * `alsoProtect` carries the inputs of the operation itself — a merge reads files that
   * have nothing to do with `filePath`, so the loaded file alone is not the whole story.
   */
  const assertOutPathIsNotSource = useCallback(async (outPath: string, alsoProtect: readonly (string | undefined)[] = []) => {
    await assertOutPathsNotSource({
      outPaths: [outPath],
      protectedPaths: [filePath, ...alsoProtect],
      message: i18n.t('ClipPress will not export onto the file it is reading from. Choose a different output name or folder.'),
    });
  }, [filePath]);

  const shouldSkipExistingFile = useCallback(async (path: string) => {
    const fileExists = await mainApi.pathExists(path);

    // If output file exists, check that it is writable, so we can inform user if it's not (or else ffmpeg will fail with "Permission denied")
    // this seems to sometimes happen on Windows, not sure why.
    if (fileExists) {
      try {
        await access(path, W_OK);
      } catch {
        throw new OutputNotWritableError();
      }
    }
    const shouldSkip = !enableOverwriteOutput && fileExists;
    if (shouldSkip) console.log('Not overwriting existing file', path);
    return shouldSkip;
  }, [enableOverwriteOutput]);

  const getOutputPlaybackRateArgs = useCallback(() => (outputPlaybackRate !== 1 ? ['-itsscale', String(1 / outputPlaybackRate)] : []), [outputPlaybackRate]);

  const concatFiles = useCallback(async ({ paths, outDir, outPath, metadataFromPath, includeAllStreams, streams, outFormat, ffmpegExperimental, onProgress = () => undefined, preserveMovData, movFastStart, chapters, preserveMetadataOnMerge, videoTimebase, signal, partDurations }: {
    paths: string[],
    /** The paths' lengths in seconds, where they're known (as planned is good enough). */
    partDurations?: readonly (number | undefined)[] | undefined,
    outDir: string | undefined,
    outPath: string,
    metadataFromPath: string,
    includeAllStreams: boolean,
    streams: FFprobeStream[],
    outFormat?: string | undefined,
    ffmpegExperimental: boolean,
    onProgress?: (a: number) => void,
    preserveMovData: boolean,
    movFastStart: boolean,
    chapters: Chapter[] | undefined,
    preserveMetadataOnMerge: boolean,
    videoTimebase?: number | undefined,
    /** Cancel: stops the join (the probes before it can't be stopped). */
    signal?: AbortSignal | undefined,
  }) => {
    // Innermost guard for every merge: batch concat, auto-concat of exported segments and
    // the size-limited merge all end up here, and only here is the full input list known.
    await assertOutPathIsNotSource(outPath, [...paths, metadataFromPath]);

    if (await shouldSkipExistingFile(outPath)) {
      onProgress(1);
      return { haveExcludedStreams: false, created: false };
    }

    console.log('Merging files', { paths }, 'to', outPath);

    // Only for the progress bar, unless the joined file's date counts its length (one of the two date settings alone):
    // then as the files say. Read side by side, not one after another before the join can start.
    const isLengthInDate = treatOutputFileModifiedTimeAsStart != null && treatInputFileModifiedTimeAsStart !== treatOutputFileModifiedTimeAsStart;
    const durations = await pMap(paths, async (path, index) => (isLengthInDate ? undefined : partDurations?.[index]) ?? (await getDuration(path)) ?? 0, { concurrency: 4 });
    const totalDuration = sum(durations);

    let chaptersPath: string | undefined;
    if (chapters) {
      const chaptersWithNames = chapters.map((chapter, i) => ({ ...chapter, name: chapter.name || `Chapter ${i + 1}` }));
      invariant(outDir != null);
      chaptersPath = await writeChaptersFfmetadata(outDir, chaptersWithNames);
    }

    const partialPath = getPartialPath(outPath);
    try {
      let inputArgs: string[] = [];
      let inputIndex = 0;

      // Keep track of input index to be used later
      // eslint-disable-next-line no-inner-declarations
      function addInput(args: string[]) {
        inputArgs = [...inputArgs, ...args];
        const retIndex = inputIndex;
        inputIndex += 1;
        return retIndex;
      }

      // concat list - always first
      addInput([
        // https://blog.yo1.dog/fix-for-ffmpeg-protocol-not-on-whitelist-error-for-urls/
        '-f', 'concat', '-safe', '0', '-protocol_whitelist', 'file,pipe,fd',
        '-i', '-',
      ]);

      let metadataSourceIndex: number | undefined;
      if (preserveMetadataOnMerge) {
        // If preserve metadata, add the first file (we will get metadata from this input)
        metadataSourceIndex = addInput(['-i', metadataFromPath]);
      }

      let chaptersInputIndex: number | undefined;
      if (chaptersPath) {
        // if chapters, add chapters source file
        chaptersInputIndex = addInput(getChaptersInputArgs(chaptersPath));
      }

      const { streamIdsToCopy, excludedStreamIds } = getStreamIdsToCopy({ streams, includeAllStreams });
      const mapStreamsArgs = getMapStreamsArgs({
        allFilesMeta: { [metadataFromPath]: { streams } },
        copyFileStreams: [{ path: metadataFromPath, streamIds: streamIdsToCopy }],
        outFormat,
        manuallyCopyDisposition: true,
        needFlac: true, // https://github.com/mifi/lossless-cut/issues/2636
      });

      // Keep this similar to losslessCutSingle()
      const ffmpegArgs = [
        '-hide_banner',
        // No progress if we set loglevel warning :(
        // '-loglevel', 'warning',

        ...inputArgs,

        ...mapStreamsArgs,

        // -map_metadata 0 with concat demuxer doesn't transfer metadata from the concat'ed file input (index 0) when merging.
        // So we use the first file file (index 1) for metadata
        // Can only do this if allStreams (-map 0) is set
        ...(metadataSourceIndex != null ? ['-map_metadata', String(metadataSourceIndex)] : []),

        ...(chaptersInputIndex != null ? ['-map_chapters', String(chaptersInputIndex)] : []),

        ...getMovFlags({ preserveMovData, movFastStart }),
        ...getMatroskaFlags(),

        // See https://github.com/mifi/lossless-cut/issues/170
        '-ignore_unknown',

        ...getExperimentalArgs(ffmpegExperimental),

        ...getVideoTimescaleArgs(videoTimebase),

        ...(outFormat ? ['-f', outFormat] : []),
        '-y', partialPath,
      ];

      // https://superuser.com/questions/787064/filename-quoting-in-ffmpeg-concat
      // Must add "file:" or we get "Impossible to open 'pipe:xyz.mp4'" on newer ffmpeg versions
      // https://superuser.com/questions/718027/ffmpeg-concat-doesnt-work-with-absolute-path
      const concatTxt = paths.map((file) => `file 'file:${resolve(file).replaceAll('\'', String.raw`'\''`)}'`).join('\n');

      const ffmpegCommandLine = getFfCommandLine('ffmpeg', ffmpegArgs);

      const fullCommandLine = `echo -e "${concatTxt.replaceAll('\n', String.raw`\n`)}" | ${ffmpegCommandLine}`;
      console.log(fullCommandLine);
      appendLastCommandsLog(fullCommandLine);

      const result = await runFfmpegConcat({ ffmpegArgs, concatTxt, totalDuration, onProgress, signal });
      logStdoutStderr(result);
      await moveExportWithRetry(partialPath, outPath, enableOverwriteOutput);

      await transferTimestamps({ inPath: metadataFromPath, outPath, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart, duration: totalDuration });
      onProgress(1);

      return { haveExcludedStreams: excludedStreamIds.length > 0, created: true };
    } finally {
      await removePartial(partialPath);
      if (chaptersPath) await tryDeleteFiles([chaptersPath]);
    }
  }, [appendLastCommandsLog, assertOutPathIsNotSource, enableOverwriteOutput, shouldSkipExistingFile, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  const losslessCutSingle = useCallback(async ({
    keyframeCut: ssBeforeInput, avoidNegativeTs, copyFileStreams, cutFrom, cutTo, chaptersPath, onProgress, outPath,
    fileDuration, rotation, allFilesMeta, outFormat, shortestFlag, ffmpegExperimental, preserveMetadata, preserveMovData, preserveChapters, movFastStart, customTagsByFile, paramsByStreamId, videoTimebase, detectedFps, clipVolume, forceAudioEncode, readStart = false, signal,
  }: {
    keyframeCut: boolean,
    avoidNegativeTs: AvoidNegativeTs | undefined,
    copyFileStreams: CopyfileStreams,
    cutFrom: number,
    cutTo: number,
    chaptersPath: string | undefined,
    onProgress: (p: number) => void,
    outPath: string,
    fileDuration: number | undefined,
    rotation: number | undefined,
    allFilesMeta: AllFilesMeta,
    outFormat: string,
    shortestFlag: boolean,
    ffmpegExperimental: boolean,
    preserveMetadata: PreserveMetadata,
    preserveMovData: boolean,
    preserveChapters: boolean,
    movFastStart: boolean,
    customTagsByFile: CustomTagsByFile,
    paramsByStreamId: ParamsByStreamId,
    videoTimebase?: number | undefined,
    detectedFps?: number,
    clipVolume?: ClipVolume | undefined,
    forceAudioEncode?: boolean | undefined,
    /** Resolve with how long before `cutFrom` the file's first picture is: a keyframe cut starts at the keyframe before. */
    readStart?: boolean | undefined,
    signal: AbortSignal | undefined,
  }) => {
    const frameDuration = getFrameDuration(detectedFps);
    await assertOutPathIsNotSource(outPath, copyFileStreams.map((source) => source.path));
    const partialPath = getPartialPath(outPath);

    const cuttingStart = isCuttingStart(cutFrom);
    const cutFromWithAdjustment = cutFrom + cutFromAdjustmentFrames * frameDuration;
    const cutToWithAdjustment = cutTo + cutToAdjustmentFrames * frameDuration;
    const cuttingEnd = isCuttingEnd(cutTo, fileDuration);
    const areWeCutting = cuttingStart || cuttingEnd;
    if (areWeCutting) console.log('Cutting from', cuttingStart ? `${cutFrom} (${cutFromWithAdjustment} adjusted ${cutFromAdjustmentFrames} frames)` : 'start', 'to', cuttingEnd ? `${cutTo} (adjusted ${cutToAdjustmentFrames} frames)` : 'end');

    let cutDuration = cutToWithAdjustment - cutFromWithAdjustment;
    if (detectedFps != null) cutDuration = Math.max(cutDuration, frameDuration); // ensure at least one frame duration

    const copyFileStreamsFiltered = copyFileStreams.filter(({ streamIds }) => streamIds.length > 0);

    // Undo ffmpeg's earlier seek for Matroska with B-frames, so the cut doesn't start one keyframe too early (#1216)
    // `-itsoffset` keeps the output's zero point (and so `-t`) at the original cut start. Only for a single input with `-ss` before `-i`.
    const singleInputMeta = copyFileStreamsFiltered.length === 1 ? allFilesMeta[copyFileStreamsFiltered[0]!.path] : undefined;
    const seekCompensation = ssBeforeInput && cuttingStart && singleInputMeta != null
      ? getKeyframeCutSeekCompensation({ formatName: singleInputMeta.format.format_name, streams: singleInputMeta.streams, cutFrom: cutFromWithAdjustment })
      : 0;

    // Don't cut if no need: https://github.com/mifi/lossless-cut/issues/50
    const cutFromArgs = cuttingStart ? ['-ss', formatFfmpegNumber(cutFromWithAdjustment + seekCompensation)] : [];
    const seekCompensationArgs = seekCompensation > 0 ? ['-itsoffset', formatFfmpegNumber(seekCompensation)] : [];
    const cutToArgs = cuttingEnd ? ['-t', formatFfmpegNumber(cutDuration)] : [];

    // remove -avoid_negative_ts make_zero when not cutting start (no -ss), or else some videos get blank first frame in QuickLook
    // note: `make_zero`/`make_non_negative` get downgraded to `auto` when copying a cover art stream, or else the
    // output gets the segment's end time as its duration, see https://github.com/mifi/lossless-cut/issues/3009
    const effectiveAvoidNegativeTs = getEffectiveAvoidNegativeTs({ avoidNegativeTs, allFilesMeta, copyFileStreams: copyFileStreamsFiltered });
    const avoidNegativeTsArgs = cuttingStart && effectiveAvoidNegativeTs && ssBeforeInput ? ['-avoid_negative_ts', String(effectiveAvoidNegativeTs)] : [];

    // If cutting multiple files, `-ss` must be before `-i`, regardless of `ssBeforeInput` choice
    // and it seems that `-t` must be after `-i` #896
    const inputFilesArgs = copyFileStreamsFiltered.length > 1
      ? flatMap(copyFileStreamsFiltered, ({ streamIds, path }) => {
        // don't seek cover art or images attached by users, it loses them, see https://github.com/mifi/lossless-cut/issues/2884
        // `-t` stays: it applies to the next input or, after the last one, to the output
        if (streamIds.length === 1 && paramsByStreamId.get(path)?.get(streamIds[0]!)?.disposition === attachedPicDisposition) {
          return ['-i', path, ...cutToArgs];
        }

        return [...cutFromArgs, '-i', path, ...cutToArgs];
      })
      : [
        ...(ssBeforeInput ? [...cutFromArgs, ...seekCompensationArgs] : []),
        '-i', copyFileStreamsFiltered[0]!.path,
        ...(!ssBeforeInput ? cutFromArgs : []),
        ...cutToArgs,
      ];

    const chaptersInputIndex = copyFileStreamsFiltered.length;

    const rotationArgs = rotation !== undefined ? ['-display_rotation:v:0', String(360 - rotation)] : [];

    // This function tries to calculate the output stream index needed for -metadata:s:x and -disposition:x arguments
    // It is based on the assumption that copyFileStreamsFiltered contains the order of the input files (and their respective streams orders) sent to ffmpeg, to hopefully calculate the same output stream index values that ffmpeg does internally.
    // It also takes into account previously added files that have been removed and disabled streams.
    function mapInputStreamIndexToOutputIndex(inputFilePath: string, inputFileStreamIndex: number) {
      let streamCount = 0;
      // Count copied streams of all files until this input file
      const foundFile = copyFileStreamsFiltered.find(({ path: path2, streamIds }) => {
        if (path2 === inputFilePath) return true;
        streamCount += streamIds.length;
        return false;
      });
      if (!foundFile) return undefined; // Could happen if a tag has been edited on an external file, then the file was removed

      // Then add the index of the current stream index to the count
      const copiedStreamIndex = foundFile.streamIds.indexOf(inputFileStreamIndex);
      if (copiedStreamIndex === -1) return undefined; // Could happen if a tag has been edited on a stream, but the stream is disabled
      return streamCount + copiedStreamIndex;
    }

    invariant(filePath != null);

    const customTagsArgs = [
      // Main file metadata:
      ...flatMap(Object.entries(customTagsByFile[filePath] || []), ([key, value]) => ['-metadata', `${key}=${value}`]),
    ];

    const mapStreamsArgs = getMapStreamsArgs({
      copyFileStreams: copyFileStreamsFiltered,
      allFilesMeta,
      outFormat,
      needFlac: areWeCutting,
      getAudioArgs: ({ path, streamIndex, outputIndex }) => getClipAudioArgs({
        trackGainDb: paramsByStreamId.get(path)?.get(streamIndex)?.audioGainDb, clipVolume, forceEncode: forceAudioEncode, outFormat, outputIndex,
      }),
    });

    const customParamsArgs = (() => {
      const ret: string[] = [];
      for (const [fileId, fileParams] of paramsByStreamId.entries()) {
        for (const [streamId, streamParams] of fileParams.entries()) {
          const outputIndex = mapInputStreamIndexToOutputIndex(fileId, streamId);
          if (outputIndex != null) {
            const { disposition } = streamParams;
            if (disposition != null) {
              // "0" means delete the disposition for this stream
              const dispositionArg = disposition === deleteDispositionValue ? '0' : disposition;
              ret.push(`-disposition:${outputIndex}`, String(dispositionArg));
            }

            const bitstreamFilters: string[] = [];
            if (streamParams.bsfH264Mp4toannexb) bitstreamFilters.push('h264_mp4toannexb');
            if (streamParams.bsfHevcMp4toannexb) bitstreamFilters.push('hevc_mp4toannexb');
            if (streamParams.bsfHevcAudInsert) bitstreamFilters.push('hevc_metadata=aud=insert');

            if (bitstreamFilters.length > 0) {
              ret.push(`-bsf:${outputIndex}`, bitstreamFilters.join(','));
            }

            if (streamParams.tag != null) {
              ret.push(`-tag:${outputIndex}`, streamParams.tag);
            }

            // custom stream metadata tags
            const { customTags } = streamParams;
            if (customTags != null) {
              for (const [tag, value] of Object.entries(customTags)) {
                ret.push(`-metadata:s:${outputIndex}`, `${tag}=${value}`);
              }
            }
          }
        }
      }
      return ret;
    })();

    function getPreserveMetadata() {
      if (preserveMetadata === 'default') return ['-map_metadata', '0']; // todo isn't this ffmpeg default and can be omitted? https://stackoverflow.com/a/67508734/6519037
      if (preserveMetadata === 'none') return ['-map_metadata', '-1'];
      if (preserveMetadata === 'nonglobal') return ['-map_metadata:g', '-1']; // https://superuser.com/a/1546267/658247
      return [];
    }

    function getPreserveChapters() {
      if (chaptersPath) return ['-map_chapters', String(chaptersInputIndex)];
      // todo should preserve chapters be hardcoded (and disabled in UI) when segmentsToChaptersOnly mode is enabled?
      if (!preserveChapters) return ['-map_chapters', '-1']; // https://github.com/mifi/lossless-cut/issues/2176
      return []; // default: includes chapters from input
    }

    const ffmpegArgs = [
      '-hide_banner',
      // No progress if we set loglevel warning :(
      // '-loglevel', 'warning',

      ...getOutputPlaybackRateArgs(),

      ...rotationArgs,

      ...inputFilesArgs,
      ...getChaptersInputArgs(chaptersPath),

      ...avoidNegativeTsArgs,

      ...mapStreamsArgs,

      ...getPreserveMetadata(),

      ...getPreserveChapters(),

      ...(shortestFlag ? ['-shortest'] : []),

      ...getMovFlags({ preserveMovData, movFastStart }),
      ...getMatroskaFlags(),

      ...customTagsArgs,

      ...customParamsArgs,

      // See https://github.com/mifi/lossless-cut/issues/170
      '-ignore_unknown',

      ...getExperimentalArgs(ffmpegExperimental),

      ...getVideoTimescaleArgs(videoTimebase),

      '-f', outFormat, '-y', partialPath,
    ];

    const readStartsEarlyBy = async () => {
      if (!readStart || !cuttingStart || !(ssBeforeInput || copyFileStreamsFiltered.length > 1)) return undefined;
      const sources = copyFileStreamsFiltered.flatMap(({ path, streamIds }) => streamIds.flatMap((id) => (allFilesMeta[path]?.streams ?? []).filter(({ index }) => index === id).map((stream) => ({ path, stream }))));
      const source = sources.find(({ stream }) => getRealVideoStreams([stream]).length > 0) ?? sources.find(({ stream }) => stream.codec_type === 'audio');
      if (source == null) return undefined;
      const firstAt = await readFirstCopiedPacketTime({ inputArgs: [...getOutputPlaybackRateArgs(), ...cutFromArgs, ...seekCompensationArgs, '-i', source.path], streamIndex: source.stream.index, signal });
      return firstAt != null ? cutFrom - cutFromWithAdjustment - firstAt : undefined;
    };

    appendFfmpegCommandLog(ffmpegArgs);
    let startsEarlyBy: number | undefined;
    // Beside the cut, so it takes no time of its own. Its error counts only once the cut isn't writing any more.
    const startRead = readStartsEarlyBy();
    startRead.catch(() => undefined);
    try {
      const result = await runFfmpegWithProgress({ ffmpegArgs, duration: cutDuration, onProgress, signal });
      logStdoutStderr(result);
      startsEarlyBy = await startRead;
      await moveExportWithRetry(partialPath, outPath, enableOverwriteOutput);
    } finally {
      await removePartial(partialPath);
    }

    await transferTimestamps({ inPath: filePath, outPath, cutFrom, cutTo, treatInputFileModifiedTimeAsStart, duration: isDurationValid(fileDuration) ? fileDuration : undefined, treatOutputFileModifiedTimeAsStart });
    return { startsEarlyBy };
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, cutFromAdjustmentFrames, cutToAdjustmentFrames, enableOverwriteOutput, filePath, getOutputPlaybackRateArgs, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  const cutMultipleWithTextOverlays = useCallback(async ({
    outputDir,
    segments: segmentsIn,
    cutFileNames,
    fileDuration,
    sourceRotation,
    rotation,
    copyFileStreams,
    allFilesMeta,
    outFormat,
    ffmpegExperimental,
    preserveMetadata,
    preserveMovData,
    preserveChapters,
    movFastStart,
    customTagsByFile,
    paramsByStreamId,
    chapters,
    overlayClips,
    videoStreamIndex,
    videoFormat,
    sourceFps,
    videoWidth,
    videoHeight,
    encodeAllAudio,
    onProgress: onTotalProgress,
    signal,
    onClipWritten,
  }: {
    outputDir: string,
    segments: SegmentToExport[],
    cutFileNames: string[],
    fileDuration: number | undefined,
    /** How the recording's picture is turned as it shows; `rotation` only when it was changed here: FFmpeg turns (and flips) it as the file says by itself. */
    sourceRotation: number | undefined,
    rotation: number | undefined,
    copyFileStreams: CopyfileStreams,
    allFilesMeta: AllFilesMeta,
    outFormat: string | undefined,
    ffmpegExperimental: boolean,
    preserveMetadata: PreserveMetadata,
    preserveMovData: boolean,
    preserveChapters: boolean,
    movFastStart: boolean,
    customTagsByFile: CustomTagsByFile,
    paramsByStreamId: ParamsByStreamId,
    chapters: Chapter[] | undefined,
    overlayClips: OverlayClip[],
    videoStreamIndex: number,
    /** The picture's codec and pixel format: whether its frames can stay on the GPU. */
    videoFormat: Pick<FFprobeStream, 'codec_name' | 'pix_fmt' | 'side_data_list'>,
    /** The picture's frame rate, if known: the export keeps it (MP4/MOV), so a clip's unkept frames can go early. */
    sourceFps: number | undefined,
    videoWidth: number,
    videoHeight: number,
    /** For merges: encode every clip's sound, so the pieces match and none brings cut-off sound along (#53). */
    encodeAllAudio: boolean,
    onProgress: (progress: number) => void,
    /** Cancel: stops the clips being made, and none starts after them. */
    signal: AbortSignal,
    /** Each clip file this call wrote, as it's put in place (not one it skipped). */
    onClipWritten?: ((path: string, index: number) => void) | undefined,
  }) => {
    invariant(filePath != null);
    invariant(outFormat != null);

    const segments = getGuaranteedSegments(segmentsIn, fileDuration);
    const chaptersPath = await writeChaptersFfmetadata(outputDir, chapters);
    const onSingleProgress = createClipsProgress({ count: segments.length, onProgress: onTotalProgress });

    try {
      const { assets: preparedOverlayAssets, magnifyAssets } = await prepareTextOverlayAssets({
        overlayClips,
        videoWidth,
        videoHeight,
        rotation: sourceRotation,
        frameRatio: getSegmentsCropRatio(segments),
      });

      try {
        const copyFileStreamsFiltered = copyFileStreams.filter(({ streamIds }) => streamIds.length > 0);
        const mainInputFileIndex = copyFileStreamsFiltered.findIndex(({ path }) => path === filePath);
        if (mainInputFileIndex === -1) throw new UserFacingError(i18n.t('Text export requires the main video track to stay enabled.'));

        const auxiliaryCopyStreams = copyFileStreamsFiltered
          .map(({ path, streamIds }) => ({
            path,
            streamIds: streamIds.filter((streamId) => {
              const stream = allFilesMeta[path]?.streams.find((stream2) => stream2.index === streamId);
              return stream != null && stream.codec_type !== 'video';
            }),
          }))
          .filter(({ streamIds }) => streamIds.length > 0);

        const mapInputStreamIndexToOutputIndex = (inputFilePath: string, inputFileStreamIndex: number) => {
          let streamCount = 1;
          const foundFile = auxiliaryCopyStreams.find(({ path, streamIds }) => {
            if (path === inputFilePath) return true;
            streamCount += streamIds.length;
            return false;
          });
          if (foundFile == null) return undefined;
          const copiedStreamIndex = foundFile.streamIds.indexOf(inputFileStreamIndex);
          if (copiedStreamIndex === -1) return undefined;
          return streamCount + copiedStreamIndex;
        };

        const customTagsArgs = [
          ...flatMap(Object.entries(customTagsByFile[filePath] || []), ([key, value]) => ['-metadata', `${key}=${value}`]),
        ];

        const customParamsArgs = (() => {
          const ret: string[] = [];
          for (const [fileId, fileParams] of paramsByStreamId.entries()) {
            for (const [streamId, streamParams] of fileParams.entries()) {
              const outputIndex = mapInputStreamIndexToOutputIndex(fileId, streamId);
              if (outputIndex != null) {
                if (streamParams.disposition != null) {
                  const dispositionArg = streamParams.disposition === deleteDispositionValue ? '0' : streamParams.disposition;
                  ret.push(`-disposition:${outputIndex}`, String(dispositionArg));
                }

                if (streamParams.tag != null) {
                  ret.push(`-tag:${outputIndex}`, streamParams.tag);
                }

                if (streamParams.customTags != null) {
                  for (const [tag, value] of Object.entries(streamParams.customTags)) {
                    ret.push(`-metadata:s:${outputIndex}`, `${tag}=${value}`);
                  }
                }
              }
            }
          }
          return ret;
        })();

        const getPreserveMetadataArgs = () => {
          if (preserveMetadata === 'default') return ['-map_metadata', String(mainInputFileIndex)];
          if (preserveMetadata === 'none') return ['-map_metadata', '-1'];
          if (preserveMetadata === 'nonglobal') return ['-map_metadata:g', '-1'];
          return [];
        };

        // Re-encode on the GPU's H.264 encoder when there is one; see runWithGpuFallbacks for recovery.
        // Not above 4096 on a side, which no GPU's H.264 encoder takes (the CPU's does).
        const fitsGpuH264 = (videoWidth ?? 0) <= maxGpuH264Side && (videoHeight ?? 0) <= maxGpuH264Side;
        let gpuH264 = exportGpuAcceleration && fitsGpuH264 ? await pickRegularExportH264(signal) : undefined;
        // Asked for each clip: the one before may have found that the GPU can't decode this recording.
        const canDecodeOnGpu = () => canUseHardwareDecode({ videoStream: videoFormat, enabled: exportGpuAcceleration, inputCount: 1, width: videoWidth, height: videoHeight });
        // MP4 and MOV play at a constant frame rate, so a sped-up clip keeps only one frame in `rate`: those are picked
        // right after its speed (on the GPU when they can stay there, as Fit a file size does), and the crop, text and
        // the copy off the GPU skip the rest. Matroska keeps every frame (a variable frame rate), so it's left as it is.
        const constantFrameRate = outFormat === 'mp4' || outFormat === 'mov';

        const makeClip = async (index: number, sideBySide: boolean, clipSignal: AbortSignal) => {
          clipSignal.throwIfAborted();
          const segment: SegmentToExport = segments[index]!;
          const { start, end } = segment;
          const segmentRate = getSegmentPlaybackRate(segment, outputPlaybackRate);
          const finalOutPath = join(outputDir, cutFileNames[index]!);
          await assertOutPathIsNotSource(finalOutPath, copyFileStreams.map((source) => source.path));
          if (await shouldSkipExistingFile(finalOutPath)) {
            onSingleProgress(index, 1);
            return { path: finalOutPath, created: false, onGpu: false };
          }

          await maybeMkDeepOutDir({ outputDir, fileOutPath: finalOutPath });
          const partialPath = getPartialPath(finalOutPath);

          const segmentDuration = getSegmentOutputDuration(segment, outputPlaybackRate);
          const getMediaInputArgs = (useHardwareDecode: boolean, keepFramesOnGpu: boolean) => flatMap(copyFileStreamsFiltered, ({ path }) => [
            ...getHardwareDecodeArgs(useHardwareDecode && path === filePath, keepFramesOnGpu && path === filePath),
            '-ss', start.toFixed(5), '-t', (end - start).toFixed(5), ...getSizeLimitedRotationArgs(rotation), '-i', path,
          ]);

          const segmentOverlayAssets = preparedOverlayAssets.filter((overlayAsset) => overlayAsset.start < end && overlayAsset.end > start);
          const overlayInputArgs = buildOverlayImageInputArgs(segmentOverlayAssets.map(({ imagePath }) => imagePath));
          const chaptersInputIndex = copyFileStreamsFiltered.length + segmentOverlayAssets.length;
          const cropFilter = (() => {
            const dimensions = getRotatedVideoDimensions({ width: videoWidth, height: videoHeight, rotation: sourceRotation });
            return getSegmentCropFilter(segment, dimensions.width, dimensions.height);
          })();
          const getFilterGraph = (gpuFramesFormat: string | undefined) => buildTextOverlayFilterGraph({
            videoInputLabel: `[${mainInputFileIndex}:${videoStreamIndex}]`,
            imageInputStartIndex: copyFileStreamsFiltered.length,
            overlayAssets: segmentOverlayAssets,
            magnifyAssets,
            segmentStart: start,
            segmentEnd: end,
            outputPlaybackRate: segmentRate,
            cropFilter,
            framesFilter: gpuFramesFormat != null
              ? getGpuFramesFilter({ rate: segmentRate, downloadFormat: gpuFramesFormat, outputFps: undefined })
              : (constantFrameRate ? getFrameDropFilter({ rate: segmentRate, outputFps: undefined, duration: segmentDuration, keptFps: sourceFps }) : undefined),
          });
          const getGpuFramesFormat = (useHardwareDecode: boolean) => (useHardwareDecode && constantFrameRate
            ? getKeptGpuFramesFormat({ videoStream: videoFormat, clips: [{ rate: segmentRate, duration: segmentDuration }], rotation: sourceRotation, lowestFps: sourceFps })
            : undefined);

          const mapStreamsArgs = getMapStreamsArgs({
            startIndex: 1,
            copyFileStreams: auxiliaryCopyStreams,
            allFilesMeta,
            outFormat,
            needFlac: true,
            getAudioArgs: ({ path, streamIndex, outputIndex }) => {
              const audioGainDb = combineAudioGain(paramsByStreamId.get(path)?.get(streamIndex)?.audioGainDb, segment);
              // A sound that stops before the clip ends (an added sound, a recording whose sound cut out) is padded with
              // silence to the clip's length; copied, it would bring in sound from before the clip.
              const fileMeta = allFilesMeta[path];
              const stream = fileMeta?.streams.find((candidate) => candidate.index === streamIndex);
              const pad = stream == null || !streamReachesTime({ stream, format: fileMeta?.format, end });
              if (segmentRate === 1 && isNeutralAudioGain(audioGainDb) && !encodeAllAudio && !pad) return undefined;
              const audioFilters = [
                // Padded: a sound that starts late in the clip keeps its silence before it (as the mix does).
                pad ? 'aresample=async=1:first_pts=0' : 'asetpts=PTS-STARTPTS', getAudioTempoFilter(segmentRate),
                !isNeutralAudioGain(audioGainDb) ? getVolumeFilter(audioGainDb) : '',
                pad ? 'apad' : '',
              ].filter(Boolean);
              return [`-filter:${outputIndex}`, audioFilters.join(','), ...getAdjustedAudioEncodeArgs({ outFormat, outputIndex })];
            },
          });

          const getFfmpegArgs = (useHardwareDecode: boolean, gpuFramesFormat: string | undefined) => {
            const { filterGraph, videoOutputLabel } = getFilterGraph(gpuFramesFormat);
            return [
              '-hide_banner',
              ...getMediaInputArgs(useHardwareDecode, gpuFramesFormat != null),
              ...overlayInputArgs,
              ...(chaptersPath != null ? getChaptersInputArgs(chaptersPath) : []),
              '-filter_complex', filterGraph,
              '-map', videoOutputLabel,
              ...getRegularExportVideoArgs(gpuH264?.encoder, { basic: gpuH264?.basic }),
              ...mapStreamsArgs,
              ...getCopiedSoundStartArgs(outFormat),
              ...customTagsArgs,
              ...customParamsArgs,
              ...getPreserveMetadataArgs(),
              ...(chaptersPath != null ? ['-map_chapters', String(chaptersInputIndex)] : (!preserveChapters ? ['-map_chapters', '-1'] : [])),
              ...getMovFlags({ preserveMovData, movFastStart }),
              ...getMatroskaFlags(),
              '-ignore_unknown',
              ...getExperimentalArgs(ffmpegExperimental),
              // The clip's length alone ends the file (no `-shortest`): a sound shorter than the clip is padded above, and
              // the text pictures are single frames the overlay holds.
              '-t', segmentDuration.toFixed(5),
              '-f', outFormat,
              '-y', partialPath,
            ];
          };

          const encode = async (useHardwareDecode: boolean, gpuFramesFormat: string | undefined) => {
            const ffmpegArgs = getFfmpegArgs(useHardwareDecode, gpuFramesFormat);
            appendFfmpegCommandLog(ffmpegArgs);
            const result = await runFfmpegWithProgress({
              ffmpegArgs,
              duration: segmentDuration,
              onProgress: (progress) => onSingleProgress(index, progress),
              signal: clipSignal,
            });
            logStdoutStderr(result);
          };

          try {
            // Beside others: one try. If it fails, the clip is made again on its own, with every fallback.
            await (sideBySide ? runOnceSideBySide({
              hardwareDecode: canDecodeOnGpu(),
              run: async (useHardwareDecode) => encode(useHardwareDecode, getGpuFramesFormat(useHardwareDecode)),
            }) : runWithGpuFallbacks({
              videoStream: videoFormat,
              hardwareDecode: canDecodeOnGpu(),
              run: async (useHardwareDecode) => runKeepingFramesOnGpu({
                videoStream: videoFormat,
                gpuFramesFormat: getGpuFramesFormat(useHardwareDecode),
                run: async (gpuFramesFormat) => encode(useHardwareDecode, gpuFramesFormat),
              }),
              onGpuEncoderFailed: async (error) => {
                if (gpuH264 == null) return false;
                gpuH264 = await getNextRegularExportH264(gpuH264, error, clipSignal);
                return true;
              },
            }));
            await moveExportWithRetry(partialPath, finalOutPath, enableOverwriteOutput);
            onClipWritten?.(finalOutPath, index);
          } finally {
            await removePartial(partialPath);
          }

          await transferTimestamps({
            inPath: filePath,
            outPath: finalOutPath,
            cutFrom: start,
            cutTo: end,
            duration: fileDuration,
            treatInputFileModifiedTimeAsStart,
            treatOutputFileModifiedTimeAsStart,
          });

          onSingleProgress(index, 1);
          return { path: finalOutPath, created: true, onGpu: gpuH264 != null };
        };

        // One clip, then the rest a few at a time once the GPU is seen to make them, as Fit a file size does.
        const made: (Awaited<ReturnType<typeof makeClip>> | undefined)[] = [];
        await makeClipsAFewAtATime({
          count: segments.length,
          atOnce: gpuClipsAtOnce,
          signal,
          makeClip,
          isProof: ({ onGpu }) => onGpu,
          getProofKey: async () => getSideBySideProofKey({ gpuAcceleration: exportGpuAcceleration, videoStream: { ...videoFormat, width: videoWidth, height: videoHeight }, settings: 'drawn', signal }),
          results: made,
        });
        return made.map((clip) => ({ path: clip!.path, created: clip!.created }));
      } finally {
        await tryDeleteFiles(preparedOverlayAssets.map((overlayAsset) => overlayAsset.imagePath));
      }
    } finally {
      if (chaptersPath != null) await tryDeleteFiles([chaptersPath]);
    }
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, enableOverwriteOutput, exportGpuAcceleration, filePath, outputPlaybackRate, shouldSkipExistingFile, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  /** See planOneRunJoin; undefined also when joining at once would give up the GPU's decoder, which one clip at a time keeps. */
  const planTextJoinInOneRun = useCallback(({ videoStream, ...args }: Omit<Parameters<typeof planOneRunJoin>[0], 'filePath' | 'outputPlaybackRate'> & {
    videoStream: Pick<FFprobeStream, 'codec_name' | 'pix_fmt' | 'width' | 'height' | 'avg_frame_rate'>,
  }) => {
    invariant(filePath != null);
    const decodesOnGpu = (inputCount: number) => canUseHardwareDecode({ videoStream, enabled: exportGpuAcceleration, inputCount, width: videoStream.width, height: videoStream.height });
    if (decodesOnGpu(1) && !decodesOnGpu(args.segments.length)) return undefined;
    return planOneRunJoin({ filePath, videoStream, outputPlaybackRate, ...args });
  }, [exportGpuAcceleration, filePath, outputPlaybackRate]);

  /**
   * Clips with text, speed or zoom joined in one FFmpeg run with the concat filter, as Fit a file size does, instead of
   * each clip encoded on its own and the results joined. Only what planOneRunJoin allows.
   */
  const joinWithTextOverlays = useCallback(async ({ outputDir, outPath, segments: segmentsIn, fileDuration, sourceRotation, rotation, outFormat, ffmpegExperimental, preserveMovData, movFastStart, paramsByStreamId, overlayClips, videoStream, audioStream, sourceFps, onProgress, signal }: {
    outputDir: string,
    outPath: string,
    segments: SegmentToExport[],
    fileDuration: number | undefined,
    /** As for cutMultipleWithTextOverlays. */
    sourceRotation: number | undefined,
    rotation: number | undefined,
    outFormat: string,
    ffmpegExperimental: boolean,
    preserveMovData: boolean,
    movFastStart: boolean,
    paramsByStreamId: ParamsByStreamId,
    overlayClips: OverlayClip[],
    videoStream: Pick<FFprobeStream, 'index' | 'codec_name' | 'pix_fmt' | 'side_data_list'> & { width: number, height: number },
    audioStream: Pick<FFprobeStream, 'index'> | undefined,
    sourceFps: number | undefined,
    onProgress: (progress: number) => void,
    signal?: AbortSignal | undefined,
  }) => {
    invariant(filePath != null);
    const { width, height } = videoStream;
    const segments = getGuaranteedSegments(segmentsIn, fileDuration);
    await assertOutPathIsNotSource(outPath, [filePath]);
    if (await shouldSkipExistingFile(outPath)) {
      onProgress(1);
      return { path: outPath, created: false };
    }

    await maybeMkDeepOutDir({ outputDir, fileOutPath: outPath });
    const { assets: overlayAssets, magnifyAssets } = await prepareTextOverlayAssets({ overlayClips, videoWidth: width, videoHeight: height, rotation: sourceRotation, frameRatio: getSegmentsCropRatio(segments) });
    const partialPath = getPartialPath(outPath);
    try {
      const clips = segments.map((segment: SegmentToExport) => ({ rate: getSegmentPlaybackRate(segment, outputPlaybackRate), duration: getSegmentOutputDuration(segment, outputPlaybackRate) }));
      const joinedDuration = sum(clips.map(({ duration }) => duration));
      // As clip by clip: MP4 and MOV keep only the frames their constant frame rate plays, Matroska keeps every frame.
      const constantFrameRate = outFormat === 'mp4' || outFormat === 'mov';
      const dimensions = getRotatedVideoDimensions({ width, height, rotation: sourceRotation });
      const trackGainDb = audioStream != null ? paramsByStreamId.get(filePath)?.get(audioStream.index)?.audioGainDb : undefined;
      let gpuH264 = exportGpuAcceleration && width <= maxGpuH264Side && height <= maxGpuH264Side ? await pickRegularExportH264(signal) : undefined;
      // One encode, but it's made again when the GPU refuses it.
      const onJoinProgress = createClipsProgress({ count: 1, onProgress });

      await runWithGpuFallbacks({
        videoStream,
        hardwareDecode: canUseHardwareDecode({ videoStream, enabled: exportGpuAcceleration, inputCount: segments.length, width, height }),
        run: async (useHardwareDecode) => runKeepingFramesOnGpu({
          videoStream,
          gpuFramesFormat: useHardwareDecode && constantFrameRate ? getKeptGpuFramesFormat({ videoStream, clips, rotation: sourceRotation, lowestFps: sourceFps }) : undefined,
          run: async (gpuFramesFormat) => {
            const ffmpegArgs = [
              '-hide_banner',
              ...getMergeInputArgs({ filePath, segments, rotation, hardwareDecode: useHardwareDecode, keepFramesOnGpu: gpuFramesFormat != null }),
              ...buildOverlayImageInputArgs(overlayAssets.map(({ imagePath }) => imagePath)),
              '-filter_complex', getConcatFilter({
                segments,
                videoStreamIndex: videoStream.index,
                audioStreamIndex: audioStream?.index,
                videoProfile: { outputWidth: undefined, outputHeight: undefined, outputFps: undefined },
                keptFps: constantFrameRate ? sourceFps : undefined,
                overlayAssets,
                magnifyAssets,
                outputPlaybackRate,
                audioGainDb: trackGainDb,
                videoWidth: dimensions.width,
                videoHeight: dimensions.height,
                gpuFramesFormat,
                mixedAudioTracks: undefined,
                addedFileCount: 0,
                exactClipLengths: true,
              }),
              '-map', '[v]',
              ...getRegularExportVideoArgs(gpuH264?.encoder, { basic: gpuH264?.basic }),
              // The sound keeps its own tags (its language), as it does when each clip is encoded with it.
              ...(audioStream != null ? ['-map', '[a]', ...getAdjustedAudioEncodeArgs({ outFormat, outputIndex: 1 }), '-map_metadata:s:1', `0:s:${audioStream.index}`] : []),
              // A join carries the file's own tags and chapters only when asked to, and then it goes clip by clip.
              '-map_metadata', '-1',
              '-map_chapters', '-1',
              ...getMovFlags({ preserveMovData, movFastStart }),
              ...getMatroskaFlags(),
              '-ignore_unknown',
              ...getExperimentalArgs(ffmpegExperimental),
              // No -t: every clip is already exactly its length, and the join ends with its last clip.
              '-f', outFormat,
              '-y', partialPath,
            ];
            appendFfmpegCommandLog(ffmpegArgs);
            const result = await runFfmpegWithProgress({ ffmpegArgs, duration: joinedDuration, onProgress: (progress) => onJoinProgress(0, progress), signal });
            logStdoutStderr(result);
          },
        }),
        onGpuEncoderFailed: async (error) => {
          if (gpuH264 == null) return false;
          gpuH264 = await getNextRegularExportH264(gpuH264, error, signal);
          return true;
        },
      });
      await moveExportWithRetry(partialPath, outPath, enableOverwriteOutput);
    } finally {
      await removePartial(partialPath);
      await tryDeleteFiles(overlayAssets.map(({ imagePath }) => imagePath));
    }

    await transferTimestamps({
      inPath: filePath,
      outPath,
      cutFrom: segments[0]!.start,
      cutTo: segments[0]!.end,
      duration: fileDuration,
      treatInputFileModifiedTimeAsStart,
      treatOutputFileModifiedTimeAsStart,
    });
    onProgress(1);
    return { path: outPath, created: true };
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, enableOverwriteOutput, exportGpuAcceleration, filePath, outputPlaybackRate, shouldSkipExistingFile, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  /**
   * The simple editor's export with the picture left out: each clip as a sound file. `copy`: its one sound as it is
   * (Original quality, nothing to change); else every kept sound mixed, each at its track's and the clip's volume, at
   * the clip's speed, padded with silence to the clip's length, and encoded with `encodeArgs`.
   */
  const cutSoundOnlyClips = useCallback(async ({ outputDir, segments: segmentsIn, fileDuration, cutFileNames, getTracks, addedAudioFiles, copy, encodeArgs, outFormat, onProgress: onTotalProgress, signal, onClipWritten }: {
    outputDir: string,
    segments: SegmentToExport[],
    fileDuration: number | undefined,
    cutFileNames: string[],
    /** Every kept sound of a clip, with its volume (the track's and the clip's together). */
    getTracks: (segment: SegmentToExport) => MixedAudioTrack[],
    /** The added files whose sounds are kept, as `MixedAudioTrack.added` numbers them. */
    addedAudioFiles: readonly string[],
    copy: boolean,
    encodeArgs: string[],
    outFormat: string,
    onProgress: (progress: number) => void,
    signal?: AbortSignal | undefined,
    onClipWritten?: ((path: string, index: number) => void) | undefined,
  }) => {
    invariant(filePath != null);
    // No clip made: the whole recording, as the other cuts do.
    const segments = getGuaranteedSegments(segmentsIn, fileDuration);
    const onSingleProgress = createClipsProgress({ count: segments.length, onProgress: onTotalProgress });
    const makeClip = async (index: number, clipSignal: AbortSignal) => {
      clipSignal.throwIfAborted();
      const segment: SegmentToExport = segments[index]!;
      const { start, end } = segment;
      const finalOutPath = join(outputDir, cutFileNames[index]!);
      await assertOutPathIsNotSource(finalOutPath, [filePath, ...addedAudioFiles]);
      if (await shouldSkipExistingFile(finalOutPath)) {
        onSingleProgress(index, 1);
        return { path: finalOutPath, created: false };
      }
      await maybeMkDeepOutDir({ outputDir, fileOutPath: finalOutPath });
      const partialPath = getPartialPath(finalOutPath);
      const rate = getSegmentPlaybackRate(segment, outputPlaybackRate);
      const outputDuration = getSegmentOutputDuration(segment, outputPlaybackRate);
      const tracks = getTracks(segment);
      invariant(tracks.length > 0);
      const inputArgs = [
        '-ss', start.toFixed(5), '-t', (end - start).toFixed(5), '-i', filePath,
        ...buildAddedAudioInputArgs({ files: addedAudioFiles, segments: [segment] }),
      ];
      const audioArgs = copy
        // A copied FLAC would keep the whole recording's length in its header; made again it's as lossless.
        ? ['-map', `0:${tracks[0]!.index}`, '-c:a', outFormat === 'flac' ? 'flac' : 'copy', ...getCopiedSoundStartArgs(outFormat)]
        : [
          '-filter_complex', buildAudioMixFilter({ inputIndex: 0, tracks, after: [getAudioTempoFilter(rate), 'apad'], outputLabel: '[sound]', getAddedInputIndex: (added) => 1 + added }).join(';'),
          '-map', '[sound]',
          ...encodeArgs,
        ];
      const ffmpegArgs = [
        '-hide_banner',
        ...inputArgs,
        ...audioArgs,
        '-vn', '-sn', '-dn',
        '-map_metadata', '0',
        '-t', outputDuration.toFixed(5),
        '-f', outFormat,
        '-y', partialPath,
      ];
      try {
        appendFfmpegCommandLog(ffmpegArgs);
        const result = await runFfmpegWithProgress({ ffmpegArgs, duration: outputDuration, onProgress: (progress) => onSingleProgress(index, progress), signal: clipSignal });
        logStdoutStderr(result);
        await moveExportWithRetry(partialPath, finalOutPath, enableOverwriteOutput);
        onClipWritten?.(finalOutPath, index);
      } finally {
        await removePartial(partialPath);
      }
      await transferTimestamps({ inPath: filePath, outPath: finalOutPath, cutFrom: start, cutTo: end, duration: undefined, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart });
      onSingleProgress(index, 1);
      return { path: finalOutPath, created: true };
    };
    // A sound's encoder uses one processor core, so a few at a time finish sooner.
    return makeClipsTogether({ count: segments.length, atOnce: soundFilesAtOnce, signal, makeClip });
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, enableOverwriteOutput, filePath, outputPlaybackRate, shouldSkipExistingFile, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  // inspired by https://gist.github.com/fernandoherreradelasheras/5eca67f4200f1a7cc8281747da08496e
  const cutEncodeSmartPart = useCallback(async ({ cutFrom, cutTo, outPath, outFormat, videoCodec, videoBitrate, videoTimebase, allFilesMeta, copyFileStreams, videoStreamIndex, paramsByStreamId, ffmpegExperimental, hasBFrames, clipVolume, forceAudioEncode, signal }: {
    cutFrom: number,
    cutTo: number,
    outPath: string,
    outFormat: string,
    videoCodec: string,
    videoBitrate: number,
    videoTimebase: number,
    allFilesMeta: AllFilesMeta,
    copyFileStreams: CopyfileStreams,
    videoStreamIndex: number,
    paramsByStreamId: ParamsByStreamId,
    ffmpegExperimental: boolean,
    hasBFrames: number | undefined,
    clipVolume: ClipVolume | undefined,
    forceAudioEncode: boolean,
    signal: AbortSignal | undefined,
  }) => {
    invariant(filePath != null);

    await assertOutPathIsNotSource(outPath, copyFileStreams.map((source) => source.path));

    function getVideoArgs({ streamIndex, outputIndex }: { path: string, streamIndex: number, outputIndex: number }) {
      if (streamIndex !== videoStreamIndex) return undefined;

      const args = [
        `-c:${outputIndex}`, videoCodec,
        `-b:${outputIndex}`, String(videoBitrate),
      ];

      // seems like ffmpeg handles this itself well when encoding same source file
      // if (videoLevel != null) args.push(`-level:${outputIndex}`, videoLevel);
      // if (videoProfile != null) args.push(`-profile:${outputIndex}`, videoProfile);

      return args;
    }

    const mapStreamsArgs = getMapStreamsArgs({
      allFilesMeta,
      copyFileStreams,
      outFormat,
      getVideoArgs,
      getAudioArgs: ({ path, streamIndex, outputIndex }) => getClipAudioArgs({
        trackGainDb: paramsByStreamId.get(path)?.get(streamIndex)?.audioGainDb, clipVolume, forceEncode: forceAudioEncode, outFormat, outputIndex,
      }),
    });

    const ffmpegArgs = [
      '-hide_banner',
      // No progress if we set loglevel warning :(
      // '-loglevel', 'warning',

      '-ss', formatFfmpegNumber(cutFrom), // if we don't -ss before -i, seeking will be slow for long files, see https://github.com/mifi/lossless-cut/issues/126#issuecomment-1135451043
      '-i', filePath,
      '-ss', '0', // If we don't do this, the output seems to start with an empty black after merging with the encoded part
      '-t', formatFfmpegNumber(cutTo - cutFrom),

      ...mapStreamsArgs,

      // See https://github.com/mifi/lossless-cut/issues/170
      '-ignore_unknown',

      ...getVideoTimescaleArgs(videoTimebase),

      ...(hasBFrames ? ['-bf', String(hasBFrames)] : []),

      ...getExperimentalArgs(ffmpegExperimental),

      '-f', outFormat, '-y', outPath,
    ];

    appendFfmpegCommandLog(ffmpegArgs);
    await runFfmpeg(ffmpegArgs, { ...(signal != null && { cancelSignal: signal }) });
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, filePath]);

  const cutMultiple = useCallback(async ({
    outputDir, customOutDir, segments: segmentsIn, cutFileNames, fileDuration, rotation, detectedFps, onProgress: onTotalProgress, keyframeCut, copyFileStreams, allFilesMeta, outFormat, shortestFlag, ffmpegExperimental, preserveMetadata, preserveMetadataOnMerge, preserveMovData, preserveChapters, movFastStart, avoidNegativeTs, customTagsByFile, paramsByStreamId, chapters, encodeAllAudio, readStarts, signal, onClipWritten,
  }: {
    outputDir: string,
    customOutDir: string | undefined,
    segments: SegmentToExport[],
    cutFileNames: string[],
    fileDuration: number | undefined,
    rotation: number | undefined,
    detectedFps: number | undefined,
    onProgress: (p: number) => void,
    keyframeCut: boolean,
    copyFileStreams: CopyfileStreams,
    allFilesMeta: AllFilesMeta,
    outFormat: string | undefined,
    shortestFlag: boolean,
    ffmpegExperimental: boolean,
    preserveMetadata: PreserveMetadata,
    preserveMovData: boolean,
    preserveMetadataOnMerge: boolean,
    preserveChapters: boolean,
    movFastStart: boolean,
    avoidNegativeTs: AvoidNegativeTs | undefined,
    customTagsByFile: CustomTagsByFile,
    paramsByStreamId: ParamsByStreamId,
    chapters: Chapter[] | undefined,
    /** For merges where some clip's volume changed: encode every clip's sound, so the pieces have the same codec. */
    encodeAllAudio: boolean,
    /** For sounds that go into the files afterwards: resolve with where each clip starts in its file. */
    readStarts: boolean,
    /** Cancel: stops the clip being made, and none starts after it. */
    signal?: AbortSignal | undefined,
    /** Each clip file this call wrote, as it's put in place (not one it skipped). */
    onClipWritten?: ((path: string, index: number) => void) | undefined,
  }) => {
    console.log('customTagsByFile', customTagsByFile);
    console.log('paramsByStreamId', paramsByStreamId);

    const segments = getGuaranteedSegments(segmentsIn, fileDuration);

    const onSingleProgress = createClipsProgress({ count: segments.length, onProgress: onTotalProgress });

    invariant(filePath != null);
    await assertFileExists(filePath);

    const chaptersPath = await writeChaptersFfmetadata(outputDir, chapters);

    // This function will either call losslessCutSingle (if no smart cut enabled)
    // or if enabled, will first cut&encode the part before the next keyframe, trying to match the input file's codec params
    // then it will cut the part *from* the keyframe to "end", and concat them together and return the concated file
    // so that for the calling code it looks as if it's just a normal segment
    const cutSegment = async (segment: SegmentToExport, i: number, clipSignal: AbortSignal) => {
      clipSignal.throwIfAborted();
      const { start: desiredCutFrom, end: cutTo } = segment;
      const clipVolume: ClipVolume = { audioGainDb: segment.audioGainDb, audioMuted: segment.audioMuted };
      const onProgress = (progress: number) => onSingleProgress(i, progress / 2);
      const onConcatProgress = (progress: number) => onSingleProgress(i, (1 + progress) / 2);

      const finalOutPath = join(outputDir, cutFileNames[i]!);
      await assertOutPathIsNotSource(finalOutPath, copyFileStreams.map((source) => source.path));

      if (await shouldSkipExistingFile(finalOutPath)) {
        onSingleProgress(i, 1);
        return { path: finalOutPath, created: false };
      }

      await maybeMkDeepOutDir({ outputDir, fileOutPath: finalOutPath });

      if (!isEncoding) {
        // simple lossless cut
        invariant(outFormat != null);
        const { startsEarlyBy } = await losslessCutSingle({
          readStart: readStarts, cutFrom: desiredCutFrom, cutTo, chaptersPath, outPath: finalOutPath, copyFileStreams, keyframeCut, avoidNegativeTs, fileDuration, rotation, allFilesMeta, outFormat, shortestFlag, ffmpegExperimental, preserveMetadata, preserveMovData, preserveChapters, movFastStart, customTagsByFile, paramsByStreamId, clipVolume, forceAudioEncode: encodeAllAudio, signal: clipSignal, onProgress: (progress) => onSingleProgress(i, progress),
        });
        onSingleProgress(i, 1);
        return { path: finalOutPath, created: true, startsEarlyBy };
      }

      // we are probably encoding (`isEncoding`: true, smart cut or lossy mode)

      // smart cut only supports cutting main file (no externally added files)
      const { streams } = allFilesMeta[filePath]!;
      const streamsToCopyFromMainFile = copyFileStreams.find(({ path }) => path === filePath)!.streamIds
        .flatMap((streamId) => {
          const match = streams.find((stream) => stream.index === streamId);
          return match ? [match] : [];
        });

      const sourceCodecParams = await getCodecParams({ path: filePath, fileDuration, streams: streamsToCopyFromMainFile });
      const { videoStream, videoTimebase } = sourceCodecParams;

      const videoCodec = lossyMode ? lossyMode.videoEncoder : sourceCodecParams.videoCodec;

      const copyFileStreamsFiltered = [{
        path: filePath,
        // with smart cut, we only copy/cut *one* video stream, and *all* other non-video streams (main file only)
        streamIds: streamsToCopyFromMainFile.filter((stream) => stream.index === videoStream.index || stream.codec_type !== 'video').map((stream) => stream.index),
      }];

      // eslint-disable-next-line no-shadow
      async function cutEncodeSmartPartWrapper({ cutFrom, cutTo, outPath }: { cutFrom: number, cutTo: number, outPath: string }) {
        if (await shouldSkipExistingFile(outPath)) return;
        invariant(videoCodec != null);
        invariant(sourceCodecParams.videoBitrate != null);
        invariant(sourceCodecParams.videoTimebase != null);
        invariant(filePath != null);
        invariant(outFormat != null);
        await cutEncodeSmartPart({ cutFrom, cutTo, outPath, outFormat, videoCodec, videoBitrate: encCustomBitrate != null ? encCustomBitrate * 1000 : sourceCodecParams.videoBitrate, videoStreamIndex: videoStream.index, videoTimebase: sourceCodecParams.videoTimebase, allFilesMeta, copyFileStreams: copyFileStreamsFiltered, paramsByStreamId, ffmpegExperimental, hasBFrames: sourceCodecParams.videoStream.has_b_frames, clipVolume, forceAudioEncode: encodeAllAudio, signal: clipSignal });
      }

      // used when the final output file was produced by encoding or concat, because they don't transfer the timestamps of the segment
      const transferSegmentTimestamps = async () => transferTimestamps({ inPath: filePath, outPath: finalOutPath, cutFrom: desiredCutFrom, cutTo, duration: isDurationValid(fileDuration) ? fileDuration : undefined, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart });

      const cutEncodeWholePart = async () => {
        // Through a temporary file like every export, so a cancelled or failed one leaves nothing half written.
        const partialPath = getPartialPath(finalOutPath);
        try {
          await cutEncodeSmartPartWrapper({ cutFrom: desiredCutFrom, cutTo, outPath: partialPath });
          await moveExportWithRetry(partialPath, finalOutPath, enableOverwriteOutput);
        } finally {
          await removePartial(partialPath);
        }
        await transferSegmentTimestamps();
        onSingleProgress(i, 1);
        return { path: finalOutPath, created: true };
      };

      if (lossyMode) {
        console.log('Lossy mode: cutting/encoding the whole segment', { desiredCutFrom, cutTo });
        return cutEncodeWholePart();
      }

      const { losslessCutFrom, segmentNeedsSmartCut } = await needsSmartCut({ path: filePath, desiredCutFrom, videoStream });
      if (segmentNeedsSmartCut && !detectedFps) throw new UserFacingError(i18n.t('Smart cut is not possible when FPS is unknown'));
      console.log('Smart cut on video stream', videoStream.index);

      // If we are cutting within two keyframes, just encode the whole part and return that
      // See https://github.com/mifi/lossless-cut/pull/1267#issuecomment-1236381740
      if (segmentNeedsSmartCut && losslessCutFrom > cutTo) {
        console.log('Segment is between two keyframes, cutting/encoding the whole segment', { desiredCutFrom, losslessCutFrom, cutTo });
        return cutEncodeWholePart();
      }

      invariant(outFormat != null);

      const ext = getOutFileExtension({ isCustomFormatSelected: true, outFormat, filePath });

      if (segmentNeedsSmartCut) {
        console.log('Cutting/encoding lossless part', { from: losslessCutFrom, to: cutTo });
      }

      const losslessPartOutPath = segmentNeedsSmartCut
        ? getSuffixedOutPath({ customOutDir, filePath, nameSuffix: `smartcut-segment-copy-${nanoid()}-${i}${ext}` })
        : finalOutPath;

      // for smart cut we need to use keyframe cut here, and no avoid_negative_ts
      const cutLosslessPart = async () => losslessCutSingle({
        // The copied part of a smart cut is joined and deleted: no index move for it.
        cutFrom: losslessCutFrom, cutTo, chaptersPath, outPath: losslessPartOutPath, copyFileStreams: copyFileStreamsFiltered, keyframeCut: true, avoidNegativeTs: undefined, fileDuration, rotation, allFilesMeta, outFormat, shortestFlag, ffmpegExperimental, preserveMetadata, preserveMovData, preserveChapters, movFastStart: movFastStart && !segmentNeedsSmartCut, customTagsByFile, paramsByStreamId, videoTimebase, clipVolume, forceAudioEncode: encodeAllAudio, signal: clipSignal, onProgress,
      });

      // We don't need to concat, just return the single cut file (we may need smart cut in other segments though)
      if (!segmentNeedsSmartCut) {
        await cutLosslessPart();
        onSingleProgress(i, 1);
        return { path: finalOutPath, created: true };
      }

      // We need to concat

      const smartCutEncodedPartOutPath = getSuffixedOutPath({ customOutDir, filePath, nameSuffix: `smartcut-segment-encode-${nanoid()}-${i}${ext}` });
      const smartCutSegmentsToConcat = [smartCutEncodedPartOutPath, losslessPartOutPath];

      try {
        const frameDuration = getFrameDuration(detectedFps);
        // Subtract one frame so we don't end up with duplicates when concating, and make sure we don't create a 0 length segment
        const encodeCutToSafe = Math.max(desiredCutFrom + frameDuration, losslessCutFrom - frameDuration);

        console.log('Cutting/encoding smart part', { from: desiredCutFrom, to: encodeCutToSafe });
        // Both at once: copying barely needs the processor. Cancel stops both, and whichever fails, the other is let
        // finish first: nothing may still be writing when the parts are deleted below.
        const parts = await Promise.allSettled([
          cutLosslessPart(),
          cutEncodeSmartPartWrapper({ cutFrom: desiredCutFrom, cutTo: encodeCutToSafe, outPath: smartCutEncodedPartOutPath }),
        ]);
        const failedPart = parts.find((part) => part.status === 'rejected');
        if (failedPart != null) throw failedPart.reason;
        signal?.throwIfAborted();

        // need to re-read streams because indexes may have changed. Using main file as source of streams and metadata
        const { streams: streamsAfterCut } = await readFileFfprobeMeta(losslessPartOutPath);

        await concatFiles({ paths: smartCutSegmentsToConcat, outDir: outputDir, outPath: finalOutPath, metadataFromPath: losslessPartOutPath, outFormat, includeAllStreams: true, streams: streamsAfterCut, ffmpegExperimental, preserveMovData, movFastStart, chapters, preserveMetadataOnMerge, videoTimebase, onProgress: onConcatProgress, signal: clipSignal });
        // concatFiles copied the timestamps of the lossless part (which starts at the next keyframe, not at the segment start)
        await transferSegmentTimestamps();
        onSingleProgress(i, 1);
        return { path: finalOutPath, created: true };
      } finally {
        await tryDeleteFiles(smartCutSegmentsToConcat);
      }
    };

    try {
      // Plain lossless cuts are mostly FFmpeg starting up and seeking, so two at a time finish sooner; encoding (smart
      // cut, lossy) keeps one, as it's already busy on every core.
      return await makeClipsTogether({
        count: segments.length,
        atOnce: isEncoding ? 1 : 2,
        signal,
        makeClip: async (i, clipSignal) => {
          const result = await cutSegment(segments[i]!, i, clipSignal);
          if (result.created) onClipWritten?.(result.path, i);
          return result;
        },
      });
    } finally {
      if (chaptersPath) await tryDeleteFiles([chaptersPath]);
    }
  }, [shouldSkipExistingFile, assertOutPathIsNotSource, isEncoding, filePath, lossyMode, losslessCutSingle, cutEncodeSmartPart, encCustomBitrate, concatFiles, enableOverwriteOutput, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  const concatCutSegments = useCallback(async ({ customOutDir, outFormat, segmentPaths, ffmpegExperimental, onProgress, preserveMovData, movFastStart, chapterNames, preserveMetadataOnMerge, mergedOutFilePath, signal, alsoProtect, partDurations }: {
    customOutDir: string | undefined,
    outFormat: string | undefined,
    segmentPaths: string[],
    ffmpegExperimental: boolean,
    onProgress: (p: number) => void,
    preserveMovData: boolean,
    movFastStart: boolean,
    chapterNames: (string | undefined)[] | undefined,
    preserveMetadataOnMerge: boolean,
    mergedOutFilePath: string,
    signal?: AbortSignal | undefined,
    /** More files the merged file must never replace (added files the parts were made from). */
    alsoProtect?: readonly (string | undefined)[] | undefined,
    /** The parts' lengths in seconds, where they're known (not of copied clips, which can start earlier). */
    partDurations?: readonly number[] | undefined,
  }) => {
    const outDir = getOutDir(customOutDir, filePath);
    await assertOutPathIsNotSource(mergedOutFilePath, [...segmentPaths, ...(alsoProtect ?? [])]);

    if (await shouldSkipExistingFile(mergedOutFilePath)) {
      onProgress(1);
      return { path: mergedOutFilePath, created: false };
    }

    const chapters = await createChaptersFromSegments({ segmentPaths, chapterNames });

    const metadataFromPath = segmentPaths[0];
    invariant(metadataFromPath != null);
    // need to re-read streams because may have changed
    const { streams, format } = await readFileFfprobeMeta(metadataFromPath);
    // The chapters are as long as the files, which were read for them.
    const knownDurations = chapters?.map(({ start, end }) => end - start) ?? partDurations ?? [parseFfprobeDuration(format.duration)];
    const { created } = await concatFiles({ paths: segmentPaths, partDurations: knownDurations, outDir, outPath: mergedOutFilePath, metadataFromPath, outFormat, includeAllStreams: true, streams, ffmpegExperimental, onProgress, preserveMovData, movFastStart, chapters, preserveMetadataOnMerge, signal });
    onProgress(1);
    return { path: mergedOutFilePath, created };
  }, [assertOutPathIsNotSource, concatFiles, filePath, shouldSkipExistingFile]);

  // This is just used to load something into the player with correct duration,
  // so that the user can seek and then we render frames using ffmpeg & MediaSource
  const html5ifyDummy = useCallback(async ({ filePath: filePathArg, duration: knownDuration, outPath, onProgress }: {
    filePath: string,
    /** Its length, where it's known. */
    duration?: number | undefined,
    outPath: string,
    onProgress: (p: number) => void,
  }) => {
    console.log('Making ffmpeg-assisted dummy file', { filePathArg, outPath });
    await assertOutPathIsNotSource(outPath, [filePathArg]);

    const duration = knownDuration ?? await getDuration(filePathArg);

    const ffmpegArgs = [
      '-hide_banner',

      // This is just a fast way of generating an empty dummy file. Mono at 8 kHz: it's silence, made before the preview
      // can start, and the player only needs its length.
      '-f', 'lavfi', '-i', 'anullsrc=channel_layout=mono:sample_rate=8000',
      '-t', String(duration),
      '-acodec', 'flac',
      '-y', outPath,
    ];

    appendFfmpegCommandLog(ffmpegArgs);
    const result = await runFfmpegWithProgress({ ffmpegArgs, duration, onProgress });
    logStdoutStderr(result);

    await transferTimestamps({ inPath: filePathArg, outPath, duration, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart });
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  const html5ify = useCallback(async ({ customOutDir, filePath: filePathArg, duration: knownDuration, speed, hasAudio, hasVideo, onProgress }: {
    customOutDir: string | undefined,
    filePath: string,
    /** Its length, where it's known: the instant preview needn't read it. */
    duration?: number | undefined,
    speed: Html5ifyMode,
    hasAudio: boolean,
    hasVideo: boolean,
    onProgress: (p: number) => void,
  }) => {
    console.log('html5ifyAndLoad', { speed, hasVideo, hasAudio });

    if (speed === 'fastest') {
      // In ClipPress's own temporary folder, never next to the recording: it's only a stand-in for this session.
      const path = join(getTempWorkDir(), `${parse(filePathArg).name}-${html5ifiedPrefix}${html5dummySuffix}.mkv`);
      await html5ifyDummy({ filePath: filePathArg, duration: knownDuration, outPath: path, onProgress });
      return path;
    }

    const outPath = getHtml5ifiedPath(customOutDir, filePathArg, speed);
    invariant(outPath != null);
    await assertOutPathIsNotSource(outPath, [filePathArg]);

    let audio: 'hq' | 'lq' | 'copy' | undefined;
    if (hasAudio) {
      if (speed === 'slowest') audio = 'hq';
      else if (['slow-audio', 'fast-audio'].includes(speed)) audio = 'lq';
      else if (['fast-audio-remux'].includes(speed)) audio = 'copy';
    }

    let video: 'hq' | 'lq' | 'copy' | undefined;
    if (hasVideo) {
      if (speed === 'slowest') video = 'hq';
      else if (['slow-audio', 'slow'].includes(speed)) video = 'lq';
      else video = 'copy';
    }

    console.log('Making HTML5 friendly version', { filePathArg, outPath, speed, video, audio });

    let videoArgs: string[];
    let audioArgs: string[];

    // h264/aac_at: No licensing when using HW encoder (Video/Audio Toolbox on Mac)
    // https://github.com/mifi/lossless-cut/issues/372#issuecomment-810766512

    switch (video) {
      case 'hq': {
        // eslint-disable-next-line unicorn/prefer-ternary
        if (isMac) {
          videoArgs = ['-vf', 'format=yuv420p', '-allow_sw', '1', '-vcodec', 'h264', '-b:v', '15M'];
        } else {
          // AV1 is very slow
          // videoArgs = ['-vf', 'format=yuv420p', '-sws_flags', 'neighbor', '-vcodec', 'libaom-av1', '-crf', '30', '-cpu-used', '8'];
          // Theora is a bit faster but not that much
          // videoArgs = ['-vf', '-c:v', 'libtheora', '-qscale:v', '1'];
          // videoArgs = ['-vf', 'format=yuv420p', '-c:v', 'libvpx-vp9', '-crf', '30', '-b:v', '0', '-row-mt', '1'];
          // x264 can only be used in GPL projects
          videoArgs = ['-vf', 'format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-preset:v', 'slow', '-crf', '17'];
        }
        break;
      }
      case 'lq': {
        const targetHeight = 400;

        // eslint-disable-next-line unicorn/prefer-ternary
        if (isMac) {
          videoArgs = ['-vf', `scale=-2:${targetHeight},format=yuv420p`, '-allow_sw', '1', '-sws_flags', 'lanczos', '-vcodec', 'h264', '-b:v', '1500k'];
        } else {
          // videoArgs = ['-vf', `scale=-2:${targetHeight},format=yuv420p`, '-sws_flags', 'neighbor', '-c:v', 'libtheora', '-qscale:v', '1'];
          // x264 can only be used in GPL projects
          videoArgs = ['-vf', `scale=-2:${targetHeight},format=yuv420p`, '-sws_flags', 'neighbor', '-c:v', 'libx264', '-profile:v', 'baseline', '-x264opts', 'level=3.0', '-preset:v', 'ultrafast', '-crf', '28'];
        }
        break;
      }
      case 'copy': {
        videoArgs = ['-vcodec', 'copy'];
        break;
      }
      default: {
        videoArgs = ['-vn'];
      }
    }

    switch (audio) {
      case 'hq': {
        // eslint-disable-next-line unicorn/prefer-ternary
        if (isMac) {
          audioArgs = ['-acodec', 'aac_at', '-b:a', '192k'];
        } else {
          audioArgs = ['-acodec', 'flac'];
        }
        break;
      }
      case 'lq': {
        // eslint-disable-next-line unicorn/prefer-ternary
        if (isMac) {
          audioArgs = ['-acodec', 'aac_at', '-ar', '44100', '-ac', '2', '-b:a', '96k'];
        } else {
          audioArgs = ['-acodec', 'flac', '-ar', '11025', '-ac', '2'];
        }
        break;
      }
      case 'copy': {
        audioArgs = ['-acodec', 'copy'];
        break;
      }
      default: {
        audioArgs = ['-an'];
      }
    }

    const ffmpegArgs = [
      '-hide_banner',
      ...((video === 'lq' || video === 'hq') ? getHwaccelArgs(ffmpegHwaccel) : []),

      '-i', filePathArg,
      ...videoArgs,
      ...audioArgs,
      '-sn',
      '-y', outPath,
    ];

    const duration = await getDuration(filePathArg);
    appendFfmpegCommandLog(ffmpegArgs);
    const { stdout } = await runFfmpegWithProgress({ ffmpegArgs, duration, onProgress });

    console.log(decodeText(stdout));

    invariant(outPath != null);
    await transferTimestamps({ inPath: filePathArg, outPath, duration, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart });
    return outPath;
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, ffmpegHwaccel, html5ifyDummy, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  // https://stackoverflow.com/questions/34118013/how-to-determine-webm-duration-using-ffprobe
  const fixInvalidDuration = useCallback(async ({ fileFormat, customOutDir, onProgress }: {
    fileFormat: string,
    customOutDir?: string | undefined,
    onProgress: (a: number) => void,
  }) => {
    invariant(filePath != null);
    const ext = getOutFileExtension({ outFormat: fileFormat, filePath });
    const outPath = getSuffixedOutPath({ customOutDir, filePath, nameSuffix: `reformatted${ext}` });
    await assertOutPathIsNotSource(outPath);

    const ffmpegArgs = [
      '-hide_banner',

      '-i', filePath,

      // https://github.com/mifi/lossless-cut/issues/1415
      '-map_metadata', '0',
      '-map', '0',
      '-ignore_unknown',

      '-c', 'copy',
      '-y', outPath,
    ];

    appendFfmpegCommandLog(ffmpegArgs);
    const result = await runFfmpegWithProgress({ ffmpegArgs, onProgress });
    logStdoutStderr(result);

    await transferTimestamps({ inPath: filePath, outPath, duration: undefined, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart });

    return outPath;
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, filePath, treatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart]);

  function getPreferredCodecFormat(stream: LiteFFprobeStream) {
    const map = {
      mp3: { format: 'mp3', ext: 'mp3' },
      opus: { format: 'opus', ext: 'opus' },
      vorbis: { format: 'ogg', ext: 'ogg' },
      h264: { format: 'mp4', ext: 'mp4' },
      hevc: { format: 'mp4', ext: 'mp4' },
      eac3: { format: 'eac3', ext: 'eac3' },

      subrip: { format: 'srt', ext: 'srt' },
      mov_text: { format: 'mp4', ext: 'mp4' },

      m4a: { format: 'ipod', ext: 'm4a' },
      aac: { format: 'adts', ext: 'aac' },
      jpeg: { format: 'image2', ext: 'jpeg' },
      png: { format: 'image2', ext: 'png' },

      // TODO add more
      // TODO allow user to change?
    } as const;

    const match = map[stream.codec_name as keyof typeof map];
    if (match) return match;

    // default fallbacks:
    if (stream.codec_type === 'video') return { ext: 'mkv', format: 'matroska' } as const;
    // Matroska refuses a sound FFmpeg doesn't know well enough to decode (an iPhone's spatial audio); MOV is where it's from.
    if (stream.codec_type === 'audio' && !canDecodeSound(stream)) return { ext: 'mov', format: 'mov' } as const;
    if (stream.codec_type === 'audio') return { ext: 'mka', format: 'matroska' } as const;
    if (stream.codec_type === 'subtitle') return { ext: 'mks', format: 'matroska' } as const;
    if (stream.codec_type === 'data') return { ext: 'bin', format: 'data' } as const; // https://superuser.com/questions/1243257/save-data-stream

    return undefined;
  }

  const extractNonAttachmentStreams = useCallback(async ({ customOutDir, streams, signal }: {
    customOutDir?: string | undefined, streams: FFprobeStream[], signal: AbortSignal | undefined,
  }) => {
    invariant(filePath != null);
    if (streams.length === 0) return [];

    const outStreams = streams.flatMap((s) => {
      const format = getPreferredCodecFormat(s);
      const { index } = s;

      if (format == null || index == null) return [];

      return [{
        index,
        codec: s.codec_name || s.codec_tag_string || s.codec_type,
        type: s.codec_type,
        format,
      }];
    });

    // console.log(outStreams);


    let streamArgs: string[] = [];
    const outPaths = await pMap(outStreams, async ({ index, codec, type, format: { format, ext } }) => {
      const outPath = getSuffixedOutPath({ customOutDir, filePath, nameSuffix: `stream-${index}-${type}-${codec}.${ext}` });
      await assertOutPathIsNotSource(outPath);
      if (!enableOverwriteOutput && await mainApi.pathExists(outPath)) throw new RefuseOverwriteError();

      streamArgs = [
        ...streamArgs,
        '-map', `0:${index}`, '-c', 'copy', '-f', format, '-y', outPath,
      ];
      return outPath;
    }, { concurrency: 1 });

    const ffmpegArgs = [
      '-hide_banner',

      '-i', filePath,
      ...streamArgs,
    ];

    appendFfmpegCommandLog(ffmpegArgs);
    const { stdout } = await runFfmpeg(ffmpegArgs, { ...(signal != null && { cancelSignal: signal }) });
    console.log(decodeText(stdout));

    return outPaths;
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, enableOverwriteOutput, filePath]);

  const extractAttachmentStreams = useCallback(async ({ customOutDir, streams, signal }: {
    customOutDir?: string | undefined, streams: FFprobeStream[], signal: AbortSignal | undefined,
  }) => {
    invariant(filePath != null);
    if (streams.length === 0) return [];

    console.log('Extracting', streams.length, 'attachment streams');

    let streamArgs: string[] = [];
    const outPaths = await pMap(streams, async ({ index, codec_name: codec, codec_type: type, tags }) => {
      // Attachments like XML files have no codec_name, so take the extension from the attachment's file name
      // (it comes from the file, so only accept a plain extension, e.g. not `tt:f` on Windows)
      const nameExt = extname(tags?.['filename'] ?? '').slice(1).toLowerCase();
      const ext = codec || (/^[\da-z]{1,10}$/.test(nameExt) ? nameExt : 'bin');
      const outPath = getSuffixedOutPath({ customOutDir, filePath, nameSuffix: `stream-${index}-${type}${codec ? `-${codec}` : ''}.${ext}` });
      invariant(outPath != null);
      await assertOutPathIsNotSource(outPath);
      if (!enableOverwriteOutput && await mainApi.pathExists(outPath)) throw new RefuseOverwriteError();

      streamArgs = [
        ...streamArgs,
        `-dump_attachment:${index}`, outPath,
      ];
      return outPath;
    }, { concurrency: 1 });

    const ffmpegArgs = [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      ...streamArgs,
      '-i', filePath,
    ];

    try {
      appendFfmpegCommandLog(ffmpegArgs);
      const { stdout } = await runFfmpeg(ffmpegArgs, { ...(signal != null && { cancelSignal: signal }) });
      console.log(decodeText(stdout));
    } catch (err) {
      // Unfortunately ffmpeg will exit with code 1 even though it's a success
      // Note: This is kind of hacky:
      // (stderr arrives as a Uint8Array, not a string)
      if (isExecaError(err) && err.exitCode === 1 && getStdioString(err.stderr)?.includes('At least one output file must be specified')) return outPaths;
      throw err;
    }
    return outPaths;
  }, [appendFfmpegCommandLog, assertOutPathIsNotSource, enableOverwriteOutput, filePath]);

  // https://stackoverflow.com/questions/32922226/extract-every-audio-and-subtitles-from-a-video-with-ffmpeg
  const extractStreams = useCallback(async ({ customOutDir, streams, signal }: {
    customOutDir: string | undefined, streams: FFprobeStream[], signal?: AbortSignal | undefined,
  }) => {
    invariant(filePath != null);
    await assertFileExists(filePath);

    const attachmentStreams = streams.filter((s) => s.codec_type === 'attachment');
    const nonAttachmentStreams = streams.filter((s) => s.codec_type !== 'attachment');

    // TODO progress

    // Attachment streams are handled differently from normal streams
    return [
      ...(await extractNonAttachmentStreams({ customOutDir, streams: nonAttachmentStreams, signal })),
      ...(await extractAttachmentStreams({ customOutDir, streams: attachmentStreams, signal })),
    ];
  }, [extractAttachmentStreams, extractNonAttachmentStreams, filePath]);

  return {
    cutMultiple, cutMultipleWithTextOverlays, planTextJoinInOneRun, joinWithTextOverlays, cutSoundOnlyClips, concatFiles, html5ify, html5ifyDummy, fixInvalidDuration, concatCutSegments, extractStreams, tryDeleteFiles,
  };
}

export default useFfmpegOperations;

export type FfmpegOperations = ReturnType<typeof useFfmpegOperations>;
