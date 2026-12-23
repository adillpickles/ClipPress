import { nanoid } from 'nanoid';
import pMap from 'p-map';

import type { QuietStretch } from './types';
import type { ClipFileTime, FileSounds } from './soundMix';
import { addedSoundBitrate, buildSoundMixArgs, getSoundBitrate } from './soundMix';
import { decodeText, readFileFfprobeMeta, runFfmpeg, runFfprobe } from './ffmpeg';
import { moveExportWithRetry, unlinkWithRetry } from './util';
import { getTempWorkDir } from './util/tempFiles';
import { getRealVideoStreams } from './util/streams';

const { stat, utimes } = window.require('fs/promises');
const { join, extname } = window.require('path');

/** Files remade at once: the sound's encoder uses one processor core per file. */
const filesAtOnce = 3;

/** Below this a sound isn't worth keeping; the export then stays as it was, and says so. */
const minFittedBitrate = 24_000;

/**
 * How long the files made for the clips are, and where in each the clip starts. Read while they're all still there (a
 * join can delete them).
 */
export async function readClipFileTimes(files: readonly {
  path: string,
  /** A copied cut: how long before the clip's start its first picture is (`undefined` for a cut that starts with the clip). */
  startsEarlyBy?: number | undefined,
  /** The clip's length in the finished video. */
  clipLength: number,
}[]): Promise<ClipFileTime[]> {
  return pMap(files, async ({ path, startsEarlyBy, clipLength }) => {
    const { format, streams } = await readFileFfprobeMeta(path);
    const duration = Number(format.duration) || clipLength;
    const first = getRealVideoStreams(streams)[0] ?? streams.find((stream) => stream.codec_type === 'audio');
    if (startsEarlyBy == null || first == null) return { duration, clipStart: 0 };
    // Its first packet, the one `startsEarlyBy` is about: an MP4 can hide what's before the clip (an edit list, with
    // "Shift timestamps" off), and that packet is then before the file's own start.
    const { stdout } = await runFfprobe(['-v', 'error', '-select_streams', String(first.index), '-read_intervals', '%+#1', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path]);
    const packetAt = Number.parseFloat(decodeText(stdout));
    // Some formats (AVI) leave out when a packet shows.
    const firstAt = Number.isFinite(packetAt) ? packetAt : (Number(first.start_time) || 0);
    return { duration, clipStart: firstAt - (Number(format.start_time) || 0) + startsEarlyBy };
  }, { concurrency: 4 });
}

/**
 * Puts the sounds into the exported files (Beta 7): the added sounds where they play and the recording's quiet
 * stretches. Each file is remade beside ClipPress's temporary folder (the picture copied, only the sound encoded) and
 * then takes its place, keeping its file times. A file nothing changes in stays as it is. Resolves with the new size of
 * each file it remade. Several files (one per clip) are remade a few at a time.
 */
export default async function putSoundsIntoExports({ files, recordingQuiet, preserveMovData, signal, sizes = new Map<string, number>() }: {
  /** `maxBytes`: the size the file was made to fit, which the remade one keeps to. */
  files: readonly (FileSounds & { path: string, maxBytes?: number | undefined })[],
  recordingQuiet: readonly QuietStretch[],
  preserveMovData: boolean,
  signal?: AbortSignal | undefined,
  /** Filled as each file is remade: when a later file fails, the ones done before it are still known. */
  sizes?: Map<string, number> | undefined,
}) {
  const remade = pMap(files, async ({ path, maxBytes, ...fileSounds }) => {
    signal?.throwIfAborted();
    const meta = await readFileFfprobeMeta(path);
    const duration = Number(meta.format.duration) || (fileSounds.window.outEnd - fileSounds.window.outStart);
    const tempPath = join(getTempWorkDir(), `sounds-${nanoid()}${extname(path)}`);
    const argsAt = (bitrateFactor: number) => buildSoundMixArgs({
      ...fileSounds,
      inputPath: path,
      outputPath: tempPath,
      duration,
      streams: meta.streams,
      bitrateFactor,
      recordingQuiet,
      preserveMovData,
    });
    const firstSound = meta.streams.find((stream) => stream.codec_type === 'audio');
    const originalBitrate = firstSound != null ? getSoundBitrate(firstSound) : addedSoundBitrate;
    let bitrate = originalBitrate;
    let args = argsAt(1);
    // Nothing changes in this file: it stays as it is.
    if (args == null) return;
    try {
      const { atime, mtime } = await stat(path);
      let size = 0;
      for (let attempt = 0; ; attempt += 1) {
        await runFfmpeg(args, signal != null ? { cancelSignal: signal } : {});
        ({ size } = await stat(tempPath));
        if (maxBytes == null || size <= maxBytes) break;
        // Over the size it was made to fit (the sound came out a little bigger): the sound is made again that much
        // smaller. A file that still can't fit keeps the export as it was.
        const next = Math.floor((bitrate - (((size - maxBytes) * 8) / Math.max(duration, 0.1))) * 0.97);
        if (attempt >= 3 || next < minFittedBitrate) throw new Error(`The sounds don't fit in ${maxBytes} bytes`);
        bitrate = next;
        args = argsAt(bitrate / originalBitrate)!;
      }
      await moveExportWithRetry(tempPath, path, true);
      await utimes(path, atime, mtime).catch(() => undefined);
      sizes.set(path, size);
    } catch (err) {
      await unlinkWithRetry(tempPath).catch(() => undefined);
      throw err;
    }
    // Every file gets its turn and is finished before a failure is reported: none is still being replaced afterwards.
  }, { concurrency: filesAtOnce, stopOnError: false });
  try {
    await remade;
  } catch (err) {
    // Cancel is Cancel, however many files it stopped; otherwise the first file's own error.
    signal?.throwIfAborted();
    throw err instanceof AggregateError && err.errors.length > 0 ? err.errors[0] : err;
  }
  return sizes;
}
