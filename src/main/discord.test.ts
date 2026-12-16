import { beforeEach, describe, expect, it, vi } from 'vitest';

const discordExe = String.raw`C:\Users\someone\AppData\Local\Discord\Discord.exe`;

/** What the system says opens discord:// links, which files are there, and what was opened. */
const system = vi.hoisted(() => ({
  protocolApp: undefined as { name: string, path: string } | undefined,
  files: new Set<string>(),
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
vi.mock('./util.js', () => ({ pathExists: async (path: string) => system.files.has(path) }));
vi.mock('./fileClipboard.js', () => ({ canCopyFiles: true }));
vi.mock('./logger.js', () => ({ default: { warn: vi.fn() } }));

const { copyFilesForDiscord, hasDiscordApp, isDiscordProgram } = await import('./discord');

beforeEach(() => {
  system.protocolApp = { name: 'Discord', path: discordExe };
  system.files = new Set([discordExe]);
  system.openPathResult = '';
  system.openExternalFails = false;
  system.copyFails = false;
  system.calls = [];
});

describe('isDiscordProgram', () => {
  it('knows Discord and its PTB, Canary and Development builds, by their full path', () => {
    expect(isDiscordProgram(discordExe)).toBe(true);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\DiscordPTB\app-1.0.1\DiscordPTB.exe`)).toBe(true);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\DiscordCanary\discordcanary.EXE`)).toBe(true);
    expect(isDiscordProgram(String.raw`D:\Apps\DiscordDevelopment\DiscordDevelopment.exe`)).toBe(true);
  });

  it('refuses anything else', () => {
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\Discord\Update.exe`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Users\a\AppData\Local\Discord\DiscordSetup.exe`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Users\a\Downloads\DiscordFake.exe`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Discord\Discord.exe.bat`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Discord\Discord.exe.lnk`)).toBe(false);
    expect(isDiscordProgram(String.raw`C:\Program Files\Vesktop\Vesktop.exe`)).toBe(false);
    expect(isDiscordProgram('Discord.exe')).toBe(false);
    expect(isDiscordProgram(String.raw`Discord\Discord.exe`)).toBe(false);
    expect(isDiscordProgram('')).toBe(false);
  });
});

describe('hasDiscordApp', () => {
  it('is there when Discord opens discord:// links and its program is there', async () => {
    expect(await hasDiscordApp()).toBe(true);
  });

  it('is not there when nothing opens discord:// links', async () => {
    system.protocolApp = undefined;
    expect(await hasDiscordApp()).toBe(false);
  });

  it('is not there when the links point at a Discord program that has gone', async () => {
    system.files = new Set();
    expect(await hasDiscordApp()).toBe(false);
  });

  it('is there for another program that opens the links: it gets the bare link', async () => {
    system.protocolApp = { name: 'Vesktop', path: String.raw`C:\Program Files\Vesktop\Vesktop.exe` };
    expect(await hasDiscordApp()).toBe(true);
  });
});

describe('copyFilesForDiscord', () => {
  it('copies the files, then starts Discord again so it comes forward', async () => {
    expect(await copyFilesForDiscord(['C:/clips/a.mp4', 'C:/clips/b.mp4'])).toBe(true);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4|C:/clips/b.mp4', `openPath ${discordExe}`]);
  });

  it('opens nothing when the copy fails, and says so', async () => {
    system.copyFails = true;
    await expect(copyFilesForDiscord(['C:/clips/a.mp4'])).rejects.toThrow('Set-Clipboard failed');
    expect(system.calls).toEqual(['copy C:/clips/a.mp4']);
  });

  it('ignores anything the page passes after the files', async () => {
    // Through the page's API every argument is passed on: anything after the files changes nothing.
    await (copyFilesForDiscord as (...args: unknown[]) => Promise<boolean>)(['C:/clips/a.mp4'], 'file:///C:/Windows/System32/calc.exe', { url: 'ms-msdt:x' });
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', `openPath ${discordExe}`]);
  });

  it.each([
    String.raw`C:\Users\someone\AppData\Local\Discord\Update.exe`,
    String.raw`C:\Users\someone\Downloads\DiscordSetup.exe`,
    String.raw`C:\Users\someone\Downloads\DiscordFake.exe`,
    String.raw`C:\Users\someone\Discord.exe.bat`,
    'Discord.exe',
  ])('gives %s the bare link instead of starting it', async (path) => {
    system.protocolApp = { name: 'Discord', path };
    expect(await copyFilesForDiscord(['C:/clips/a.mp4'])).toBe(true);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', 'openExternal discord://']);
  });

  it('falls back to the bare link when Discord could not be started', async () => {
    system.openPathResult = 'Failed to open path';
    expect(await copyFilesForDiscord(['C:/clips/a.mp4'])).toBe(true);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', `openPath ${discordExe}`, 'openExternal discord://']);
  });

  it('counts the copy as done, but says Discord did not come, when nothing could be opened', async () => {
    system.openPathResult = 'Failed to open path';
    system.openExternalFails = true;
    expect(await copyFilesForDiscord(['C:/clips/a.mp4'])).toBe(false);
    expect(system.calls).toEqual(['copy C:/clips/a.mp4', `openPath ${discordExe}`, 'openExternal discord://']);
  });
});
