import { win32 } from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies
import { app, shell } from 'electron';

import logger from './logger.js';
import { canCopyFiles } from './fileClipboard.js';
import { copyFilesKeepingThem } from './cutFiles.js';

// The Exported card's Discord button: the clip goes on the clipboard as Copy puts it, then Discord comes forward, so
// the user only presses Ctrl+V in a chat. Nothing the page sends decides what is opened.

/** Discord's own link. Any discord:// link, even this bare one, sends its app to Friends first: only the fallback. */
export const discordUrl = 'discord://';

/** Discord's own program (Discord.exe, or the PTB and Canary ones), which started again only brings its window forward. */
export const isDiscordProgram = (path: string) => /^discord[a-z]*\.exe$/i.test(win32.basename(path));

/** Whether the Discord app is installed: something opens discord:// links. Asking starts nothing. */
export const hasDiscordApp = () => canCopyFiles && app.getApplicationNameForProtocol(discordUrl) !== '';

/**
 * Brings Discord forward on the chat it had open: its program, the one that opens its links, started again as its
 * Start menu entry does. Anything else there (another client, an updater) gets the bare link instead.
 */
async function bringDiscordForward() {
  const program = await app.getApplicationInfoForProtocol(discordUrl).then(({ path }) => path, () => '');
  if (isDiscordProgram(program) && (await shell.openPath(program)) === '') return;
  await shell.openExternal(discordUrl);
}

/** Copies the files as Copy does; only once they're on the clipboard does Discord come forward. */
export async function copyFilesForDiscord(paths: string[]) {
  await copyFilesKeepingThem(paths);
  // The clip is on the clipboard either way, and Discord is only a click away: not a failure of the copy.
  await bringDiscordForward().catch((err: unknown) => logger.warn('Unable to bring Discord forward', err));
}
