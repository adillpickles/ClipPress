import { fstatSync } from 'node:fs';
import { isatty } from 'node:tty';

/** Whether what is written to stdout or stderr goes to a terminal, a file or another program. */
const hasConsoleReader = () => [1, 2].some((fd) => {
  try {
    // Started from Explorer, both are Windows' NUL device: a character device that is no terminal.
    return isatty(fd) || !fstatSync(fd).isCharacterDevice();
  } catch {
    return false;
  }
});

/**
 * Whether to write the log to the console as well as to app.log. Not for a packaged app opened the usual way, where
 * nobody can see it. Anyone who starts it with options (--http-api, …) or from a terminal still gets it.
 */
export default function isConsoleWanted({ isPackaged, args, hasReader = hasConsoleReader }: { isPackaged: boolean, args: readonly string[], hasReader?: () => boolean }) {
  return !isPackaged || args.some((arg) => arg.startsWith('-')) || hasReader();
}
