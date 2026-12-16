import { win32 } from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies
import { app, shell } from 'electron';

import logger from './logger.js';
import { pathExists } from './util.js';
import { canCopyFiles } from './fileClipboard.js';
import { copyFilesKeepingThem } from './cutFiles.js';

// The Exported card's Discord button: the clip goes on the clipboard as Copy puts it, then Discord comes forward, so
// the user only presses Ctrl+V in a chat. Nothing the page sends decides what is opened.

/** Discord's own link. Any discord:// link, even this bare one, sends its app to Friends first: only the fallback. */
export const discordUrl = 'discord://';

const discordPrograms = new Set(['discord.exe', 'discordptb.exe', 'discordcanary.exe', 'discorddevelopment.exe']);

/** Discord's own program (Discord.exe, or the PTB, Canary and Development ones), which started again only brings its window forward. */
export const isDiscordProgram = (path: string) => win32.isAbsolute(path) && discordPrograms.has(win32.basename(path).toLowerCase());

/** The program that opens discord:// links, or '' when it can't be told. */
const getLinkProgram = () => app.getApplicationInfoForProtocol(discordUrl).then(({ path }) => path, () => '');

/**
 * Whether the Discord app is installed: something opens discord:// links, and when that's Discord's own program, it's
 * still there (an uninstall, or an update, can leave the link pointing at a file that's gone). Asking starts nothing.
 */
export async function hasDiscordApp() {
  if (!canCopyFiles || app.getApplicationNameForProtocol(discordUrl) === '') return false;
  const program = await getLinkProgram();
  return !isDiscordProgram(program) || pathExists(program);
}

/**
 * Brings Discord forward on the chat it had open: its program, the one that opens its links, started again as its
 * Start menu entry does. Anything else there (another client, an updater) gets the bare link instead. Whether it did.
 */
async function bringDiscordForward() {
  const program = await getLinkProgram();
  if (isDiscordProgram(program) && (await shell.openPath(program)) === '') return true;
  await shell.openExternal(discordUrl);
  return true;
}

/**
 * Copies the files as Copy does; only once they're on the clipboard does Discord come forward. Resolves with whether
 * it did; a failed copy rejects, and opens nothing.
 */
export async function copyFilesForDiscord(paths: string[]) {
  await copyFilesKeepingThem(paths);
  // The clip is on the clipboard either way: Discord not coming is no failure of the copy.
  return bringDiscordForward().catch((err: unknown) => {
    logger.warn('Unable to bring Discord forward', err);
    return false;
  });
}
