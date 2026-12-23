import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import peekAllowMultipleInstances from './severalWindows.js';

const state = vi.hoisted(() => ({ dir: '', installDir: undefined as string | undefined }));

vi.mock('electron', () => {
  const app = { getPath: (name: string) => (name === 'exe' ? join(state.dir, 'exe', 'ClipPress.exe') : state.dir), getVersion: () => '9.9.9', isPackaged: false };
  return { default: { app }, app };
});
vi.mock('electron-store', () => ({ default: vi.fn() }));
vi.mock('./installation.js', () => ({ getInstallationDir: () => state.installDir, isWindowsFolderInside: async () => false }));

const configPath = () => join(state.dir, 'config.json');
const peek = async (customConfigDir?: string) => peekAllowMultipleInstances({ customConfigDir });

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'clippress-windows-'));
  state.installDir = undefined;
});

afterEach(async () => {
  await rm(state.dir, { recursive: true, force: true });
});

it('tells it from the file as it is, writing nothing', async () => {
  await writeFile(configPath(), '{"allowMultipleInstances":true}');
  expect(await peek()).toBe(true);
  await writeFile(configPath(), '{"allowMultipleInstances":false}');
  expect(await peek()).toBe(false);
  await writeFile(configPath(), '{"sizeLimitMb":8}');
  expect(await peek()).toBe(false);
  expect(await readFile(configPath(), 'utf8')).toBe('{"sizeLimitMb":8}');
  expect(await readdir(state.dir)).toEqual(['config.json']);
});

it('reads the file of --config-dir', async () => {
  await writeFile(configPath(), '{"allowMultipleInstances":true}');
  const other = await mkdtemp(join(state.dir, 'other-'));
  expect(await peek(other)).toBeUndefined();
  await writeFile(join(other, 'config.json'), '{"allowMultipleInstances":false}');
  expect(await peek(other)).toBe(false);
});

it.each(['', '{"allowMultiple', '[]'])('leaves it to init for a file with %j in it', async (text) => {
  expect(await peek()).toBeUndefined();
  await writeFile(configPath(), text);
  expect(await peek()).toBeUndefined();
  expect(await readFile(configPath(), 'utf8')).toBe(text);
});

it('leaves it to init while settings are still to be moved out of the installation folder', async () => {
  await writeFile(configPath(), '{"allowMultipleInstances":false}');
  state.installDir = await mkdtemp(join(state.dir, 'install-'));
  expect(await peek()).toBe(false);
  await writeFile(join(state.installDir, 'config.json'), '{"allowMultipleInstances":true}');
  expect(await peek()).toBeUndefined();
  await rm(join(state.installDir, 'config.json'));
  await writeFile(join(state.dir, 'config.json.importing-2026'), '{}');
  expect(await peek()).toBeUndefined();
});
