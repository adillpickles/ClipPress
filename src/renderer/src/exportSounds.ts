import { nanoid } from 'nanoid';

import type { AddedSound, QuietStretch } from './types';
import type { ExportedClipTime } from './addedSounds';
import type { ExportWindow } from './soundMix';
import { buildSoundMixArgs } from './soundMix';
import { readFileFfprobeMeta, runFfmpeg } from './ffmpeg';
import { moveExportWithRetry, unlinkWithRetry } from './util';
import { getTempWorkDir } from './util/tempFiles';
import { getRealVideoStreams } from './util/streams';

const { stat, utimes } = window.require('fs/promises');
const { join, extname } = window.require('path');

/**
 * Puts the sounds into the exported files (Beta 7): the added sounds where they play and the recording's quiet
 * stretches. Each file is remade beside ClipPress's temporary folder (the picture copied, only the sound encoded) and
 * then takes its place, keeping its file times. A file nothing changes in stays as it is.
 */
export default async function putSoundsIntoExports({ files, sounds, recordingQuiet, clips, signal }: {
  files: readonly { path: string, window: ExportWindow }[],
  sounds: readonly AddedSound[],
  recordingQuiet: readonly QuietStretch[],
  clips: readonly ExportedClipTime[],
  signal?: AbortSignal | undefined,
}) {
  for (const { path, window } of files) {
    signal?.throwIfAborted();
    // eslint-disable-next-line no-await-in-loop
    const meta = await readFileFfprobeMeta(path);
    const audioStreams = meta.streams.filter((stream) => stream.codec_type === 'audio');
    const tempPath = join(getTempWorkDir(), `sounds-${nanoid()}${extname(path)}`);
    const args = buildSoundMixArgs({
      inputPath: path,
      outputPath: tempPath,
      duration: Number(meta.format.duration) || (window.outEnd - window.outStart),
      audioStreamCount: audioStreams.length,
      audioCodec: audioStreams[0]?.codec_name,
      audioBitrate: Number(audioStreams[0]?.bit_rate) || undefined,
      sounds,
      recordingQuiet,
      clips,
      window,
      soundOnly: getRealVideoStreams(meta.streams).length === 0,
    });
    // Nothing changes in this file: it stays as it is.
    // eslint-disable-next-line no-continue
    if (args == null) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const { atime, mtime } = await stat(path);
      // eslint-disable-next-line no-await-in-loop
      await runFfmpeg(args, signal != null ? { cancelSignal: signal } : {});
      // eslint-disable-next-line no-await-in-loop
      await moveExportWithRetry(tempPath, path, true);
      // eslint-disable-next-line no-await-in-loop
      await utimes(path, atime, mtime).catch(() => undefined);
    } catch (err) {
      // eslint-disable-next-line no-await-in-loop
      await unlinkWithRetry(tempPath).catch(() => undefined);
      throw err;
    }
  }
}
