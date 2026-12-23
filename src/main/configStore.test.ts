import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmod, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({ dir: '', afterRead: undefined as (() => void) | undefined, writes: 0, reads: 0 }));

vi.mock('electron', () => {
  const app = { getPath: (name: string) => (name === 'exe' ? `${state.dir}/exe/ClipPress.exe` : state.dir), getVersion: () => '9.9.9', isPackaged: false };
  return { default: { app }, app };
});
// The same tries, without the waits between them.
vi.mock('./settingsWriteRetry.js', async (importOriginal) => {
  const { default: retrySettingsWrite } = await importOriginal<typeof import('./settingsWriteRetry.js')>();
  return { default: (write: () => void) => retrySettingsWrite(write, { sleep: () => undefined }) };
});
vi.mock('./logger.js', () => ({ default: { info: () => undefined, warn: () => undefined, error: () => undefined } }));

// The real settings library on a real file; only electron-store's lookup of the folder is replaced.
vi.mock('electron-store', async () => {
  // eslint-disable-next-line import/no-extraneous-dependencies
  const { default: Conf } = await import('conf');
  return {
    default: class extends Conf<Record<string, unknown>> {
      constructor(options: { deserialize: (text: string) => Record<string, unknown> }) {
        super({
          cwd: state.dir,
          ...options,
          deserialize: (text) => {
            state.reads += 1;
            const value = options.deserialize(text);
            state.afterRead?.();
            return value;
          },
          serialize: (value) => {
            state.writes += 1;
            return JSON.stringify(value, null, '\t');
          },
        });
      }
    },
  };
});

const configPath = () => join(state.dir, 'config.json');
const readConfig = async () => JSON.parse(await readFile(configPath(), 'utf8'));
const writeConfig = async (value: unknown) => writeFile(configPath(), typeof value === 'string' ? value : JSON.stringify(value));

/** One ClipPress window: its own copy of the module, on the shared file. */
async function openWindow() {
  vi.resetModules();
  const configStore = await import('./configStore.js');
  await configStore.init({ customConfigDir: undefined });
  return configStore;
}

/** A profile this version has nothing left to do for. */
async function writeCurrentProfile(changes: Record<string, unknown> = {}) {
  await openWindow();
  await writeConfig({ ...await readConfig(), ...changes });
  state.reads = 0;
  state.writes = 0;
}

beforeEach(async () => {
  state.dir = await mkdtemp(join(tmpdir(), 'clippress-settings-'));
  state.afterRead = undefined;
  state.reads = 0;
  state.writes = 0;
});

afterEach(async () => {
  vi.useRealTimers();
  await chmod(configPath(), 0o666).catch(() => undefined);
  await rm(state.dir, { recursive: true, force: true });
});

describe('starting', () => {
  it('writes the file once on a first run', async () => {
    const configStore = await openWindow();
    expect(state.writes).toBe(1);
    const saved = await readConfig();
    expect(saved.version).toBe(2);
    expect(saved.changeSpeedShortcutMigrated).toBe(true);
    expect(JSON.parse(configStore.getSnapshotJson())).toEqual(saved);
    expect((await readdir(state.dir)).filter((name) => name.includes('backup'))).toEqual([]);
  });

  it('reads the file once and writes nothing for a returning user', async () => {
    await writeCurrentProfile({ sizeLimitMb: 42, somethingFromALaterVersion: { a: 1 } });
    const { mtimeMs } = await stat(configPath());
    const configStore = await openWindow();
    expect(configStore.get('sizeLimitMb')).toBe(42);
    expect(configStore.get('clipsFolder')).toBeUndefined();
    expect(JSON.parse(configStore.getSnapshotJson()).somethingFromALaterVersion).toEqual({ a: 1 });
    expect({ reads: state.reads, writes: state.writes }).toEqual({ reads: 1, writes: 0 });
    expect((await stat(configPath())).mtimeMs).toBe(mtimeMs);
  });

  it('brings an old file up to date in one write, keeping a copy of it', async () => {
    const old = { sizeLimitMb: 8, mouseWheelZoomModifierKey: 'shift', keyBindings: [{ keys: 'ctrl+space', action: 'togglePlayResetSpeed' }], mine: true };
    await writeConfig(old);
    const configStore = await openWindow();
    expect(state.writes).toBe(1);
    const saved = await readConfig();
    expect(saved).toMatchObject({ sizeLimitMb: 8, mine: true, version: 2 });
    expect(saved.keyBindings).toContainEqual({ keys: 'ControlLeft+Space', action: 'togglePlayResetSpeed' });
    expect(saved).not.toHaveProperty('mouseWheelZoomModifierKey');
    expect(JSON.parse(configStore.getSnapshotJson())).toEqual(saved);
    const [backup, ...more] = (await readdir(state.dir)).filter((name) => name.includes('.backup-v9.9.9-1-'));
    expect(more).toEqual([]);
    expect(JSON.parse(await readFile(join(state.dir, backup!), 'utf8'))).toEqual(old);
  });

  it.each([['cut off', '{"sizeLimitMb": 4'], ['a list', '[1, 2]']])('keeps a copy of a file that is %s and starts from the defaults', async (_name, text) => {
    await writeConfig(text);
    const configStore = await openWindow();
    expect(await readFile(configStore.getPreservedCorruptConfig()!.backupPath, 'utf8')).toBe(text);
    expect(configStore.get('sizeLimitMb')).toBe(20);
    expect((await readConfig()).sizeLimitMb).toBe(20);
  });

  it('starts from the defaults with an empty file', async () => {
    await writeConfig('');
    const configStore = await openWindow();
    expect(configStore.getPreservedCorruptConfig()).toBeUndefined();
    expect((await readConfig()).sizeLimitMb).toBe(20);
  });

  it('keeps what another window saves between the read and the write', async () => {
    await writeConfig({ sizeLimitMb: 8 });
    state.afterRead = () => {
      state.afterRead = undefined;
      writeFileSync(configPath(), JSON.stringify({ sizeLimitMb: 99, language: 'de' }));
    };
    const configStore = await openWindow();
    expect(configStore.get('sizeLimitMb')).toBe(99);
    expect(await readConfig()).toMatchObject({ sizeLimitMb: 99, language: 'de', version: 2 });
    expect(state.writes).toBe(1);
  });

  it('starts with a read-only file that needs no change', async () => {
    await writeCurrentProfile({ sizeLimitMb: 42 });
    await chmod(configPath(), 0o444);
    expect((await openWindow()).get('sizeLimitMb')).toBe(42);
  });

  it.runIf(process.platform === 'win32')('waits for a file it cannot replace yet, then gives up without touching it', async () => {
    await writeConfig({ sizeLimitMb: 8 });
    await chmod(configPath(), 0o444);
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    let settled = false;
    const result = expect(openWindow().finally(() => { settled = true; })).rejects.toThrow('Timed out while creating config store');
    // The waits between the tries are skipped; reading and writing the file takes as long as it takes.
    while (!settled) {
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setImmediate(resolve));
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(500);
    }
    await result;
    expect(await readConfig()).toEqual({ sizeLimitMb: 8 });
  });
});

describe('two windows on the same file', () => {
  it('sees what the other window saved once its start is over', async () => {
    await writeCurrentProfile();
    const first = await openWindow();
    const second = await openWindow();
    first.getSnapshotJson();
    second.set('sizeLimitMb', 77);
    expect(first.get('sizeLimitMb')).toBe(77);
    expect(JSON.parse(first.getSnapshotJson()).sizeLimitMb).toBe(77);
  });

  it('keeps the other window\'s change when it saves its own, even straight after the start', async () => {
    await writeCurrentProfile();
    const first = await openWindow();
    const second = await openWindow();
    second.set('sizeLimitMb', 77);
    first.set('language', 'de');
    expect(await readConfig()).toMatchObject({ sizeLimitMb: 77, language: 'de' });
    expect(first.get('sizeLimitMb')).toBe(77);
    second.resetMany(['language']);
    expect(await readConfig()).toMatchObject({ sizeLimitMb: 77 });
    expect(second.get('language')).toBe('en');
  });
});

it('removes a setting that is set to nothing', async () => {
  const configStore = await openWindow();
  configStore.set('clipsFolder', 'D:/clips');
  configStore.set('clipsFolder', undefined);
  expect(await readConfig()).not.toHaveProperty('clipsFolder');
});
