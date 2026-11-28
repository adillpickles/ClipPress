import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies
import { app, clipboard, shell } from 'electron';

import logger from './logger.js';
import { copyFilesToClipboard } from './fileClipboard.js';

// Cut (Ctrl+X) on the Exported card (Beta 7). A Windows "cut" of a file only moves it when it's pasted into Explorer;
// pasted into Discord, it stays where it was. So ClipPress tidies up after itself: the file is copied as Ctrl+C does,
// and goes to the Recycle Bin once no paste can still want it: the clipboard holds something else (and a minute has
// passed, for an upload still reading it), or ClipPress starts again. Only ever the Recycle Bin, never a delete.

// The id is the file's own number on its disk: an export keeps its recording's date, so a file written again under
// the same name can match in size and date, and only this tells them apart.
interface FileIdentity { path: string, size: number, mtimeMs: number, id?: string | undefined }

interface Cut {
  /** The exports as they were when cut: a file that has changed since (exported again under that name) isn't it. */
  files: FileIdentity[],
  /** The recording it was exported from, with "Cut the original too": recycled with it, if it hasn't changed. */
  original?: FileIdentity | undefined,
  at: number,
  /** What the clipboard held right after the copy; undefined when it couldn't be read (then only a restart ends it). */
  clipboard?: string | undefined,
  /** Cut before this start of ClipPress: whatever it was pasted into has had it. */
  earlier?: boolean | undefined,
}

const graceMs = 60_000;
const checkEveryMs = 5000;

let cuts: Cut[] = [];
let timer: NodeJS.Timeout | undefined;
/** The file open in the editor: never recycled from under it (Windows lets an open file be moved). */
let openRecording: string | undefined;

export function setOpenRecording(path: string | undefined) {
  openRecording = path;
}

const samePath = (a: string, b: string | undefined) => b != null && (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

const storePath = () => join(app.getPath('userData'), 'cut-files.json');

// One thing at a time: a cut made while a check is recycling must not be lost, nor two writes of the list overlap.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(job: () => Promise<T>) {
  const run = queue.then(job, job);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Enough of what's on the clipboard to tell that something else was copied since: its kinds, files and text.
 * Undefined when it can't be read: then nothing is known, and nothing may be recycled on its word.
 */
async function clipboardFingerprint() {
  try {
    const parts: string[] = [];
    for (const item of (await clipboard.read?.()) ?? []) {
      parts.push(item.types.join(','));
      if (item.types.includes('text/uri-list')) {
        // eslint-disable-next-line no-await-in-loop
        const files = await item.getType('text/uri-list');
        // eslint-disable-next-line no-await-in-loop
        parts.push(typeof files === 'string' ? files : await files.text());
      }
    }
    parts.push(await clipboard.readText());
    return JSON.stringify(parts);
  } catch (err) {
    logger.warn('Could not read the clipboard', err);
    return undefined;
  }
}

/** Whether what's on the clipboard names this file (where the clipboard shows its files at all). */
function clipboardNames(fingerprint: string, path: string) {
  const name = basename(path).toLowerCase();
  const held = fingerprint.toLowerCase();
  return held.includes(name) || held.includes(encodeURIComponent(name).toLowerCase()) || held.includes(encodeURI(name).toLowerCase());
}

async function persist() {
  try {
    // Written beside it, then swapped in: a write cut short never leaves half a list.
    const tmp = `${storePath()}.tmp`;
    await writeFile(tmp, JSON.stringify(cuts));
    await rename(tmp, storePath());
  } catch (err) {
    logger.warn('Could not remember the cut files', err);
  }
}

async function identify(path: string): Promise<FileIdentity | undefined> {
  try {
    const info = await stat(path, { bigint: true });
    return { path, size: Number(info.size), mtimeMs: Number(info.mtimeMs), id: info.ino > 0n ? String(info.ino) : undefined };
  } catch {
    return undefined;
  }
}

const isSameFile = (now: FileIdentity | undefined, then: FileIdentity) => now != null && now.size === then.size && Math.abs(now.mtimeMs - then.mtimeMs) < 1
  && (now.id == null || then.id == null || now.id === then.id);

const isIdentity = (v: unknown): v is FileIdentity => v != null && typeof v === 'object'
  && typeof (v as FileIdentity).path === 'string' && typeof (v as FileIdentity).size === 'number' && typeof (v as FileIdentity).mtimeMs === 'number'
  && ((v as FileIdentity).id == null || typeof (v as FileIdentity).id === 'string');

/** Last time's cuts, read once, before any new one is taken (a new one must not be mistaken for an old one). */
let loaded: Promise<void> | undefined;
function load() {
  loaded ??= (async () => {
    try {
      const stored: unknown = JSON.parse(await readFile(storePath(), 'utf8'));
      if (!Array.isArray(stored)) return;
      const earlier = stored.flatMap((cut: Partial<Cut> | null): Cut[] => {
        // Anything that doesn't read as a cut (a damaged list) is left alone: its files simply stay.
        if (cut == null || !Array.isArray(cut.files) || !cut.files.every((file) => isIdentity(file)) || typeof cut.at !== 'number') return [];
        return [{ files: cut.files, original: isIdentity(cut.original) ? cut.original : undefined, at: cut.at, earlier: true }];
      });
      cuts = [...earlier, ...cuts];
    } catch {
      // None.
    }
  })();
  return loaded;
}

/** Sends a file to the Recycle Bin and returns nothing, or returns it when it has to wait (open somewhere). */
async function recycleFile(file: FileIdentity, what: string) {
  // A file that is gone, or has changed since the cut (exported again under its name), is never touched.
  if (!isSameFile(await identify(file.path), file)) return undefined;
  // One open in the editor waits until it's closed.
  if (samePath(file.path, openRecording)) return file;
  try {
    await shell.trashItem(file.path);
    logger.info(`Moved ${what} to the Recycle Bin`, file.path);
    return undefined;
  } catch (err) {
    logger.warn(`Could not move ${what} to the Recycle Bin yet`, file.path, err);
    return file;
  }
}

/** Recycles what can go of a cut, and returns what's left of it to try again later. */
async function recycle(cut: Cut): Promise<Cut> {
  const files: FileIdentity[] = [];
  for (const file of cut.files) {
    // eslint-disable-next-line no-await-in-loop
    const waiting = await recycleFile(file, 'a cut export');
    if (waiting != null) files.push(waiting);
  }
  const original = cut.original != null ? await recycleFile(cut.original, 'the original of a cut export') : undefined;
  return { ...cut, files, original };
}

async function check() {
  const fingerprint = await clipboardFingerprint();
  const now = Date.now();
  const next: Cut[] = [];
  for (const cut of cuts) {
    // Due once the clipboard is known to hold something else (and none of these files), a minute after the cut.
    const due = cut.earlier || (
      fingerprint != null && cut.clipboard != null && fingerprint !== cut.clipboard && now - cut.at >= graceMs
      && !cut.files.some((file) => clipboardNames(fingerprint, file.path))
    );
    // eslint-disable-next-line no-await-in-loop
    const after = due ? await recycle(cut) : cut;
    if (after.files.length > 0 || after.original != null) next.push(after);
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
    inTurn(check).catch((err) => logger.warn('Checking the cut files failed', err));
  }, checkEveryMs);
  timer.unref();
}

/** These files are wanted again (copied, or cut anew): an earlier cut no longer sends them to the Recycle Bin. */
function forget(paths: string[]) {
  const next = cuts.flatMap((cut) => {
    const files = cut.files.filter((file) => !paths.some((path) => samePath(path, file.path)));
    if (files.length === cut.files.length) return [cut];
    // The original only ever goes together with its export.
    return files.length > 0 ? [{ ...cut, files }] : [];
  });
  const changed = next.length !== cuts.length || next.some((cut, i) => cut !== cuts[i]);
  cuts = next;
  return changed;
}

/** A plain copy. A file that was cut before and is copied again is kept after all. */
export async function copyFilesKeepingThem(paths: string[]) {
  await copyFilesToClipboard(paths);
  await inTurn(async () => {
    await load();
    if (forget(paths)) await persist();
  });
}

/** Ctrl+X on the Exported card: copies the files, and recycles them (and the original, if given) once it's safe. */
export async function cutFilesToClipboard(paths: string[], originalPath?: string) {
  await copyFilesToClipboard(paths);
  await inTurn(async () => {
    await load();
    forget(paths);
    const files = (await Promise.all(paths.map((path) => identify(path)))).filter((file) => file != null);
    const original = originalPath != null ? await identify(originalPath) : undefined;
    cuts = [...cuts, { files, original, at: Date.now(), clipboard: await clipboardFingerprint() }];
    await persist();
    watch();
  });
}

/** At the start: cuts from last time are done with (whatever was pasted has been sent). */
export async function finishEarlierCuts() {
  await inTurn(async () => {
    await load();
    if (cuts.length === 0) return;
    await check();
    if (cuts.length > 0) watch();
  });
}
