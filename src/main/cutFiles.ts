import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies
import { app, clipboard, shell } from 'electron';

import logger from './logger.js';
import { copyFilesToClipboard } from './fileClipboard.js';

// Cut (Ctrl+X) on the Exported card (Beta 7). A Windows "cut" of a file only moves it when it's pasted into Explorer;
// pasted into Discord, it stays where it was. So ClipPress tidies up after itself: the file is copied as Ctrl+C does,
// and goes to the Recycle Bin once no paste can still want it: the clipboard holds something else (and a minute has
// passed, for an upload still reading it), or ClipPress starts again. Only ever the Recycle Bin, never a delete.

interface FileIdentity { path: string, size: number, mtimeMs: number }

interface Cut {
  paths: string[],
  /** The recording it was exported from, with "Cut the original too": recycled with it, if it hasn't changed. */
  original?: FileIdentity | undefined,
  at: number,
  /** What the clipboard held right after the copy. */
  clipboard: string,
}

const graceMs = 60_000;
const checkEveryMs = 5000;

let cuts: Cut[] = [];
let timer: NodeJS.Timeout | undefined;
/** The recording open in the editor: never recycled from under it (Windows lets an open file be moved). */
let openRecording: string | undefined;

export function setOpenRecording(path: string | undefined) {
  openRecording = path;
}

const samePath = (a: string, b: string | undefined) => b != null && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

const storePath = () => join(app.getPath('userData'), 'cut-files.json');

/** Enough of what's on the clipboard to tell that something else was copied since: its kinds, files and text. */
async function clipboardFingerprint() {
  const parts: string[] = [];
  try {
    for (const item of (await clipboard.read?.()) ?? []) {
      parts.push(item.types.join(','));
      if (item.types.includes('text/uri-list')) {
        // eslint-disable-next-line no-await-in-loop
        const files = await item.getType('text/uri-list');
        // eslint-disable-next-line no-await-in-loop
        parts.push(typeof files === 'string' ? files : await files.text());
      }
    }
  } catch {
    // What can't be read doesn't tell anything apart.
  }
  try {
    parts.push(await clipboard.readText());
  } catch {
    // Nor can text that can't be read.
  }
  return JSON.stringify(parts);
}

async function persist() {
  try {
    await writeFile(storePath(), JSON.stringify(cuts));
  } catch (err) {
    logger.warn('Could not remember the cut files', err);
  }
}

async function identify(path: string) {
  try {
    const info = await stat(path);
    return { path, size: info.size, mtimeMs: info.mtimeMs };
  } catch {
    return undefined;
  }
}

/** The files of a cut that are still there and couldn't be recycled yet (still open somewhere): tried again later. */
async function recycle(cut: Cut) {
  const left: string[] = [];
  for (const path of cut.paths) {
    // Gone already (moved or deleted by the user): nothing to do.
    // eslint-disable-next-line no-await-in-loop
    if ((await identify(path)) != null) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await shell.trashItem(path);
        logger.info('Moved a cut export to the Recycle Bin', path);
      } catch (err) {
        logger.warn('Could not move a cut export to the Recycle Bin yet', path, err);
        left.push(path);
      }
    }
  }
  let { original } = cut;
  if (original != null) {
    const now = await identify(original.path);
    // A recording that changed (or is gone) is never touched; one open in the editor waits until it's closed.
    if (now == null || now.size !== original.size || Math.abs(now.mtimeMs - original.mtimeMs) >= 1) {
      original = undefined;
    } else if (!samePath(original.path, openRecording)) {
      const { path } = original;
      try {
        await shell.trashItem(path);
        logger.info('Moved the original of a cut export to the Recycle Bin', path);
        original = undefined;
      } catch (err) {
        // Most likely still open in the editor: tried again later.
        logger.warn('Could not move the original to the Recycle Bin yet', path, err);
      }
    }
  }
  return { ...cut, paths: left, original };
}

async function check({ all = false } = {}) {
  const fingerprint = await clipboardFingerprint();
  const now = Date.now();
  const next: Cut[] = [];
  for (const cut of cuts) {
    const due = all || (fingerprint !== cut.clipboard && now - cut.at >= graceMs);
    // eslint-disable-next-line no-await-in-loop
    const after = due ? await recycle(cut) : cut;
    if (after.paths.length > 0 || after.original != null) next.push(after);
  }
  const changed = next.length !== cuts.length || next.some((cut, i) => cut !== cuts[i]);
  cuts = next;
  if (changed) await persist();
  if (cuts.length === 0 && timer != null) {
    clearInterval(timer);
    timer = undefined;
  }
}

function watch() {
  if (timer != null) return;
  timer = setInterval(() => {
    check().catch((err) => logger.warn('Checking the cut files failed', err));
  }, checkEveryMs);
  timer.unref();
}

/** Ctrl+X on the Exported card: copies the files, and recycles them (and the original, if given) once it's safe. */
export async function cutFilesToClipboard(paths: string[], originalPath?: string) {
  await copyFilesToClipboard(paths);
  const original = originalPath != null ? await identify(originalPath) : undefined;
  cuts = [...cuts, { paths, original, at: Date.now(), clipboard: await clipboardFingerprint() }];
  await persist();
  watch();
}

/** At the start: cuts from last time are done with (whatever was pasted has been sent). */
export async function finishEarlierCuts() {
  try {
    const stored = JSON.parse(await readFile(storePath(), 'utf8')) as Cut[];
    if (!Array.isArray(stored) || stored.length === 0) return;
    cuts = [...stored, ...cuts];
  } catch {
    return; // None.
  }
  await check({ all: true });
  if (cuts.length > 0) watch();
}
