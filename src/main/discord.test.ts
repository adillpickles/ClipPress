import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the system says opens discord:// links, and what was opened. */
const system = vi.hoisted(() => ({
  protocolApp: { name: 'Discord', path: String.raw`C:\Users\someone\AppData\Local\Discord\Discord.exe` } as { name: string, path: string } | undefined,
  openPathResult: '',
  openExternalFails: false,
  copyFails: false,
  calls: [] as string[],
}));

vi.mock('electron', () => ({
  app: {
    getApplicationNameForProtocol: (url: string) => (url === 'discord://' ? system.protocolApp?.name ?? '' : ''),
    getApplicationInfoForProtocol: async (url: string) => {
      if (url !== 'discord://' || system.protocolApp == null) throw new Error('no app');
      return { ...system.protocolApp, icon: undefined };
    },
  },
  shell: {
    openPath: async (path: string) => { system.calls.push(`openPath ${path}`); return system.openPathResult; },
    openExternal: async (url: string) => {
      system.calls.push(`openExternal ${url}`);
      if (system.openExternalFails) throw new Error('no handler');
    },
  },
}));
vi.mock('./cutFiles.js', () => ({
  copyFilesKeepingThem: async (paths: string[]) => {
    system.calls.push(`copy ${paths.join('|')}`);
    if (system.copyFails) throw new Error('Set-Clipboard failed');
  },
}));
vi.mock('./fileClipboard.js', () => ({ canCopyFiles: true }));
vi.mock('./logger.js', () => ({ default: { warn: vi.fn() } }));

const { copyFilesForDiscord, hasDiscordApp, isDiscordProgram } = await import('./discord');

beforeEach(() => {
  system.protocolApp = { name: 'Discord', path: String.raw`C:\Users\someone\AppData\Local\Discord\Discord.exe` };
  system.openPathResult = '';
  system.openExternalFails = false;
  system.copyFails = false;
  system.calls = [];
});

describe('hasDiscordApp', () => {
  it('is there only when something opens discord:// links', () => {
    expect(hasDiscordApp()).toBe(true);
    system.protocolApp = undefined;
    expect(hasDiscordApp()).toBe(false);
  });
});

describe('isDiscordProgram', () => {
  it('knows Discord and its PTB and Canary builds, and nothing else', () => {
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\Discord\Discord.exe`)).toBe(true);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\DiscordPTB\app-1.0.1\DiscordPTB.exe`)).toBe(true);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\DiscordCanary\DiscordCanary.exe`)).toBe(true);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\Discord\Update.exe`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Program Files\Vesktop\Vesktop.exe`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Discord\Discord.exe.lnk`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Discord\not Discord.exe`)).toBe(false);
    expect(isDiscordProgram('')).toBe(false);
  });
});

describe('copyFilesForDiscord', () => {
  it('copies the files, then starts Discord again so it comes forward', async () => {
    await copyFilesForDiscord(['C:/clips/a.mp4', 'C:/clips/b.mp4']);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4|C:/clips/b.mp4', String.raw`openPath C:\Users\someone\AppData\Local\Discord\Discord.exe`]);
  });

  it('opens nothing when the copy fails, and says so', async () => {
    system.copyFails = true;
    await expect(copyFilesForDiscord(['C:/clips/a.mp4'])).rejects.toThrow('Set-Clipboard failed');
    expect(system.calls).toEqual(['copy C:/clips/a.mp4']);
  });

  it('only ever opens the fixed things, whatever else the page sends', async () => {
    // Through the page's API every argument is passed on: anything after the files is ignored.
    await (copyFilesForDiscord as (...args: unknown[]) => Promise<void>)(['C:/clips/a.mp4'], 'file:///C:/Windows/System32/calc.exe', { url: 'ms-msdt:x' });
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', String.raw`openPath C:\Users\someone\AppData\Local\Discord\Discord.exe`]);
  });

  it('gives a program that is not Discord itself the bare link instead', async () => {
    system.protocolApp = { name: 'Discord', path: String.raw`C:\Users\someone\AppData\Local\Discord\Update.exe` };
    await copyFilesForDiscord(['C:/clips/a.mp4']);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', 'openExternal discord://']);
  });

  it('falls back to the bare link when Discord could not be started', async () => {
    system.openPathResult = 'Failed to open path';
    await copyFilesForDiscord(['C:/clips/a.mp4']);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', String.raw`openPath C:\Users\someone\AppData\Local\Discord\Discord.exe`, 'openExternal discord://']);
  });

  it('counts the copy as done when Discord could not be brought forward', async () => {
    system.protocolApp = undefined;
    system.openExternalFails = true;
    await expect(copyFilesForDiscord(['C:/clips/a.mp4'])).resolves.toBeUndefined();
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', 'openExternal discord://']);
  });
});
