import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

import isConsoleWanted from './consoleWanted.js';

it('writes to the console only where somebody can see it', () => {
  const hasReader = () => false;
  expect(isConsoleWanted({ isPackaged: true, args: [], hasReader })).toBe(false);
  expect(isConsoleWanted({ isPackaged: true, args: [String.raw`D:\clips\my - clip.mp4`], hasReader })).toBe(false);
  expect(isConsoleWanted({ isPackaged: true, args: ['--http-api'], hasReader })).toBe(true);
  expect(isConsoleWanted({ isPackaged: true, args: ['--settings-json', '{}'], hasReader })).toBe(true);
  expect(isConsoleWanted({ isPackaged: true, args: [], hasReader: () => true })).toBe(true);
  expect(isConsoleWanted({ isPackaged: false, args: [], hasReader })).toBe(true);
});

it('tells a program that reads the output from none', () => {
  const code = 'import(\'./src/main/consoleWanted.ts\').then(({ default: wanted }) => process.exit(wanted({ isPackaged: true, args: [] }) ? 7 : 3))';
  const run = (stdio: 'pipe' | 'ignore') => {
    try {
      execFileSync(process.execPath, ['-e', code], { stdio: ['ignore', stdio, stdio] });
      return 0;
    } catch (err) {
      return (err as { status: number }).status;
    }
  };
  expect(run('pipe')).toBe(7);
  expect(run('ignore')).toBe(3);
});
