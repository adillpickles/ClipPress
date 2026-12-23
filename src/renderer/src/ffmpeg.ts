import pMap from 'p-map';
import sortBy from 'lodash/sortBy';
import i18n from 'i18next';
import type { FRAMERATE } from 'smpte-timecode';
import Timecode from 'smpte-timecode';
import minBy from 'lodash/minBy';
import chunk from 'lodash/chunk';
import invariant from 'tiny-invariant';
import { z } from 'zod';
import { AudioPeaksReader, getPeaksArgs, getPeaksBucketSeconds, getPeaksSampleRate } from './audioPeaks';
import type { AudioPeaks } from './audioPeaks';
import { FilmstripStreamReader } from './filmstrip';
import type { FilmstripFrame } from './filmstrip';

import { pcmAudioCodecs, isMov } from './util/streams';
import { getStdioString, isAbortedError, isExecaError, isMuxNotSupported, isWindows, readFileSize } from './util';
import { isDurationValid } from './segments';
import type { FFprobeChapter, FFprobeFormat, FFprobeProbeResult, FFprobeStream } from '../../common/ffprobe';
import { parseSrt, parseSrtToSegments } from './edlFormats';
import { findKeyframesBefore, formatStretch, getStretchesBefore, parsePacketLines } from './util/ffprobePackets';
import { classifyFfprobeFailure, getFfprobeFailureDetail } from './util/ffprobeFailure';
import { hasUncheckedSound, markUndecodableSounds } from './util/undecodableSounds';
import { UnsupportedFileError, UserFacingError } from '../errors';
import lazyRemote from './lazyRemote';
import mainApi from './mainApi';
import { firstShelfThumbnail } from './shelfThumbnails';
import { getExportedPictureArgs, getLastJpeg, hasNoPicture, parseExportedDuration } from './exportedFilePicture';
import runCancellable from './util/ffmpegCancel';
import getFirstPacketTime, { countPacketsWithin } from './util/framecrc';
import { loadProbeFromDisk, saveProbe } from './timelineCacheIo';

const ffmpeg = lazyRemote(() => window.require('@electron/remote').require('./index.js').ffmpeg);
const { stat } = window.require('fs/promises');

const { mapTimesToSegments, detectSceneChanges, captureFrames, captureFrameToFile, captureFrameToClipboard, getFfCommandLine, getDuration, abortFfmpegs, getFfmpegPath, checkFfExists } = ffmpeg;

// ffprobe's path changes only with Settings' FFmpeg folder (setCustomFfPath): asked of main once, not on every open
// (a blocking call, which waits for main, and main is busiest just as a recording opens).
let ffprobePath: string | undefined;
function getFfprobePath(): string {
  ffprobePath ??= ffmpeg.getFfprobePath();
  return ffprobePath;
}
function setCustomFfPath(path: string | undefined) {
  ffprobePath = undefined;
  // Not waited for: the page's calls reach the main process in order, so the next one already uses it.
  mainApi.setCustomFfPath(path).catch((err: unknown) => console.error('Failed to set the FFmpeg folder', err));
}

type Runners = typeof ffmpeg.runWithCallbacks;
type RunnerName = Parameters<Runners>[0];
type MainRunner<K extends RunnerName> = (typeof ffmpeg)[K] extends (...args: infer A) => infer R ? (...args: A) => R : never;

// Called with its answer's callbacks: a promise from the main process costs one more synchronous round trip (see
// runWithCallbacks), which holds up the page.
function viaCallbacks<K extends RunnerName>(name: K, ...args: Parameters<MainRunner<K>>) {
  return new Promise<Awaited<ReturnType<MainRunner<K>>>>((resolve, reject) => ffmpeg.runWithCallbacks(name, args as never, resolve as never, reject));
}

export const runFfprobe = (...args: Parameters<typeof ffmpeg.runFfprobe>) => viaCallbacks('runFfprobe', ...args);


export { mapTimesToSegments, detectSceneChanges, captureFrames, captureFrameToFile, captureFrameToClipboard, getFfCommandLine, getDuration, abortFfmpegs, getFfmpegPath, setCustomFfPath };

// The ones below stop when their signal aborts (runCancellable: a signal can't cross to the main process).

export function runFfmpeg(args: readonly string[], { cancelSignal, ...options }: NonNullable<Parameters<typeof ffmpeg.runFfmpeg>[1]> = {}, additionalOptions: { logCli?: boolean } = {}) {
  return runCancellable(cancelSignal, ffmpeg.abortFfmpeg, (cancelId) => viaCallbacks('runFfmpeg', args, options, { ...additionalOptions, cancelId }));
}

/** An encode or a copy, with its progress. Without a `signal`, only Cancel's {@link abortFfmpegs} stops it. */
export function runFfmpegWithProgress({ signal, ...options }: Omit<Parameters<typeof ffmpeg.runFfmpegWithProgress>[0], 'cancelId'> & { signal?: AbortSignal | undefined }) {
  return runCancellable(signal, ffmpeg.abortFfmpeg, (cancelId) => ffmpeg.runFfmpegWithProgress({ ...options, cancelId }));
}

export function runFfmpegConcat({ signal, ...options }: Omit<Parameters<typeof ffmpeg.runFfmpegConcat>[0], 'cancelId'> & { signal?: AbortSignal | undefined }) {
  return runCancellable(signal, ffmpeg.abortFfmpeg, (cancelId) => ffmpeg.runFfmpegConcat({ ...options, cancelId }));
}

export function renderWaveformPng({ signal, ...options }: Omit<Parameters<typeof ffmpeg.renderWaveformPng>[0], 'cancelId'> & { signal?: AbortSignal }) {
  return runCancellable(signal, ffmpeg.abortFfmpeg, (cancelId) => viaCallbacks('renderWaveformPng', { ...options, cancelId }));
}

function runFfmpegStreaming(args: readonly string[], { signal, ...options }: Omit<Parameters<typeof ffmpeg.runFfmpegStreaming>[1], 'cancelId'> & { signal: AbortSignal }) {
  return runCancellable(signal, ffmpeg.abortFfmpeg, (cancelId) => viaCallbacks('runFfmpegStreaming', args, { ...options, cancelId }));
}


export class RefuseOverwriteError extends Error {
  constructor() {
    super();
    this.name = 'RefuseOverwriteError';
  }
}

export function safeCreateBlob(array: Uint8Array, options?: BlobPropertyBag) {
  // if we don't do this when creating a Blob, we get:
  // "Failed to construct 'Blob': The provided ArrayBufferView value must not be resizable."
  // maybe when moving away from @electron/remote, it's not needed anymore?
  // https://stackoverflow.com/a/25255750/6519037
  const cloned = new Uint8Array(array);
  return new Blob([cloned], options);
}

/**
 * Text from FFmpeg's output. It arrives through @electron/remote on a resizable buffer, which TextDecoder refuses
 * since Chromium 150 (Electron 43): decode a copy.
 */
export const decodeText = (array: Uint8Array) => new TextDecoder().decode(new Uint8Array(array));

/**
 * When a copy's first packet plays, from where its input is seeked to (before it: negative). FFmpeg's own seek, for a
 * single packet: working out which keyframe it goes to is not the same.
 */
export async function readFirstCopiedPacketTime({ inputArgs, streamIndex, signal }: { inputArgs: readonly string[], streamIndex: number, signal: AbortSignal | undefined }) {
  const { stdout } = await runFfmpeg(['-hide_banner', '-v', 'error', ...inputArgs, '-map', `0:${streamIndex}`, '-c', 'copy', '-frames', '1', '-f', 'framecrc', '-'], { ...(signal != null && { cancelSignal: signal }) });
  return getFirstPacketTime(decodeText(stdout));
}

/** How many frames the recording itself has in a clip: fewer than its frame rate says when it dropped some. Reads the clip, decodes nothing. */
export async function countRecordedFrames({ filePath, streamIndex, start, duration, signal }: { filePath: string, streamIndex: number, start: number, duration: number, signal: AbortSignal | undefined }) {
  const { stdout } = await runFfmpeg(['-hide_banner', '-v', 'error', '-ss', start.toFixed(5), '-t', duration.toFixed(5), '-i', filePath, '-map', `0:${streamIndex}`, '-c', 'copy', '-f', 'framecrc', '-'], { ...(signal != null && { cancelSignal: signal }) });
  return countPacketsWithin(decodeText(stdout), duration);
}

export function logStdoutStderr({ stdout, stderr }: { stdout: Uint8Array, stderr: Uint8Array }) {
  if (stdout.length > 0) {
    console.log('%cSTDOUT:', 'color: green; font-weight: bold');
    console.log(decodeText(stdout));
  }
  if (stderr.length > 0) {
    console.log('%cSTDERR:', 'color: blue; font-weight: bold');
    console.log(decodeText(stderr));
  }
}

export function isCuttingStart(cutFrom: number) {
  return cutFrom > 0;
}

export function isCuttingEnd(cutTo: number, fileDuration: number | undefined) {
  if (!isDurationValid(fileDuration)) return true;
  return cutTo < fileDuration;
}

function getIntervalAroundTime(time: number, window: number) {
  return {
    from: Math.max(time - window / 2, 0),
    to: time + window / 2,
  };
}

export interface Frame {
  time: number,
  createdAt: Date,
  keyframe: boolean
}

/** `intervals` as ffprobe's -read_intervals takes them; the whole recording without. */
async function readFramesInIntervals({ filePath, intervals, streamIndex }: { filePath: string, intervals: string | undefined, streamIndex: number }) {
  const intervalsArgs = intervals != null ? ['-read_intervals', intervals] : [];
  const { stdout } = await runFfprobe(['-v', 'error', ...intervalsArgs, '-show_packets', '-select_streams', String(streamIndex), '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', filePath], { logCli: false });
  const createdAt = new Date();
  const packets: Frame[] = parsePacketLines(decodeText(stdout)).map((packet) => ({ ...packet, createdAt }));
  return sortBy(packets, 'time');
}

export async function readFrames({ filePath, from, to, streamIndex }: {
  filePath: string,
  from?: number | undefined,
  to?: number | undefined,
  streamIndex: number,
}) {
  return readFramesInIntervals({ filePath, intervals: from != null && to != null ? `${from}%${to}` : undefined, streamIndex });
}

/** The last keyframe before each of these times, by time; without the ones it can't tell. */
export async function readKeyframesBefore({ filePath, formatName, streamIndex, times }: { filePath: string, formatName: string | undefined, streamIndex: number, times: readonly number[] }) {
  // One run for all of them, unless there are so many that the command would get too long.
  const intervals = getStretchesBefore(times, formatName).map((stretch) => formatStretch(stretch));
  const frames = await pMap(chunk(intervals, 200), async (part) => readFramesInIntervals({ filePath, intervals: part.join(','), streamIndex }), { concurrency: 2 });
  return findKeyframesBefore({ packets: frames.flat(), times, formatName });
}

export interface Packet {
  streamIndex: number,
  time: number,
  size: number,
  keyframe: boolean,
}

/** Every stream's packets between two times (from the keyframe before `from`): their time, size and keyframe flag, without decoding. */
export async function readPackets({ filePath, from, to }: { filePath: string, from: number, to: number }) {
  const { stdout } = await runFfprobe(['-v', 'error', '-read_intervals', `${from}%${to}`, '-show_entries', 'packet=stream_index,pts_time,size,flags', '-of', 'json', filePath], { logCli: false });
  const packets = (JSON.parse(decodeText(stdout)).packets ?? []) as { stream_index: number, pts_time?: string, size?: string, flags?: string }[];
  return packets
    .map((p): Packet => ({ streamIndex: p.stream_index, time: parseFloat(p.pts_time ?? ''), size: Number(p.size ?? 0), keyframe: p.flags?.[0] === 'K' }))
    .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.size));
}

export async function readFramesAroundTime({ filePath, streamIndex, aroundTime, window }: { filePath: string, streamIndex: number, aroundTime: number, window: number }) {
  invariant(aroundTime != null);
  const { from, to } = getIntervalAroundTime(aroundTime, window);
  return readFrames({ filePath, from, to, streamIndex });
}

export async function readKeyframesAroundTime({ filePath, streamIndex, aroundTime, window }: { filePath: string, streamIndex: number, aroundTime: number, window: number }) {
  const frames = await readFramesAroundTime({ filePath, aroundTime, streamIndex, window });
  return frames.filter((frame) => frame.keyframe);
}

export const findKeyframeAtExactTime = (keyframes: Frame[], time: number) => keyframes.find((keyframe) => Math.abs(keyframe.time - time) < 0.000001);
export const findNextKeyframe = (keyframes: Frame[], time: number) => keyframes.find((keyframe) => keyframe.time >= time); // (assume they are already sorted)
const findPreviousKeyframe = (keyframes: Frame[], time: number) => keyframes.findLast((keyframe) => keyframe.time <= time);
const findNearestKeyframe = (keyframes: Frame[], time: number) => minBy(keyframes, (keyframe) => Math.abs(keyframe.time - time));

export type FindKeyframeMode = 'nearest' | 'before' | 'after';

function findKeyframe(keyframes: Frame[], time: number, mode: FindKeyframeMode) {
  switch (mode) {
    case 'nearest': {
      return findNearestKeyframe(keyframes, time);
    }
    case 'before': {
      return findPreviousKeyframe(keyframes, time);
    }
    case 'after': {
      return findNextKeyframe(keyframes, time);
    }
    default: {
      return undefined;
    }
  }
}

/** `windows`: how many seconds around the time to read, one after the other until a keyframe is found. */
export async function findKeyframeNearTime({ filePath, streamIndex, time, mode, windows = [10, 60], readKeyframes = readKeyframesAroundTime }: {
  filePath: string,
  streamIndex: number,
  time: number,
  mode: FindKeyframeMode,
  windows?: readonly number[] | undefined,
  readKeyframes?: typeof readKeyframesAroundTime | undefined,
}) {
  for (const window of windows) {
    // eslint-disable-next-line no-await-in-loop
    const keyframes = await readKeyframes({ filePath, streamIndex, aroundTime: time, window });
    const nearByKeyframe = findKeyframe(keyframes, time, mode);
    if (nearByKeyframe) return nearByKeyframe.time;
  }
  return undefined;
}

// todo this is not in use
// https://stackoverflow.com/questions/14005110/how-to-split-a-video-using-ffmpeg-so-that-each-chunk-starts-with-a-key-frame
// http://kicherer.org/joomla/index.php/de/blog/42-avcut-frame-accurate-video-cutting-with-only-small-quality-loss
export function getSafeCutTime(frames: Frame[], cutTime: number, nextMode: boolean) {
  const sigma = 0.01;
  const isCloseTo = (time1: number, time2: number) => Math.abs(time1 - time2) < sigma;

  let index: number;

  if (frames.length < 2) throw new UserFacingError(i18n.t('Less than 2 frames found'));

  if (nextMode) {
    index = frames.findIndex((f) => f.keyframe && f.time >= cutTime - sigma);
    if (index === -1) throw new UserFacingError(i18n.t('Failed to find next keyframe'));
    if (index >= frames.length - 1) throw new UserFacingError(i18n.t('We are on the last frame'));
    const { time } = frames[index]!;
    if (isCloseTo(time, cutTime)) {
      return undefined; // Already on keyframe, no need to modify cut time
    }
    return time;
  }

  const findReverseIndex = <T>(arr: T[], cb: (value: T, i: number, obj: T[]) => unknown) => {
    // eslint-disable-next-line unicorn/no-array-callback-reference
    const ret = [...arr].reverse().findIndex(cb);
    if (ret === -1) return -1;
    return arr.length - 1 - ret;
  };

  index = findReverseIndex(frames, (f) => f.time <= cutTime + sigma);
  if (index === -1) throw new UserFacingError(i18n.t('Failed to find any prev frame'));
  if (index === 0) throw new UserFacingError(i18n.t('We are on the first frame'));

  if (index === frames.length - 1) {
    // Last frame of video, no need to modify cut time
    return undefined;
  }
  if (frames[index + 1]!.keyframe) {
    // Already on frame before keyframe, no need to modify cut time
    return undefined;
  }

  // We are not on a frame before keyframe, look for preceding keyframe instead
  index = findReverseIndex(frames, (f) => f.keyframe && f.time <= cutTime + sigma);
  if (index === -1) throw new UserFacingError(i18n.t('Failed to find any prev keyframe'));
  if (index === 0) throw new UserFacingError(i18n.t('We are on the first keyframe'));

  // Use frame before the found keyframe
  return frames[index - 1]!.time;
}

// A keyframe exactly at `time` counts as the nearest one, so a clip starting on a keyframe finds that keyframe.
export function findNearestKeyFrameTime({ frames, time, direction }: { frames: Frame[], time: number, direction: number }) {
  // One pass, no copies or sorting: this runs for every clip, over thousands of frames.
  let nearest: number | undefined;
  let nearestDistance = Infinity;
  for (const f of frames) {
    if (f.keyframe && (direction > 0 ? f.time >= time : f.time <= time)) {
      const distance = direction > 0 ? f.time - time : time - f.time;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = f.time;
      }
    }
  }
  return nearest;
}

export function tryMapChaptersToEdl(chapters: FFprobeChapter[]) {
  try {
    return chapters.flatMap((chapter) => {
      const start = parseFloat(chapter.start_time);
      const end = parseFloat(chapter.end_time);
      if (Number.isNaN(start) || Number.isNaN(end)) return [];

      const name = chapter.tags && typeof chapter.tags.title === 'string' ? chapter.tags.title : undefined;

      return [{
        start,
        end,
        name,
      }];
    });
  } catch (err) {
    console.error('Failed to read chapters from file', err);
    return [];
  }
}

export async function createChaptersFromSegments({ segmentPaths, chapterNames }: { segmentPaths: string[], chapterNames?: (string | undefined)[] | undefined }) {
  if (!chapterNames) return undefined;
  try {
    const durations = await pMap(segmentPaths, async (segmentPath) => (await getDuration(segmentPath)) ?? 0, { concurrency: 3 });
    let timeAt = 0;
    return durations.map((duration, i) => {
      const ret = { start: timeAt, end: timeAt + duration, name: chapterNames[i] };
      timeAt += duration;
      return ret;
    });
  } catch (err) {
    console.error('Failed to create chapters from segments', err);
    return undefined;
  }
}

/**
 * Some of the detected input formats are not the same as the muxer name used for encoding.
 * Therefore we have to map between detected input format and encode format
 * See also ffmpeg -formats
 */
function mapInputToOutputFormat(requestedFormat: string | undefined) {
  // see file aac raw adts.aac
  if (requestedFormat === 'aac') return 'adts';

  return requestedFormat;
}

export function mapRecommendedDefaultFormat({ streams, sourceFormat }: { streams: FFprobeStream[], sourceFormat: string | undefined }) {
  // Certain codecs cannot be muxed by ffmpeg into mp4, but in MOV they can
  // so we default to MOV instead in those cases https://github.com/mifi/lossless-cut/issues/948
  if (sourceFormat === 'mp4' && streams.some((stream) => pcmAudioCodecs.includes(stream.codec_name))) {
    return { format: 'mov', message: i18n.t('This file contains an audio track that FFmpeg is unable to mux into the MP4 format, so MOV has been auto-selected as the default output format.') };
  }

  return { format: sourceFormat };
}

async function determineSourceFileFormat(ffprobeFormatsStr: string | undefined, filePath: string) {
  const ffprobeFormats = (ffprobeFormatsStr || '').split(',').map((str) => str.trim()).filter(Boolean);

  const [firstFfprobeFormat] = ffprobeFormats;

  if (firstFfprobeFormat == null) {
    console.warn('FFprobe returned no formats', ffprobeFormatsStr);
    return undefined;
  }

  console.log('FFprobe detected format(s)', ffprobeFormatsStr);

  if (ffprobeFormats.length === 1) {
    return firstFfprobeFormat;
  }

  // If ffprobe returned a list of formats, use `file-type` to try to detect more accurately.
  // This should only be the case for matroska (matroska,webm) and mov (mov,mp4,m4a,3gp,3g2,mj2),
  // so if it's another format, then just return the first format from the list.
  // See also `ffmpeg -formats`
  if (!['matroska', 'mov'].includes(firstFfprobeFormat)) {
    console.warn('Unknown ffprobe format list', ffprobeFormats);
    return firstFfprobeFormat;
  }

  const fileTypeResponse = await mainApi.fileTypeFromFile(filePath);
  if (fileTypeResponse == null) {
    console.warn('file-type failed to detect format, defaulting to first FFprobe detected format', ffprobeFormats);
    return firstFfprobeFormat;
  }

  // https://github.com/sindresorhus/file-type/blob/main/core.js
  // https://www.ftyps.com/
  // https://exiftool.org/TagNames/QuickTime.html
  switch (fileTypeResponse.mime) {
    case 'video/x-matroska': {
      return 'matroska';
    }
    case 'video/webm': {
      return 'webm';
    }
    case 'video/quicktime': {
      return 'mov';
    }
    case 'video/3gpp2': {
      return '3g2';
    }
    case 'video/3gpp': {
      return '3gp';
    }

    // These two cmds produce identical output, so we assume that encoding "ipod" means encoding m4a
    // ffmpeg -i example.aac -c copy OutputFile2.m4a
    // ffmpeg -i example.aac -c copy -f ipod OutputFile.m4a
    // See also https://github.com/mifi/lossless-cut/issues/28
    case 'audio/x-m4a':
    case 'audio/mp4': {
      return 'ipod';
    }
    case 'image/avif':
    case 'image/heif':
    case 'image/heif-sequence':
    case 'image/heic':
    case 'image/heic-sequence':
    case 'video/x-m4v':
    case 'video/mp4':
    case 'image/x-canon-cr3': {
      return 'mp4';
    }

    default: {
      console.warn('file-type returned unknown format', ffprobeFormats, fileTypeResponse.mime);
      return firstFfprobeFormat;
    }
  }
}

export async function getDefaultOutFormat({ filePath, fileMeta: { format } }: { filePath: string, fileMeta: { format: Pick<FFprobeFormat, 'format_name'> } }) {
  const assumedFormat = await determineSourceFileFormat(format.format_name, filePath);

  return mapInputToOutputFormat(assumedFormat);
}

/**
 * What to tell the user about a file ffprobe refused.
 *
 * Names the file, says what we think went wrong, and quotes ffprobe's own last line so
 * there is something concrete to search for or report. No conversion is offered: ffprobe
 * failing means ffmpeg could not read the file at all, and every conversion ClipPress
 * can do runs through the same ffmpeg.
 */
async function describeUnreadableFile({ filePath, err }: { filePath: string, err: unknown }) {
  const fileName = filePath.split(/[/\\]/).pop() ?? filePath;
  const stderr = isExecaError(err) ? getStdioString(err.stderr) : undefined;

  const fileSize = await readFileSize(filePath).catch(() => undefined);
  const detail = getFfprobeFailureDetail({ stderr, filePath });

  const reason = {
    missing: i18n.t('The file is no longer at that location. It may have been moved, renamed or deleted.'),
    noPermission: i18n.t('The file could not be read. It may be open in another program, or you may not have permission to read it.'),
    empty: i18n.t('The file is empty. A recording or download that was interrupted can leave a file with no contents.'),
    notMedia: i18n.t('No audio or video could be found in this file. It may be damaged, or not a media file at all.'),
    unknown: i18n.t('ClipPress could not read this file.'),
  }[classifyFfprobeFailure({ stderr, fileSize })];

  return [
    fileName,
    '',
    reason,
    ...(detail != null ? ['', i18n.t('ffprobe: {{detail}}', { detail })] : []),
  ].join('\n');
}

export async function readFileFfprobeMeta(filePath: string) {
  try {
    const result = await runFfprobe([
      '-of', 'json', '-show_chapters', '-show_format', '-show_entries', 'stream', '-i', filePath, '-hide_banner',
    ]);
    const { stdout } = result;

    let parsedJson: FFprobeProbeResult;
    let decoded: string | undefined;
    try {
      // https://github.com/mifi/lossless-cut/issues/1342
      decoded = decodeText(stdout);
      parsedJson = JSON.parse(decoded);
    } catch {
      console.log('ffprobe stdout:', decoded ?? stdout);
      throw new Error('ffprobe returned malformed data');
    }
    const { format, chapters = [] } = parsedJson;
    invariant(format != null);

    const streams = markUndecodableSounds(parsedJson.streams ?? [], () => decodeText(result.stderr)).map((s) => {
      if (/DJI_[^/\\]+SRT$/.test(filePath)) {
        return { ...s, guessedType: 'dji-gps-srt' as const };
      }
      return { ...s, guessedType: undefined };
    });
    return { format, streams, chapters };
  } catch (err) {
    if (isExecaError(err) && err.code == null && err.exitCode != null) {
      throw new UnsupportedFileError(await describeUnreadableFile({ filePath, err }), { cause: err });
    }
    throw err;
  }
}

export type FileFfprobeMeta = Awaited<ReturnType<typeof readFileFfprobeMeta>>;

// The probes of the last few recordings, by exact path, size and modified time: opening one again (Next clip, which the
// background preparation already probed, or a reopen) skips ffprobe, most of the wait before its first frame.
const probedRecordings = new Map<string, Promise<FileFfprobeMeta>>();
const maxProbedRecordings = 8;
/** Changed whenever what `readFileFfprobeMeta` returns changes, so older saved probes aren't used. */
const savedProbeVersion = 1;

function isSavedProbe(value: unknown): value is FileFfprobeMeta {
  if (value == null || typeof value !== 'object') return false;
  const { format, streams, chapters } = value as Record<string, unknown>;
  // One saved before undecodable sounds were marked is made again, only for a recording that may have one.
  return format != null && typeof format === 'object' && Array.isArray(streams) && Array.isArray(chapters) && !hasUncheckedSound(streams);
}

/** The probe saved with the timeline cache by an earlier run (same recording, FFmpeg and format), else ffprobe's. */
// The ffprobe that answers, by path, size and modified time: a replaced one (a new FFmpeg, in place or chosen in
// Settings) doesn't get an older one's answers.
const ffprobeIdentities = new Map<string, Promise<string>>();
function getFfprobeIdentity() {
  const path = getFfprobePath();
  let identity = ffprobeIdentities.get(path);
  if (identity == null) {
    identity = stat(path).then(({ size, mtimeMs }: { size: number, mtimeMs: number }) => `${path}|${size}|${Math.round(mtimeMs)}`, () => path);
    ffprobeIdentities.set(path, identity);
  }
  return identity;
}

async function readFileFfprobeMetaSaved(filePath: string, key: string) {
  const savedKey = `probe-v${savedProbeVersion}|${key}`;
  const saved = await loadProbeFromDisk(savedKey).catch(() => undefined);
  if (isSavedProbe(saved)) return saved;
  const probe = await readFileFfprobeMeta(filePath);
  saveProbe(savedKey, probe).catch((err: unknown) => console.warn('Could not save the probe', err));
  return probe;
}

/** readFileFfprobeMeta, kept for a recording that hasn't changed since (`stats` from a stat of it just now). */
export async function readFileFfprobeMetaCached(filePath: string, stats: { size: number, mtimeMs: number }) {
  const key = `${await getFfprobeIdentity()}|${filePath}|${stats.size}|${Math.round(stats.mtimeMs)}`;
  let probing = probedRecordings.get(key);
  if (probing != null) {
    // The most recently used last, so the oldest goes first.
    probedRecordings.delete(key);
  } else {
    probing = readFileFfprobeMetaSaved(filePath, key);
    // Only a probe that worked is kept.
    probing.catch(() => { if (probedRecordings.get(key) === probing) probedRecordings.delete(key); });
  }
  probedRecordings.set(key, probing);
  while (probedRecordings.size > maxProbedRecordings) probedRecordings.delete(probedRecordings.keys().next().value!);
  // A copy each time: nothing that reads it can change what the next open gets.
  return structuredClone(await probing);
}
export type FileStream = FileFfprobeMeta['streams'][number];

/** The ways to make a JPEG of a video for firstShelfThumbnail, in turn. */
function getThumbnailAttempts(filePath: string, signal: AbortSignal, height: number) {
  const attempt = (seekArgs: string[]) => async () => {
    const { stdout } = await runFfmpeg([
      '-hide_banner',
      '-threads', '1',
      ...seekArgs,
      '-i', filePath,
      '-map', '0:v:0',
      '-an', '-sn', '-dn',
      '-frames:v', '1',
      '-vf', `scale=-2:${height}`,
      '-q:v', '6',
      '-f', 'image2',
      '-c:v', 'mjpeg',
      '-',
    ], { cancelSignal: signal }, { logCli: false });
    return stdout.length > 0 ? URL.createObjectURL(safeCreateBlob(stdout, { type: 'image/jpeg' })) : undefined;
  };
  // With no keyframe after 1 s (a clip shorter than its keyframe interval, or one keyframe at the start), FFmpeg
  // fails having found nothing to encode: then the first frame. A recording damaged at the start fails both: then a
  // frame 80% of the way in (an instant replay's action is near its end anyway).
  // Its length is read only then.
  const lateTry = async () => {
    const duration: number | undefined = await getDuration(filePath);
    return duration != null && duration > 2 ? attempt(['-ss', (duration * 0.8).toFixed(3)])() : undefined;
  };
  return { keyframe: attempt(['-skip_frame', 'nokey', '-ss', '1']), first: attempt([]), late: lateTry };
}

/**
 * A small frame for the shelf: the first keyframe a second in (or the first frame of a shorter video). Keyframes
 * only and one decoding thread: most of the time goes on starting FFmpeg and opening the file, and a single
 * thread skips setting up a pool per process when several run at once. Hardware decoding was slower here (its
 * set-up costs more than decoding one frame).
 */
export async function renderShelfThumbnail(filePath: string, signal: AbortSignal) {
  // Twice the shelf's 36 px, for sharp thumbnails on a 2x display.
  const { keyframe, first, late } = getThumbnailAttempts(filePath, signal, 72);
  return firstShelfThumbnail([keyframe, first, late], signal);
}

/**
 * An exported file's picture (a blob URL), as big as the card after an export shows it, and its length, from one FFmpeg
 * run; only a file that gives no picture that way takes the shelf's other two. No length where only ffprobe can tell it.
 */
export async function readExportedFile(filePath: string, signal: AbortSignal) {
  const height = 270;
  let log = '';
  const inOneRun = async () => {
    try {
      const { stdout, stderr } = await runFfmpeg(getExportedPictureArgs({ filePath, height }), { cancelSignal: signal }, { logCli: false });
      log = getStdioString(stderr);
      return stdout.length > 0 ? URL.createObjectURL(safeCreateBlob(getLastJpeg(stdout), { type: 'image/jpeg' })) : undefined;
    } catch (err) {
      if (isExecaError(err)) log = getStdioString(err.stderr) ?? '';
      throw err;
    }
  };
  const { first, late } = getThumbnailAttempts(filePath, signal, height);
  const thumbnail = await firstShelfThumbnail([inOneRun, ...[first, late].map((attempt) => async () => (hasNoPicture(log) ? undefined : attempt()))], signal);
  return { thumbnail, duration: parseExportedDuration(log) };
}

export async function extractSubtitleTrack(filePath: string, streamId: number) {
  const args = [
    '-hide_banner',
    '-i', filePath,
    '-map', `0:${streamId}`,
    '-f', 'srt',
    '-',
  ];

  const { stdout } = await runFfmpeg(args);
  return decodeText(stdout);
}

export async function extractSubtitleTrackToSegments(filePath: string, streamId: number) {
  const srt = await extractSubtitleTrack(filePath, streamId);
  return parseSrtToSegments(srt);
}

export async function extractSrtGpsTrack(filePath: string, streamId: number) {
  const srt = await extractSubtitleTrack(filePath, streamId);
  return parseSrt(srt);
}

export async function extractSubtitleTrackVtt(filePath: string, streamId: number) {
  const args = [
    '-hide_banner',
    '-i', filePath,
    '-map', `0:${streamId}`,
    '-f', 'webvtt',
    '-',
  ];

  const { stdout } = await runFfmpeg(args);

  const blob = safeCreateBlob(stdout, { type: 'text/vtt' });
  return URL.createObjectURL(blob);
}

/** How often the waveform is redrawn while it's being made. */
const peaksUpdateMs = 100;

/**
 * The audio track's waveform (see audioPeaks.ts): low-rate mono samples, reduced to peaks as FFmpeg makes them.
 * `onPeaks` gets the waveform so far as it fills in (every 100 ms or so), and the whole of it at the end.
 */
export async function renderAudioPeaks({ filePath, streamIndex, duration, signal, onPeaks }: {
  filePath: string,
  streamIndex: number | undefined,
  duration: number,
  signal: AbortSignal,
  onPeaks: (peaks: AudioPeaks) => void,
}) {
  const sampleRate = getPeaksSampleRate(duration);
  const reader = new AudioPeaksReader(sampleRate, getPeaksBucketSeconds(duration));
  let shownAt = -Infinity;
  await runFfmpegStreaming(getPeaksArgs({ filePath, streamIndex, sampleRate }), {
    signal,
    onOutput: (stdout: Uint8Array) => {
      if (signal.aborted) return;
      reader.push(stdout);
      if (performance.now() - shownAt < peaksUpdateMs) return;
      shownAt = performance.now();
      onPeaks(reader.peaks);
    },
  });
  if (!signal.aborted) onPeaks(reader.peaks);
}

/**
 * One pass of the timeline filmstrip (arguments from filmstrip.ts): each frame is handed to `onFrame` as soon as
 * FFmpeg has made it. Resolves with the number of frames once FFmpeg is done.
 */
export async function streamFilmstripFrames({ args, timeOffset, signal, onFrame }: {
  args: string[],
  timeOffset: number,
  signal: AbortSignal,
  onFrame: (frame: FilmstripFrame & { aspect: number | undefined }) => void,
}) {
  const reader = new FilmstripStreamReader(timeOffset);
  let count = 0;
  try {
    await runFfmpegStreaming(args, {
      signal,
      // Only the lines about frames (showinfo's): not the rest of FFmpeg's log.
      stderrIncludes: 'pts_time:',
      onOutput: (stdout: Uint8Array, stderrLines: string[]) => {
        // What a stopped FFmpeg sent before it went isn't wanted.
        if (signal.aborted) return;
        reader.push(stdout, stderrLines).forEach(({ time, image, aspect }) => {
          count += 1;
          const blob = safeCreateBlob(image, { type: 'image/jpeg' });
          onFrame({ time, aspect, url: URL.createObjectURL(blob), blob });
        });
      },
    });
  } catch (err) {
    // Stopped (the recording closed, or the Abort button) rather than failed.
    if (isAbortedError(err)) throw Object.assign(new Error('Filmstrip pass stopped'), { name: 'AbortError' });
    throw err;
  }
  return count;
}

export function isIphoneHevc(format: FFprobeFormat, streams: FFprobeStream[]) {
  if (!streams.some((s) => s.codec_name === 'hevc')) return false;
  const makeTag = format.tags && format.tags['com.apple.quicktime.make'];
  const modelTag = format.tags && format.tags['com.apple.quicktime.model'];
  return (makeTag === 'Apple' && modelTag?.startsWith('iPhone'));
}

export function isProblematicAvc1(outFormat: string | undefined, streams: FFprobeStream[]) {
  // it seems like this only happens for files that are also 4.2.2 10bit (yuv422p10le)
  // https://trac.ffmpeg.org/wiki/Chroma%20Subsampling
  return isMov(outFormat) && streams.some((s) => s.codec_name === 'h264' && s.codec_tag === '0x31637661' && s.codec_tag_string === 'avc1' && s.pix_fmt === 'yuv422p10le');
}

function parseFfprobeFps(stream: FFprobeStream) {
  const match = typeof stream.avg_frame_rate === 'string' && stream.avg_frame_rate.match(/^(\d+)\/(\d+)$/);
  if (!match) return undefined;
  const num = parseInt(match[1]!, 10);
  const den = parseInt(match[2]!, 10);
  if (den > 0) return num / den;
  return undefined;
}

export function getStreamFps(stream: FFprobeStream) {
  if (stream.codec_type === 'video') {
    const fps = parseFfprobeFps(stream);
    return fps;
  }
  if (stream.codec_type === 'audio') {
    // eslint-disable-next-line unicorn/no-lonely-if
    if (typeof stream.sample_rate === 'string') {
      const sampleRate = parseInt(stream.sample_rate, 10);
      if (!Number.isNaN(sampleRate) && sampleRate > 0) {
        if (stream.codec_name === 'mp3') {
          // https://github.com/mifi/lossless-cut/issues/1754#issuecomment-1774107468
          const frameSize = 1152;
          return sampleRate / frameSize;
        }
        if (stream.codec_name === 'aac') {
          // https://stackoverflow.com/questions/59173435/aac-packet-size
          const frameSize = 1024;
          return sampleRate / frameSize;
        }
      }
    }
  }
  return undefined;
}


function parseTimecode(str: string, frameRate?: number | undefined) {
  // console.log(str, frameRate);
  const t = Timecode(str, frameRate ? parseFloat(frameRate.toFixed(3)) as FRAMERATE : undefined);
  if (!t) return undefined;
  const seconds = ((t.hours * 60) + t.minutes) * 60 + t.seconds + (t.frames / t.frameRate);
  return Number.isFinite(seconds) ? seconds : undefined;
}

export function getTimecodeFromStreams(streams: FFprobeStream[]) {
  console.log('Trying to load timecode');
  let foundTimecode: number | undefined;
  streams.find((stream) => {
    try {
      if (stream.tags && stream.tags['timecode']) {
        const fps = getStreamFps(stream);
        foundTimecode = parseTimecode(stream.tags['timecode'], fps);
        console.log('Loaded timecode', stream.tags['timecode'], 'from stream', stream.index);
        return true;
      }
      return undefined;
    } catch {
      // console.warn('Failed to parse timecode from file streams', err);
      return undefined;
    }
  });
  return foundTimecode;
}

const ffprobeVersionSchema = z.object({
  program_version: z.object({
    version: z.string(),
    // not sure if these are always present, so make them optional for now:
    copyright: z.string().optional(),
    compiler_ident: z.string().optional(),
    configuration: z.string().optional(),
  }),
});

/** FFmpeg or FFprobe isn't where ClipPress looks for it (e.g. a custom FFmpeg folder without one of them). */
export class FfExecutableNotFoundError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`Not found: ${path}`);
    this.name = 'FfExecutableNotFoundError';
    this.path = path;
  }
}

async function assertFfExists(cmd: 'ffmpeg' | 'ffprobe') {
  try {
    await checkFfExists(cmd);
  } catch (err) {
    // Named after the one that's missing, not always ffmpeg.exe.
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') throw new FfExecutableNotFoundError(cmd === 'ffmpeg' ? getFfmpegPath() : getFfprobePath());
    throw err;
  }
}

export async function runFfmpegStartupCheck() {
  await assertFfExists('ffmpeg');
  await assertFfExists('ffprobe');

  // will throw if exit code != 0
  const { stderr: ffmpegStderr } = await runFfmpeg(['-f', 'lavfi', '-i', 'nullsrc=s=256x256:d=1', '-f', 'null', '-']);
  console.log('FFmpeg startup check output:', decodeText(ffmpegStderr));
  const { stdout: ffprobeStout } = await runFfprobe(['-v', '0', '-of', 'json', '-show_program_version']);
  return ffprobeVersionSchema.parse(JSON.parse(decodeText(ffprobeStout)));
}

const heldSounds = new Map<string, Promise<boolean>>();
/**
 * Whether a file of this type can hold a sound copied as it is, asked of FFmpeg itself: it writes one packet of it, to
 * nowhere. Only for sounds it can't decode (any other is encoded where a file type doesn't take it, or kept as it was).
 */
export async function canFormatHoldSound({ filePath, stream, outFormat, signal }: {
  filePath: string,
  stream: Pick<FFprobeStream, 'index' | 'codec_name' | 'codec_tag'>,
  outFormat: string,
  signal?: AbortSignal | undefined,
}): Promise<boolean> {
  const key = `${outFormat}|${stream.codec_name}|${stream.codec_tag}`;
  let held = heldSounds.get(key);
  if (held == null) {
    held = runFfmpeg([
      '-hide_banner', '-i', filePath, '-map', `0:${stream.index}`, '-c', 'copy', '-frames:a', '1',
      // Written front to back: there's nothing to seek in.
      ...(isMov(outFormat) ? ['-movflags', 'empty_moov+default_base_moof'] : []),
      '-f', outFormat, '-y', isWindows ? 'NUL' : '/dev/null',
    ], { ...(signal != null && { cancelSignal: signal }) }).then(() => true, (err: unknown) => {
      if (isExecaError(err) && isMuxNotSupported(err)) return false;
      // It couldn't be tried: the export finds out, and the next one asks again.
      heldSounds.delete(key);
      if (signal?.aborted) throw err;
      console.warn('Could not check whether the file type holds the sound', outFormat, err);
      return true;
    });
    heldSounds.set(key, held);
  }
  try {
    return await held;
  } catch (err) {
    // Cancelled: by whoever asked first, if not by this one.
    if (signal?.aborted) throw err;
    return canFormatHoldSound({ filePath, stream, outFormat, signal });
  }
}

// https://superuser.com/questions/543589/information-about-ffmpeg-command-line-options
export const getExperimentalArgs = (ffmpegExperimental: boolean) => (ffmpegExperimental ? ['-strict', 'experimental'] : []);

export const getVideoTimescaleArgs = (videoTimebase: number | undefined) => (videoTimebase != null ? ['-video_track_timescale', String(videoTimebase)] : []);
