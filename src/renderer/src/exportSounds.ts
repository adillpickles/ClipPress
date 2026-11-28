import { nanoid } from 'nanoid';

import type { AddedSound, QuietStretch } from './types';
import type { ExportedClipTime } from './addedSounds';
import type { ExportWindow } from './soundMix';
import { addedSoundBitrate, buildSoundMixArgs } from './soundMix';
import { readFileFfprobeMeta, runFfmpeg } from './ffmpeg';
import { moveExportWithRetry, unlinkWithRetry } from './util';
import { getTempWorkDir } from './util/tempFiles';
import { getRealVideoStreams } from './util/streams';

const { stat, utimes } = window.require('fs/promises');
const { join, extname } = window.require('path');

/** Below this a sound isn't worth keeping; the export then stays as it was, and says so. */
const minFittedBitrate = 24_000;

/**
 * Puts the sounds into the exported files (Beta 7): the added sounds where they play and the recording's quiet
 * stretches. Each file is remade beside ClipPress's temporary folder (the picture copied, only the sound encoded) and
 * then takes its place, keeping its file times. A file nothing changes in stays as it is. Resolves with the new size of
 * each file it remade.
 */
export default async function putSoundsIntoExports({ files, sounds, recordingQuiet, clips, signal, sizes = new Map<string, number>() }: {
  /** `maxBytes`: the size the file was made to fit, which the remade one keeps to. */
  files: readonly { path: string, window: ExportWindow, maxBytes?: number | undefined }[],
  sounds: readonly AddedSound[],
  recordingQuiet: readonly QuietStretch[],
  clips: readonly ExportedClipTime[],
  signal?: AbortSignal | undefined,
  /** Filled as each file is remade: when a later file fails, the ones done before it are still known. */
  sizes?: Map<string, number> | undefined,
}) {
  for (const { path, window, maxBytes } of files) {
    signal?.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop
    const meta = await readFileFfprobeMeta(path);
    const audioStreams = meta.streams.filter((stream) => stream.codec_type === 'audio');
    const duration = Number(meta.format.duration) || (window.outEnd - window.outStart);
    const tempPath = join(getTempWorkDir(), `sounds-${nanoid()}${extname(path)}`);
    const argsAt = (audioBitrate: number | undefined) => buildSoundMixArgs({
      inputPath: path,
      outputPath: tempPath,
      duration,
      audioStreamCount: audioStreams.length,
      audioCodec: audioStreams[0]?.codec_name,
      audioBitrate,
      sounds,
      recordingQuiet,
      clips,
      window,
      soundOnly: getRealVideoStreams(meta.streams).length === 0,
    });
    let bitrate = Number(audioStreams[0]?.bit_rate) || undefined;
    let args = argsAt(bitrate);
    // Nothing changes in this file: it stays as it is.
    // eslint-disable-next-line no-continue
    if (args == null) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const { atime, mtime } = await stat(path);
      let size = 0;
      for (let attempt = 0; ; attempt += 1) {
        // eslint-disable-next-line no-await-in-loop
        await runFfmpeg(args, signal != null ? { cancelSignal: signal } : {});
        // eslint-disable-next-line no-await-in-loop
        ({ size } = await stat(tempPath));
        if (maxBytes == null || size <= maxBytes) break;
        // Over the size it was made to fit (the sound came out a little bigger): the sound is made again that much
        // smaller. A file that still can't fit keeps the export as it was.
        const used: number = bitrate ?? addedSoundBitrate;
        const next = Math.floor((used - (((size - maxBytes) * 8) / Math.max(duration, 0.1))) * 0.97);
        if (attempt >= 3 || next < minFittedBitrate) throw new Error(`The sounds don't fit in ${maxBytes} bytes`);
        bitrate = next;
        args = argsAt(bitrate)!;
      }
      // eslint-disable-next-line no-await-in-loop
      await moveExportWithRetry(tempPath, path, true);
      // eslint-disable-next-line no-await-in-loop
      await utimes(path, atime, mtime).catch(() => undefined);
      sizes.set(path, size);
    } catch (err) {
      // eslint-disable-next-line no-await-in-loop
      await unlinkWithRetry(tempPath).catch(() => undefined);
      throw err;
    }
  }
  return sizes;
}
