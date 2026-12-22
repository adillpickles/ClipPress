import { join } from 'node:path';
import { access, stat } from 'node:fs/promises';
import readline from 'node:readline';
import { constants as osConstants, setPriority } from 'node:os';
import type { Options as ExecaOptions, ResultPromise } from 'execa';
import assert from 'node:assert';
import type { Readable } from 'node:stream';
// eslint-disable-next-line import/no-extraneous-dependencies
import { app, clipboard, ClipboardItem, nativeImage } from 'electron';

import { platform, arch, isWindows, isLinux } from './util.js';
import type { CaptureFormat, FfmpegHwAccel, Waveform } from '../common/types.js';
import type { FFprobeFormat } from '../common/ffprobe.js';
import isDev from './isDev.js';
import logger from './logger.js';
import { parseFfmpegProgressLine } from './progress.js';
import { formatFfmpegNumber, getHwaccelArgs, parseFfprobeDuration } from '../common/util.js';
import { getFfmpegJpegQuality } from './ffmpegUtil.js';
import { withCancelId } from './ffmpegCancel.js';
import findSourceFileCollision from '../common/sourceFileIdentity.js';

export { abortFfmpeg } from './ffmpegCancel.js';


// cannot use process.kill: https://github.com/sindresorhus/execa/issues/1177
const runningFfmpegs = new Set<{
  process: ResultPromise<Omit<ExecaOptions, 'encoding'> & { encoding: 'buffer' }>,
  abortController: AbortController,
}>();
// setInterval(() => console.log(runningFfmpegs.size), 1000);

let customFfPath: string | undefined;

// Note that this does not work on MAS because of sandbox restrictions
export function setCustomFfPath(path: string | undefined) {
  customFfPath = path;
}

function escapeCliArg(arg: string) {
  // todo change String(arg) => arg when ts no-implicit-any is turned on
  if (isWindows) {
    // https://github.com/mifi/lossless-cut/issues/2151
    return /[\s"&<>^|]/.test(arg) ? `"${String(arg).replaceAll('"', '""')}"` : arg;
  }
  return /[^\w-]/.test(arg) ? `'${String(arg).replaceAll("'", '\'"\'"\'')}'` : arg;
}

export function getFfCommandLine(cmd: string, args: readonly string[]) {
  return `${cmd} ${args.map((arg) => escapeCliArg(arg)).join(' ')}`;
}

function getFfPath(cmd: string) {
  const exeName = isWindows ? `${cmd}.exe` : cmd;

  if (customFfPath) return join(customFfPath, exeName);

  if (app.isPackaged) {
    return join(process.resourcesPath, exeName);
  }

  // local dev
  const components = ['ffmpeg', `${platform}-${arch}`];
  if (isWindows || isLinux) components.push('lib');
  components.push(exeName);
  return join(...components);
}

// Used by the startup check to fail fast with a proper ENOENT if the executable doesn't exist.
// On Windows, cross-spawn (used by execa) otherwise runs the command through cmd.exe when it can't find the executable
// (e.g. a custom FFmpeg folder without ffmpeg.exe), which fails with a confusing exit code 1 instead
export async function checkFfExists(cmd: 'ffmpeg' | 'ffprobe') {
  await access(getFfPath(cmd)); // throws with code ENOENT if it doesn't exist
}

export const getFfprobePath = () => getFfPath('ffprobe');
/**
 * Do not use directly when running ffmpeg, because we need to add certain options before running, like `LD_LIBRARY_PATH` on linux.
 */
export const getFfmpegPath = () => getFfPath('ffmpeg');

export function abortFfmpegs() {
  logger.info('Aborting', runningFfmpegs.size, 'ffmpeg process(es)');
  runningFfmpegs.forEach((process) => {
    process.abortController.abort();
  });
}

function handleProgress(
  process: { stderr: Readable | null },
  duration: number | undefined,
  onProgress: (a: number) => void,
  customMatcher?: (a: string) => void,
) {
  if (!onProgress) return;
  if (process.stderr == null) return;
  onProgress(0);

  const rl = readline.createInterface({ input: process.stderr });
  rl.on('line', (line) => {
    // console.log('progress', line);

    try {
      const progress = parseFfmpegProgressLine({ line, customMatcher, duration });
      if (progress != null) {
        onProgress(progress);
      }
    } catch (err) {
      logger.error('Failed to parse ffmpeg progress line:', err instanceof Error ? err.message : err);
    }
  });
}

function getExecaOptions<T extends ExecaOptions>({ env, cancelSignal, ...rest }: T) {
  const execaOptions: Pick<ExecaOptions, 'env'> = {
    ...(cancelSignal != null && { cancelSignal }),
    ...rest,
    env: {
      ...env,
      // https://github.com/mifi/lossless-cut/issues/1143#issuecomment-1500883489
      ...(isLinux && !isDev && !customFfPath && { LD_LIBRARY_PATH: process.resourcesPath }),
    },
  };
  return execaOptions as T;
}

function getExecaBufferOptions(opts: ExecaOptions = {}) {
  const execaOptions: Pick<ExecaOptions, 'env'> & { encoding: 'buffer' } = {
    ...getExecaOptions(opts),
    ...opts,
    encoding: 'buffer' as const,
  };
  return execaOptions;
}

// todo collect warnings from ffmpeg output and show them after export? example: https://github.com/mifi/lossless-cut/issues/1469
/*
 * execa takes about 80 ms to load, so it isn't loaded while the app starts: index.ts loads it right after the window
 * is created, and every function here that starts a process awaits it first.
 */
let execaModule: typeof import('execa') | undefined;
let execaLoading: Promise<typeof import('execa')> | undefined;
export function loadExeca() {
  execaLoading ??= import('execa').then((module) => {
    execaModule = module;
    return module;
  });
  return execaLoading;
}
function getExeca() {
  if (execaModule == null) throw new Error('execa is not loaded yet');
  return execaModule.execa;
}

function runFfmpegProcess(args: readonly string[], customExecaOptions?: ExecaOptions, additionalOptions?: { logCli?: boolean }) {
  const ffmpegPath = getFfmpegPath();
  const { logCli = true } = additionalOptions ?? {};
  if (logCli) logger.info(getFfCommandLine('ffmpeg', args));

  const abortController = new AbortController();
  const callerSignal = customExecaOptions?.cancelSignal;
  const abort = () => abortController.abort();
  // The caller's signal (one of this process's: a renderer's can't cross over, see ffmpegCancel.ts) and the
  // global Abort button both stop it.
  callerSignal?.addEventListener('abort', abort, { once: true });
  if (callerSignal?.aborted) abort();
  const process = getExeca()(ffmpegPath, args, getExecaBufferOptions({ ...customExecaOptions, cancelSignal: abortController.signal }));

  const wrapped = { process, abortController };

  (async () => {
    runningFfmpegs.add(wrapped);
    try {
      await process;
    } catch {
      // ignored here
    } finally {
      runningFfmpegs.delete(wrapped);
      callerSignal?.removeEventListener('abort', abort);
    }
  })();
  return process;
}

/** abortFfmpeg(cancelId) stops it. */
export const runFfmpegConcat = ({ ffmpegArgs, concatTxt, totalDuration, onProgress, cancelId }: {
  ffmpegArgs: string[],
  concatTxt: string,
  totalDuration: number,
  onProgress: (a: number) => void,
  cancelId?: string | undefined,
}) => withCancelId(cancelId, async (cancelSignal) => {
  await loadExeca();
  const process = runFfmpegProcess(ffmpegArgs, cancelSignal != null ? { cancelSignal } : undefined);

  handleProgress(process, totalDuration, onProgress);

  assert(process.stdin != null);
  process.stdin.end(concatTxt);

  return process;
});

/** abortFfmpeg(cancelId) stops it. */
export const runFfmpegWithProgress = ({ ffmpegArgs, duration, onProgress, cancelId }: {
  ffmpegArgs: string[],
  duration?: number | undefined,
  onProgress: (a: number) => void,
  cancelId?: string | undefined,
}) => withCancelId(cancelId, async (cancelSignal) => {
  await loadExeca();
  // FFmpeg reports how far it is every 0.5 s by default, so a bar sat at 0% for most of a second at the start of every
  // export; every 0.1 s, the first report comes ~0.3 s sooner and the bar fills smoothly (no slower to run).
  const process = runFfmpegProcess(['-stats_period', '0.1', ...ffmpegArgs], cancelSignal != null ? { cancelSignal } : undefined);
  assert(process.stderr != null);
  handleProgress(process, duration, onProgress);
  return process;
});

/**
 * Runs FFmpeg and hands over its output as it comes rather than all at the end (e.g. each image of the timeline
 * filmstrip as soon as it's made): new stdout bytes and the stderr lines containing `stderrIncludes` (none without
 * it), at most every 20 ms so a busy FFmpeg doesn't flood the renderer with messages. Settles when FFmpeg exits;
 * abortFfmpeg(cancelId) stops it.
 */
export const runFfmpegStreaming = (args: readonly string[], { cancelId, onOutput, stderrIncludes }: {
  cancelId: string | undefined,
  onOutput: (stdout: Uint8Array, stderrLines: string[]) => void,
  stderrIncludes?: string | undefined,
}) => withCancelId(cancelId, async (cancelSignal) => {
  await loadExeca();
  const process = runFfmpegProcess(args, { ...(cancelSignal != null && { cancelSignal }), buffer: false }, { logCli: false });
  // The timeline's pictures are made while the recording opens and plays: below normal priority, the player and the
  // UI come first (with all of FFmpeg's decoding threads at normal priority, the page could miss frames for 0.3 s),
  // and so do other programs, such as a game.
  if (process.pid != null) {
    try {
      setPriority(process.pid, osConstants.priority.PRIORITY_BELOW_NORMAL);
    } catch (err) {
      logger.warn('Could not lower the priority of FFmpeg', err);
    }
  }
  let stdout: Buffer[] = [];
  let stderrLines: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    timer = undefined;
    if (stdout.length === 0 && stderrLines.length === 0) return;
    // Positional: a Buffer and an array of strings cross to the renderer as values.
    onOutput(Buffer.concat(stdout), stderrLines);
    stdout = [];
    stderrLines = [];
  };
  const schedule = () => {
    timer ??= setTimeout(flush, 20);
  };
  process.stdout?.on('data', (chunk: Buffer) => {
    stdout.push(chunk);
    schedule();
  });
  if (process.stderr != null) {
    readline.createInterface({ input: process.stderr }).on('line', (line) => {
      if (stderrIncludes == null || !line.includes(stderrIncludes)) return;
      stderrLines.push(line);
      schedule();
    });
  }
  try {
    await process;
  } finally {
    clearTimeout(timer);
    flush();
  }
});

export async function runFfprobe(args: readonly string[], { timeout = isDev ? 10000 : 30000, logCli = true } = {}) {
  const ffprobePath = getFfprobePath();
  if (logCli) logger.info(getFfCommandLine('ffprobe', args));
  await loadExeca();
  const ps = getExeca()(ffprobePath, args, getExecaBufferOptions());
  const timer = setTimeout(() => {
    logger.warn('killing timed out ffprobe');
    ps.kill();
  }, timeout);
  try {
    return await ps;
  } finally {
    clearTimeout(timer);
  }
}

async function renderWaveformPngProcesses({ filePath, start, duration, resample, color, streamIndex, timeout, signal }: {
  filePath: string,
  start?: number | undefined,
  duration?: number | undefined,
  resample?: number | undefined,
  color: string,
  streamIndex: number,
  timeout?: number | undefined,
  signal?: AbortSignal | undefined,
}): Promise<Waveform> {
  await loadExeca();
  const args1 = [
    '-hide_banner',
    '-i', filePath,
    '-vn',
    '-map', `0:${streamIndex}`,
    ...(start != null ? ['-ss', formatFfmpegNumber(start)] : []),
    ...(duration != null ? ['-t', formatFfmpegNumber(duration)] : []),
    ...(resample != null ? [
      // the operation is faster if we resample
      // the higher the resample rate, the faster the resample
      // but the slower the showwavespic operation will be...
      // https://github.com/mifi/lossless-cut/issues/260#issuecomment-605603456
      '-c:a', 'pcm_s32le',
      '-ar', String(resample),
    ] : [
      '-c', 'copy',
    ]),
    '-f', 'matroska', // mpegts doesn't support vorbis etc
    '-',
  ];

  const args2 = [
    '-hide_banner',
    '-i', '-',
    '-filter_complex', `showwavespic=s=2000x300:scale=lin:filter=peak:split_channels=1:colors=${color}`,
    '-frames:v', '1',
    '-vcodec', 'png',
    '-f', 'image2',
    '-',
  ];

  logger.info(`${getFfCommandLine('ffmpeg', args1)} | \n${getFfCommandLine('ffmpeg', args2)}`);

  let ps1: ResultPromise<{ encoding: 'buffer' }> | undefined;
  let ps2: ResultPromise<{ encoding: 'buffer' }> | undefined;
  try {
    const options = { ...(timeout != null && { timeout }), ...(signal != null && { cancelSignal: signal }) };
    ps1 = runFfmpegProcess(args1, { buffer: false, ...options }, { logCli: false });
    ps2 = runFfmpegProcess(args2, options, { logCli: false });
    assert(ps1.stdout != null);
    assert(ps2.stdin != null);
    ps1.stdout.pipe(ps2.stdin);

    const [, { stdout }] = await Promise.all([ps1, ps2]);

    return {
      buffer: Buffer.from(stdout),
    };
  } catch (err) {
    ps1?.kill();
    ps2?.kill();
    throw err;
  }
}

/** abortFfmpeg(cancelId) stops it. */
export const renderWaveformPng = ({ cancelId, ...rest }: Omit<Parameters<typeof renderWaveformPngProcesses>[0], 'signal'> & { cancelId?: string | undefined }) => (
  withCancelId(cancelId, (signal) => renderWaveformPngProcesses({ ...rest, signal }))
);

const getInputSeekArgs = ({ filePath, from, to }: { filePath: string, from?: number | undefined, to?: number | undefined }) => [
  ...(from != null ? ['-ss', formatFfmpegNumber(from)] : []),
  '-i', filePath,
  ...(from != null && to != null ? ['-t', formatFfmpegNumber(to - from)] : []),
];

export function mapTimesToSegments(times: number[], includeLast: boolean) {
  const segments: { start: number, end: number | undefined }[] = [];
  for (let i = 0; i < times.length; i += 1) {
    const start = times[i];
    const end = times[i + 1];
    if (start != null) {
      if (end != null) {
        segments.push({ start, end });
      } else if (includeLast) {
        segments.push({ start, end }); // end undefined is allowed (means until end of video)
      }
    }
  }
  return segments;
}

interface DetectedSegment {
  start: number,
  end: number,
}

// https://stackoverflow.com/questions/35675529/using-ffmpeg-how-to-do-a-scene-change-detection-with-timecode
export async function detectSceneChanges({ filePath, streamId, minChange, onProgress, onSegmentDetected, from, to, ffmpegHwaccel }: {
  filePath: string,
  streamId: number | undefined
  minChange: number | string,
  onProgress: (p: number) => void,
  onSegmentDetected: (p: DetectedSegment) => void,
  from: number,
  to: number,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  await loadExeca();
  const args = [
    '-hide_banner',
    ...getHwaccelArgs(ffmpegHwaccel),
    ...getInputSeekArgs({ filePath, from, to }),
    '-map', streamId != null ? `0:${streamId}` : 'v:0',
    '-filter:v', `select='gt(scene,${minChange})',metadata=print:file=-:direct=1`, // direct=1 to flush stdout immediately
    '-f', 'null', '-',
  ];
  const process = runFfmpegProcess(args, { buffer: false });

  handleProgress(process, to - from, onProgress);

  assert(process.stdout != null);
  const rl = readline.createInterface({ input: process.stdout });

  let lastTime: number | undefined;

  rl.on('line', (line) => {
    // eslint-disable-next-line unicorn/better-regex
    const match = line.match(/^frame:\d+\s+pts:\d+\s+pts_time:([\d.]+)/);
    if (!match) return;
    const time = parseFloat(match[1]!);
    if (!Number.isNaN(time)) {
      if (lastTime != null && time > lastTime) {
        onSegmentDetected({ start: from + lastTime, end: from + time });
      }
      lastTime = time;
    }
  });

  await process;

  return { ffmpegArgs: args };
}

async function detectIntervals({ filePath, customArgs, onProgress, onSegmentDetected, from, to, matchLineTokens, boundingMode, ffmpegHwaccel }: {
  filePath: string,
  customArgs: string[],
  onProgress: (p: number) => void,
  onSegmentDetected: (p: DetectedSegment) => void,
  from: number,
  to: number,
  matchLineTokens: (line: string) => DetectedSegment | undefined,
  boundingMode: boolean,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  await loadExeca();
  const args = [
    '-hide_banner',
    ...getHwaccelArgs(ffmpegHwaccel),
    ...getInputSeekArgs({ filePath, from, to }),
    ...customArgs,
    '-f', 'null', '-',
  ];
  const process = runFfmpegProcess(args, { buffer: false });

  let lastMidpoint: number | undefined;

  function customMatcher(line: string) {
    const match = matchLineTokens(line);
    if (match == null) return;
    const { start, end } = match;

    if (boundingMode) {
      onSegmentDetected({ start: from + start, end: from + end });
    } else {
      const midpoint = start + ((end - start) / 2);

      onSegmentDetected({ start: from + (lastMidpoint ?? 0), end: from + midpoint });
      lastMidpoint = midpoint;
    }
  }

  handleProgress(process, to - from, onProgress, customMatcher);

  await process;

  if (!boundingMode && lastMidpoint != null) {
    onSegmentDetected({
      start: from + lastMidpoint,
      end: to,
    });
  }

  return { ffmpegArgs: args };
}

const mapFilterOptions = (options: Record<string, string>) => Object.entries(options).map(([key, value]) => `${key}=${value}`).join(':');

export async function blackDetect({ streamId, filterOptions, ...rest }: {
  filePath: string,
  streamId: number | undefined,
  filterOptions: Record<string, string>,
  boundingMode: boolean,
  onProgress: (p: number) => void,
  onSegmentDetected: (p: DetectedSegment) => void,
  from: number,
  to: number,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  return detectIntervals({
    ...rest,
    matchLineTokens: (line) => {
      // eslint-disable-next-line unicorn/better-regex
      const match = line.match(/^[blackdetect\s*@\s*0x[0-9a-f]+] black_start:([\d\\.]+) black_end:([\d\\.]+) black_duration:[\d\\.]+/);
      if (!match) {
        return undefined;
      }
      const start = parseFloat(match[1]!);
      const end = parseFloat(match[2]!);
      if (Number.isNaN(start) || Number.isNaN(end)) {
        return undefined;
      }
      if (start < 0 || end <= 0 || start >= end) {
        return undefined;
      }
      return { start, end };
    },
    customArgs: [
      '-map', streamId != null ? `0:${streamId}` : 'v:0',
      '-filter:v', `blackdetect=${mapFilterOptions(filterOptions)}`,
    ],
  });
}

export async function silenceDetect({ streamId, filterOptions, ...rest }: {
  filePath: string,
  streamId: number | undefined,
  filterOptions: Record<string, string>,
  boundingMode: boolean,
  onProgress: (p: number) => void,
  onSegmentDetected: (p: DetectedSegment) => void,
  from: number, to: number,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  return detectIntervals({
    ...rest,
    matchLineTokens: (line) => {
      // eslint-disable-next-line unicorn/better-regex
      const match = line.match(/^[silencedetect\s*@\s*0x[0-9a-f]+] silence_end: ([\d\\.]+)[|\s]+silence_duration: ([\d\\.]+)/);
      if (!match) {
        return undefined;
      }
      const end = parseFloat(match[1]!);
      const silenceDuration = parseFloat(match[2]!);
      if (Number.isNaN(end) || Number.isNaN(silenceDuration)) {
        return undefined;
      }
      const start = end - silenceDuration;
      if (start < 0 || end <= 0 || start >= end) {
        return undefined;
      }
      return { start, end };
    },
    customArgs: [
      '-map', streamId != null ? `0:${streamId}` : 'a:0',
      '-filter:a', `silencedetect=${mapFilterOptions(filterOptions)}`,
    ],
  });
}

function getQualityOpts({ captureFormat, quality }: { captureFormat: CaptureFormat, quality: number }) {
  if (captureFormat === 'jpeg') return ['-q:v', String(getFfmpegJpegQuality(quality))];
  if (captureFormat === 'webp') return ['-q:v', String(Math.max(0, Math.min(100, Math.round(quality * 100))))];
  return [];
}

function getCodecOpts(captureFormat: CaptureFormat) {
  if (captureFormat === 'webp') return ['-c:v', 'libwebp']; // else we get only a single file for webp https://github.com/mifi/lossless-cut/issues/1693
  return [];
}

export async function captureFrames({ from, to, videoPath, outPathTemplate, quality, filter, framePts, onProgress, captureFormat }: {
  from: number,
  to?: number | undefined,
  videoPath: string,
  outPathTemplate: string,
  quality: number,
  filter?: string | undefined,
  framePts?: boolean | undefined,
  onProgress: (p: number) => void,
  captureFormat: CaptureFormat,
}) {
  await loadExeca();
  const args = [
    '-ss', formatFfmpegNumber(from),
    '-i', videoPath,
    ...(to != null ? ['-t', formatFfmpegNumber(Math.max(0, to - from))] : []),
    ...getQualityOpts({ captureFormat, quality }),
    // only apply filter for non-markers
    ...(to == null
      ? [
        '-frames:v', '1', // for markers, just capture 1 frame
      ] : (
        // for segments (non markers), apply filter (but only if there is one)
        filter != null ? [
          '-vf', filter,
          // https://superuser.com/questions/1336285/use-ffmpeg-for-thumbnail-selections
          ...(framePts ? ['-frame_pts', '1'] : []),
          '-fps_mode', 'passthrough', // else we get a ton of duplicates (thumbnail filter). `-vsync` is removed in FFmpeg 9
        ] : [])
    ),
    ...getCodecOpts(captureFormat),
    '-f', 'image2',
    '-y', outPathTemplate,
  ];

  const process = runFfmpegProcess(args, { buffer: false });

  if (to != null) {
    handleProgress(process, to - from, onProgress);
  }

  await process;

  onProgress(1);

  return args;
}

function getCaptureFrameArgs({ timestamp, videoPath, quality, captureFormat }: {
  timestamp: number,
  videoPath: string,
  quality: number,
  captureFormat: CaptureFormat,
}) {
  return [
    '-ss', formatFfmpegNumber(timestamp),
    '-i', videoPath,
    '-frames:v', '1',
    // each format has its own quality scale (JPEG's 2-31 made a WebP capture very low quality)
    ...getQualityOpts({ captureFormat, quality }),
  ];
}

export async function captureFrameToClipboard({ timestamp, videoPath, quality }: {
  timestamp: number,
  videoPath: string,
  quality: number,
}) {
  await loadExeca();
  const args = [
    ...getCaptureFrameArgs({ timestamp, videoPath, quality, captureFormat: 'jpeg' }),
    '-c:v', 'mjpeg',
    '-f', 'image2',
    '-',
  ];
  const { stdout } = await runFfmpegProcess(args);

  // As PNG: since Electron 44 the clipboard takes web-style items, and an image item has to be PNG.
  const png = nativeImage.createFromBuffer(Buffer.from(stdout)).toPNG();
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
}

export async function captureFrameToFile({ timestamp, videoPath, outPath, quality, captureFormat }: {
  timestamp: number,
  videoPath: string,
  outPath: string,
  quality: number,
  captureFormat: CaptureFormat,
}) {
  await loadExeca();
  const collision = await findSourceFileCollision({ outPaths: [outPath], protectedPaths: [videoPath], stat: (path) => stat(path, { bigint: true }) });
  if (collision != null) throw new Error('ClipPress will not save a frame onto its source file.');
  const args = [
    ...getCaptureFrameArgs({ timestamp, videoPath, quality, captureFormat }),
    '-y', outPath,
  ];
  await runFfmpegProcess(args);
  return args;
}


async function readFormatData(filePath: string): Promise<FFprobeFormat> {
  logger.info('readFormatData', filePath);

  const { stdout } = await runFfprobe([
    '-of', 'json', '-show_format', '-i', filePath, '-hide_banner',
  ]);
  return JSON.parse(new TextDecoder().decode(stdout)).format;
}

export async function getDuration(filePath: string) {
  return parseFfprobeDuration((await readFormatData(filePath)).duration);
}

const enableLog = false;
const encode = true;

export function createMediaSourceProcess({ path, videoStreamIndex, audioStreamIndexes, audioGainByStreamId, seekTo, size, fps, rotate, forceColorspace, ffmpegHwaccel }: {
  path: string,
  videoStreamIndex?: number | undefined,
  audioStreamIndexes: number[],
  audioGainByStreamId: Record<number, number>,
  seekTo: number,
  size?: number | undefined,
  fps?: number | undefined,
  rotate: number | undefined,
  forceColorspace?: boolean | undefined,
  ffmpegHwaccel: FfmpegHwAccel,
}) {
  function getFilters() {
    const graph: string[] = [];

    if (videoStreamIndex != null) {
      const videoFilters: string[] = [];

      // we need to reduce the color space to bt709 for compatibility with most OS'es and hardware combinations
      // especially because of this bug https://github.com/electron/electron/issues/47947
      // see also https://www.reddit.com/r/ffmpeg/comments/jlk2zn/how_to_encode_using_bt709/

      const getScaleFilter = () => {
        const scaleFilterOptions: string[] = [];

        if (size != null) scaleFilterOptions.push(`${size}:${size}:flags=lanczos:force_original_aspect_ratio=decrease:force_divisible_by=2`);
        scaleFilterOptions.push('in_color_matrix=auto:in_range=auto:out_color_matrix=bt709:out_range=tv');

        if (scaleFilterOptions.length === 0) return [];
        return [
          // scale down first to reduce processing load
          `scale=${scaleFilterOptions.join(':')}`,
          'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
          // 'setparams=auto:tv:bt709:bt709:bt709:auto',
        ];
      };

      videoFilters.push(
        // Not sure but I think fps filter should be first to discard unneeded frames early (for performance)
        ...(fps != null ? [`fps=${fps}`] : []),

        // When dealing with certain PRORES 10 bit files, possibly due to invaid color space info (example fixture clipcanvas_14348_PRORES_HQ-every-frame-keyframe.mov)
        // we need to ensure a correct colorspace first, or else the scale filter could fail with e.g.:
        // [swscaler @ 0x999fb8000] Unsupported input (Operation not supported): fmt:yuv422p10le csp:bt709 prim:reserved trc:reserved -> fmt:yuv420p csp:bt709 prim:reserved trc:reserved
        // https://www.reddit.com/r/ffmpeg/comments/1noakxm/swscaler_says_unsupported_input/
        // https://www.reddit.com/r/ffmpeg/comments/1pfme4p/swscaler_unsupported_input_again/
        // https://www.reddit.com/r/ffmpeg/comments/1j7k3vg/colorspace_issues_when_extracting_frames/
        ...(forceColorspace ? ['colorspace=iall=bt709:all=bt709'] : []),

        // After much testing, swscaler (scale filter) seems to be the fastest way to convert color spaces
        ...getScaleFilter(),

        // We could also have used zscale, but it needs ffmpeg built with zimg library and `--enable-libzimg`, *and* it seems slower than swscaler:
        // 'zscale=matrix=bt709:primaries=bt709:transfer=bt709,format=yuv420p',
        // scaling down first makes it slightly faster but it's still slower than swscaler:
        // `zscale=w=min((iw/ih)*${size}\\,${size}):h=-2:matrix=bt709:primaries=bt709:transfer=bt709,format=yuv420p`,
        // and zscale *also* fails if input color parameters are invalid:
        // zscale code 3074: no path between colorspaces
        // https://www.reddit.com/r/ffmpeg/comments/1j97o3q/yet_another_no_path_between_colorspaces_problem/
        // this filter even if input color parameters are invalid, but it forces input to be interpreted as bt709:
        // 'zscale=matrixin=bt709:primariesin=bt709:transferin=bt709:matrix=bt709:primaries=bt709:transfer=bt709',
        // we could also have used `tonemap=hable` but it's also slow:
        // 'tonemap=hable',
        // https://gist.github.com/goyuix/033d35846b05733d77f568b754e7c3ea
        // https://superuser.com/questions/1732301/convert-10bit-hdr-video-to-8bit-frames/1732684#1732684

        // finally, convert to most compatible pixel format:
        'format=yuv420p',
      );

      const videoFiltersStr = videoFilters.length > 0 ? videoFilters.join(',') : 'null';
      graph.push(`[0:${videoStreamIndex}]${videoFiltersStr}[video]`);
    }

    if (audioStreamIndexes.length > 0) {
      const getVolumeFilter = (streamIndex: number) => {
        const audioGainDb = audioGainByStreamId[streamIndex];
        if (audioGainDb == null || Math.abs(audioGainDb) < 0.01) return undefined;
        return audioGainDb <= -50 ? 'volume=0' : `volume=${audioGainDb.toFixed(2)}dB`;
      };

      if (audioStreamIndexes.length > 1) {
        const resampledStr = audioStreamIndexes.map((i) => `[resampled${i}]`).join('');
        const weightsStr = audioStreamIndexes.map(() => '1').join(' ');
        graph.push(
          // First resample because else we get the lowest sample rate
          ...audioStreamIndexes.map((i) => {
            const filters = [getVolumeFilter(i), 'aresample=44100'].filter((value): value is string => value != null);
            return `[0:${i}]${filters.join(',')}[resampled${i}]`;
          }),
          // now mix all audio channels together
          `${resampledStr}amix=inputs=${audioStreamIndexes.length}:duration=longest:weights=${weightsStr}:normalize=0:dropout_transition=2[audio]`,
        );
      } else {
        const audioStreamIndex = audioStreamIndexes[0]!;
        const volumeFilter = getVolumeFilter(audioStreamIndex);
        graph.push(`[0:${audioStreamIndex}]${volumeFilter ?? 'anull'}[audio]`);
      }
    }

    if (graph.length === 0) return [];
    return ['-filter_complex', graph.join(';')];
  }

  const videoEncodeArgs = [
    'libx264', '-preset', 'ultrafast', '-tune', 'zerolatency', '-crf', '10',
  ];

  // const videoEncodeArgs = ['h264_videotoolbox', '-b:v', '5M']


  const args = [
    '-hide_banner',
    ...(enableLog ? [] : ['-loglevel', 'error']),
    ...getHwaccelArgs(ffmpegHwaccel),

    // https://stackoverflow.com/questions/16658873/how-to-minimize-the-delay-in-a-live-streaming-with-ffmpeg
    // https://unix.stackexchange.com/questions/25372/turn-off-buffering-in-pipe
    // https://stackoverflow.com/questions/30868854/flush-latency-issue-with-fragmented-mp4-creation-in-ffmpeg
    '-fflags', '+nobuffer+flush_packets+discardcorrupt',
    '-avioflags', 'direct',
    // '-flags', 'low_delay', // this seems to ironically give a *higher* delay
    '-flush_packets', '1',

    '-ss', formatFfmpegNumber(seekTo),

    ...(rotate != null ? [
      '-display_rotation', '0',
      '-noautorotate',
    ] : []),

    '-i', path,

    '-fps_mode', 'passthrough',

    '-map_metadata', '-1',
    '-map_chapters', '-1',

    ...(encode ? [
      ...getFilters(),

      ...(videoStreamIndex != null ? [
        '-map', '[video]',
        '-c:v', ...videoEncodeArgs,

        '-g', '1', // reduces latency and buffering
      ] : ['-vn']),

      ...(audioStreamIndexes.length > 0 ? [
        '-map', '[audio]',
        '-ac', '2', '-c:a', 'aac', '-b:a', '128k',
      ] : ['-an']),

      // May alternatively use webm/vp8 https://stackoverflow.com/questions/24152810/encoding-ffmpeg-to-mpeg-dash-or-webm-with-keyframe-clusters-for-mediasource
    ] : [
      '-c', 'copy',
    ]),

    '-f', 'mp4', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', '-',
  ];

  logger.info(getFfCommandLine('ffmpeg', args));

  return getExeca()(getFfmpegPath(), args, getExecaOptions({ buffer: { stdout: false, stderr: true }, encoding: 'utf8' }));
}

export async function downloadMediaUrl(url: string, outPath: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed');
  }
  // User agent taken from https://techblog.willshouse.com/2012/01/03/most-common-user-agents/
  const userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
  const args = [
    '-hide_banner', '-loglevel', 'error',
    '-user_agent', userAgent,
    '-i', url,
    '-c', 'copy',
    outPath,
  ];

  await runFfmpegProcess(args);
}

// Don't pass complex objects over the bridge (the process), so just convert it to a promise.
// abortFfmpeg(cancelId) stops it.
export const runFfmpeg = (args: readonly string[], customExecaOptions?: ExecaOptions, { cancelId, ...additionalOptions }: { logCli?: boolean, cancelId?: string | undefined } = {}) => (
  withCancelId(cancelId, async (cancelSignal) => {
    await loadExeca();
    return runFfmpegProcess(args, { ...customExecaOptions, ...(cancelSignal != null && { cancelSignal }) }, additionalOptions);
  })
);

const callbackRunners = { runFfmpeg, runFfprobe, runFfmpegStreaming, renderWaveformPng };
type CallbackRunners = typeof callbackRunners;

/**
 * For the page: runs one of these and answers through `resolve` / `reject`. A promise handed to the page costs
 * @electron/remote a second synchronous round trip to pass its `then` over, and that one waits for whatever the main
 * process is busy with (~5 ms each, several times while a recording opens). Otherwise the same as the promise.
 */
export function runWithCallbacks<K extends keyof CallbackRunners>(
  name: K,
  args: Parameters<CallbackRunners[K]>,
  resolve: (value: Awaited<ReturnType<CallbackRunners[K]>>) => void,
  reject: (error: unknown) => void,
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (callbackRunners[name] as (...runArgs: any[]) => Promise<Awaited<ReturnType<CallbackRunners[K]>>>)(...args).then(resolve, reject);
}
