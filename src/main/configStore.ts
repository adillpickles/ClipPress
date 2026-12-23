import Store from 'electron-store';
// eslint-disable-next-line import/no-extraneous-dependencies
import electron from 'electron';
import { join, dirname } from 'node:path';
import assert from 'node:assert';
import { isDeepStrictEqual } from 'node:util';
import { access, copyFile } from 'node:fs/promises';

import type { KeyBinding, Config } from '../common/types.js';
import logger from './logger.js';
import { preserveUnreadableConfig } from './configFileRecovery.js';
import SettingsDraft from './settingsDraft.js';
import { moveSettingsOutOfInstallFolder, noteSettingsFoldersForInstaller } from './installFolderConfig.js';
import { getInstallationDir, isWindowsFolderInside } from './installation.js';
import { isWindows, pathExists } from './util.js';
import { fallbackLng } from './i18nCommon.js';
import retrySettingsWrite from './settingsWriteRetry.js';
import { addQuickExportKeyBindings, defaultQuickExportPresets, migrateQuickExportPresets, normalizeQuickExportPresets } from '../common/quickExport.js';
import defaultKeyBindings, { defaultMouseBindings } from '../common/defaultKeyBindings.js';
import { legacyMouseSettings, migrateLegacyMouseSettings, sanitizeMouseBindings } from '../common/mouseBindings.js';

const { app } = electron;

const defaults: Config = {
  version: 2,
  lastAppVersion: app.getVersion(),
  captureFormat: 'jpeg',
  enableCustomOutDir: false,
  recentCustomOutDirs: [],
  recentFiles: [],
  shelfOrder: 'date',
  shelfExports: [],
  keyframeCut: true,
  autoMerge: false,
  autoDeleteMergedSegments: true,
  segmentsToChaptersOnly: false,
  enableSmartCut: false,
  timecodeFormat: 'timecodeWithDecimalFraction',
  invertCutSegments: false,
  autoExportExtraStreams: true,
  exportConfirmEnabled: true,
  trashSourceAfterExport: false,
  trashProjectWithSource: true,
  cutRecyclesOriginal: false,
  copyAfterExport: true,
  playOnOpen: false,
  askBeforeClose: false,
  enableImportChapters: 'ask',
  enableAskForFileOpenAction: true,
  playbackVolume: 0.3, // so that we don't shock new users with loud volume
  autoSaveProjectFile: true,
  wheelSensitivity: 0.2,
  waveformHeight: 40,
  language: fallbackLng,
  ffmpegExperimental: false,
  preserveChapters: true,
  preserveMetadata: 'default',
  preserveMetadataOnMerge: false,
  preserveMovData: false,
  movFastStart: true,
  avoidNegativeTs: 'make_zero',
  hideNotifications: undefined,
  hideOsNotifications: undefined,
  autoLoadTimecode: false,
  segmentsToChapters: false,
  simpleMode: true,
  enableAdvancedMode: false,
  showAdvancedSettings: undefined,
  outSegTemplate: undefined,
  mergedFileTemplate: undefined,
  mergedFilesTemplate: undefined,
  keyboardSeekAccFactor: 1.03,
  keyboardNormalSeekSpeed: 1,
  keyboardSeekSpeed2: 10,
  keyboardSeekSpeed3: 60,
  treatInputFileModifiedTimeAsStart: true,
  treatOutputFileModifiedTimeAsStart: true,
  outFormatLocked: undefined,
  safeOutputFileName: true,
  windowBounds: undefined,
  enableAutoHtml5ify: true,
  keyBindings: defaultKeyBindings,
  customFfPath: undefined,
  clipsFolder: undefined,
  clipsFolderOfferDismissed: false,
  projectFileLocation: 'app',
  enableOverwriteOutput: true,
  mouseBindings: defaultMouseBindings,
  captureFrameMethod: 'videotag', // we don't default to ffmpeg because ffmpeg might choose a frame slightly off
  captureFrameQuality: 0.95,
  captureFrameFileNameFormat: 'timestamp',
  enableNativeHevc: true,
  enableUpdateCheck: true,
  updateMode: 'automatic',
  cleanupChoices: {
    trashTmpFiles: true, askForCleanup: true, closeFile: true, cleanupAfterExport: false,
  },
  allowMultipleInstances: false,
  darkMode: true,
  preferStrongColors: false,
  exportProgressStyle: 'pictures-sparks',
  outputFileNameMinZeroPadding: 1,
  cutFromAdjustmentFrames: 0,
  cutToAdjustmentFrames: 0,
  invertTimelineScroll: undefined,
  storeWindowBounds: true,
  waveformMode: undefined,
  // Replaces LosslessCut's thumbnail row (thumbnailsEnabled, off by default): the filmstrip is made once and cached, so
  // it's on; advanced mode can still turn it off for a huge recording.
  filmstripEnabled: true,
  keyframesEnabled: true,
  // Off unless turned on in Settings (Windows' own setting isn't followed).
  reducedMotion: 'never',
  ffmpegHwaccel: 'none',
  exportGpuAcceleration: true,
  exportEncodeMode: 'lossless',
  sizeLimitMb: 20,
  sizeLimitCodec: 'h264',
  sizeLimitQuality: 'fast',
  sizeLimitControlMode: 'simple',
  sizeLimitPreset: 'quality',
  sizeLimitVideoFormat: 'hevc',
  sizeLimitSimpleResolution: 'auto',
  sizeLimitSimpleResolutionTouched: false,
  sizeLimitSimpleFps: 'auto',
  sizeLimitSimpleFpsTouched: false,
  sizeLimitAdvancedResolution: 'source',
  sizeLimitAdvancedFps: 'source',
  sizeLimitAdvancedEncoder: 'hevc_nvenc',
  sizeLimitAdvancedTwoPass: false,
  sizeLimitAdvancedAv1CpuPreset: 6,
  sizeLimitAdvancedAv1NvencPreset: 'p6',
  sizeLimitAdvancedH264CpuPreset: 'slow',
  sizeLimitAdvancedH264NvencPreset: 'p4',
  sizeLimitAdvancedHevcCpuPreset: 'fast',
  sizeLimitAdvancedHevcNvencPreset: 'p6',
  sizeLimitSeparateNamingMode: 'auto',
  sizeLimitMergedNamingMode: 'auto',
  sizeLimitCutFileTemplate: undefined,
  sizeLimitCutMergedFileTemplate: undefined,
  quickExportPresets: defaultQuickExportPresets,
};

const configFileName = 'config.json'; // note: this is also hard-coded inside electron-store

// look for a config.json file next to the executable
// For portable app: https://github.com/mifi/lossless-cut/issues/645
// Not for an installed copy, whose executable's folder is replaced by every update (see init).
export async function lookForNeighbourConfigFile() {
  try {
    // https://github.com/mifi/lossless-cut/issues/645#issuecomment-1001363314
    // https://stackoverflow.com/questions/46307797/how-to-get-the-original-path-of-a-portable-electron-app
    // https://github.com/electron-userland/electron-builder/blob/master/docs/configuration/nsis.md
    if (!isWindows || process.windowsStore) return undefined;
    const appExeDir = process.env['PORTABLE_EXECUTABLE_DIR'] || dirname(app.getPath('exe'));
    const customConfigPath = join(appExeDir, configFileName);
    if (await pathExists(customConfigPath)) return appExeDir;

    return undefined;
  } catch (err) {
    logger.error('Failed to get custom storage path', err);
    return undefined;
  }
}

let store: Store;
const updateSettingsEvents = new EventTarget();
export const onUpdateSettingsChange = (listener: () => void) => updateSettingsEvents.addEventListener('change', listener);

/**
 * The settings as `init` left them, so that starting doesn't read the file again for each one. Only until the page has
 * got them or anything is changed: from then on the file is read each time, as another ClipPress window may write it.
 */
let startSettings: Record<string, unknown> | undefined;
function endStart() {
  startSettings = undefined;
}

export function get<T extends keyof Config>(key: T): Config[T] {
  return startSettings != null ? startSettings[key] as Config[T] : store.get(key);
}

/** At most one disk read and one bridge response, with no remote object proxies in the renderer. */
export function getSnapshotJson() {
  const json = JSON.stringify(startSettings ?? store.store);
  // The page has them now.
  endStart();
  return json;
}

export function set<T extends keyof Config>(key: T, val: Config[T]) {
  endStart();
  // Reads the file just before writing it, so what another window changed since is kept.
  retrySettingsWrite(() => {
    if (val === undefined) store.delete(key);
    else store.set(key, val);
  });
  if (key === 'enableUpdateCheck' || key === 'updateMode' || key === 'allowMultipleInstances') updateSettingsEvents.dispatchEvent(new Event('change'));
}

export function reset<T extends keyof Config>(key: T) {
  set(key, defaults[key]);
}

/** Several settings in one write: each set() rewrites the whole file, and "Reset all settings" names nearly all of them. */
export function resetMany(keys: (keyof Config)[]) {
  endStart();
  const resetKeys = new Set<string>(keys);
  retrySettingsWrite(() => {
    // Read again for each try, like set().
    store.store = Object.fromEntries([
      ...Object.entries(store.store).filter(([key]) => !resetKeys.has(key)),
      ...keys.filter((key) => defaults[key] !== undefined).map((key) => [key, defaults[key]]),
    ]);
  });
  if (keys.some((key) => key === 'enableUpdateCheck' || key === 'updateMode' || key === 'allowMultipleInstances')) updateSettingsEvents.dispatchEvent(new Event('change'));
}

let customStoragePath: string | undefined;

/** Opens the settings file, and returns what it holds (nothing if there is none). Writes nothing. */
function createStore() {
  let stored: Record<string, unknown> = {};
  store = new Store({
    clearInvalidConfig: false,
    // The constructor reads the file, so what it read is taken here instead of reading it again.
    deserialize: (text: string) => {
      stored = JSON.parse(text);
      return stored;
    },
    ...(customStoragePath != null ? { cwd: customStoragePath } : {}),
  });
  return stored;
}

/** Writes `next`, unless the file no longer holds `expected`. The check and the write are one synchronous step. */
function saveUnlessChanged(expected: Record<string, unknown>, next: Record<string, unknown>) {
  let saved = false;
  retrySettingsWrite(() => {
    if (!isDeepStrictEqual({ ...store.store }, expected)) return;
    store.store = next;
    saved = true;
  });
  return saved;
}

/**
 * The config file itself, in whichever directory electron-store was pointed at.
 *
 * `customStoragePath` is a directory — electron-store is given it as `cwd` and writes
 * `config.json` inside it — so the file name has to be joined on in both cases. It used
 * to be appended only for the default location, which left the portable build (always a
 * neighbour config dir on Windows) handing a directory to `copyFile` and to the
 * "show config file" menu item.
 */
export const getConfigPath = () => join(customStoragePath ?? app.getPath('userData'), configFileName);

/** The folder ClipPress keeps its own files in: the portable settings folder if there is one, else app data. */
export const getDataDir = () => customStoragePath ?? app.getPath('userData');

async function tryBackupConfigFile(oldConfigVersion: number, appVersion: string) {
  try {
    const configPath = getConfigPath();
    const backupPath = `${configPath}.backup-v${appVersion}-${oldConfigVersion}-${Date.now()}`;
    await copyFile(configPath, backupPath);
    logger.info(`Backed up config file to ${backupPath}`);
  } catch (err) {
    logger.error('Failed to backup config file', err);
  }
}

export interface PreservedCorruptConfig {
  configPath: string,
  backupPath: string,
}

let preservedCorruptConfig: PreservedCorruptConfig | undefined;

/** Set when startup found an unreadable config file and kept a copy of it. */
export const getPreservedCorruptConfig = () => preservedCorruptConfig;

/**
 * Preserves unreadable settings before opening the store, which is configured to refuse
 * invalid JSON instead of silently clearing it.
 *
 * electron-store's `clearInvalidConfig` default means a config file that does not parse
 * is silently replaced by an empty one, and the next `set()` writes over it for good. We
 * cannot recover the settings automatically — we do not know what was in there — but we
 * can make sure the file itself still exists and say so.
 */
async function preserveUnreadableConfigFile() {
  preservedCorruptConfig = await preserveUnreadableConfig(getConfigPath());
  if (preservedCorruptConfig != null) {
    logger.error(`Config file could not be read; kept a copy at ${preservedCorruptConfig.backupPath} and starting from defaults`);
  }
}

/** Settings are kept in the installation folder of an installed copy, so installing an update would delete them. */
let settingsInInstallationFolder = false;

/** Whether installing an update now would delete settings (see init). Updates are then not installed. */
export const areSettingsInInstallationFolder = () => settingsInInstallationFolder;

/**
 * See moveSettingsOutOfInstallFolder. Never stops startup: the settings in app data are used
 * regardless, and an import that failed part-way is finished at the next start. Resolves with
 * whether settings are still left in the installation folder.
 */
async function importSettingsFromInstallFolder(installDir: string) {
  const outcome = await moveSettingsOutOfInstallFolder({ installDir, configDir: app.getPath('userData'), now: new Date() });
  if (outcome.imported != null) logger.info('Moved the settings file out of the installation folder, which updates delete', outcome.imported);
  if (outcome.settingsLeft) {
    logger.error('Settings are still in the installation folder: not installing updates in this run, and trying again at the next start', outcome.error);
  }
  return outcome.settingsLeft;
}

/** Whether the folder `dir` is inside the installation folder. If that cannot be told, it may be. */
async function isInInstallationFolder(dir: string, installDir: string) {
  try {
    return await isWindowsFolderInside(dir, installDir);
  } catch (err) {
    logger.error('Could not tell whether a settings folder is inside the installation folder, so taking it to be', dir, err);
    return true;
  }
}

/**
 * For an installed copy: keeps its settings out of the installation folder, which every update and
 * reinstall deletes, and resolves with whether settings are still in it (see areSettingsInInstallationFolder).
 */
async function keepSettingsOutOfInstallationFolder(installDir: string, customConfigDir: string | undefined) {
  // The folder of the settings in use when given with --config-dir (the user's choice: never moved,
  // but never deleted by an update either), and the app-data folder that settings are moved into.
  // By what the folders are, not how their paths are written: through a junction, say.
  let settingsDirInside: string | undefined;
  for (const dir of [customConfigDir, app.getPath('userData')]) {
    // eslint-disable-next-line no-await-in-loop
    if (dir != null && await isInInstallationFolder(dir, installDir)) {
      settingsDirInside = dir;
      break;
    }
  }
  // Also for an installer run by hand, which cannot know where --config-dir points (or pointed at
  // an earlier start). The installer installs nothing while one of these folders has settings.
  let noted: string[] = [];
  try {
    noted = await noteSettingsFoldersForInstaller({
      installDir,
      settingsDir: settingsDirInside,
      stillHasSettings: async (dir) => {
        try {
          await access(join(dir, configFileName));
        } catch (err) {
          // Unless they are certainly gone (moved out, say), they may still be there.
          if (err instanceof Error && 'code' in err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) return false;
        }
        return isInInstallationFolder(dir, installDir);
      },
    });
  } catch (err) {
    logger.error('Could not tell the installer about settings in the installation folder', settingsDirInside, err);
  }
  if (settingsDirInside != null) {
    logger.warn('A settings folder is inside the installation folder, which updates and reinstalls delete: not installing updates', settingsDirInside);
    return true;
  }
  // An installed copy never keeps settings next to its executable: updates delete that folder.
  // Also with --config-dir: a later start without it uses them, and an update must not delete them.
  const settingsLeft = await importSettingsFromInstallFolder(installDir);
  if (noted.length > 0) {
    logger.warn('Settings folders used at earlier starts are still inside the installation folder: not installing updates', noted);
    return true;
  }
  return settingsLeft;
}

/**
 * Everything ClipPress changes in a settings file from an earlier version (or none), in the order the versions came.
 * `storedKeys` are those the file had, before the defaults were filled in.
 */
function migrateSettings(draft: SettingsDraft, storedKeys: ReadonlySet<string>) {
  if (!['automatic', 'ask'].includes(draft.get('updateMode'))) draft.set('updateMode', defaults.updateMode);
  // 'date' and 'name' from before the shelf could be turned round still mean oldest first and A to Z.
  if (!['date', 'date-desc', 'name', 'name-desc'].includes(draft.get('shelfOrder'))) draft.set('shelfOrder', defaults.shelfOrder);

  // migrate old configs:
  const enableTransferTimestamps = draft.get('enableTransferTimestamps'); // todo remove after a while
  if (enableTransferTimestamps != null) {
    logger.info('Migrating enableTransferTimestamps');
    draft.delete('enableTransferTimestamps');
    draft.set('treatOutputFileModifiedTimeAsStart', enableTransferTimestamps ? true : undefined);
  }

  const cleanupChoices = draft.get('cleanupChoices'); // todo remove after a while
  if (cleanupChoices != null && cleanupChoices.closeFile == null) {
    logger.info('Migrating cleanupChoices.closeFile');
    draft.set('cleanupChoices', { ...cleanupChoices, closeFile: true });
  }

  // "Move the original to the trash" + "Do this automatically after each export" in the clean-up dialog is now the
  // Export setting "Move the original to the Recycle Bin" (under After exporting), which never deletes permanently.
  // Only an unattended setup (no "Ask me each time") becomes the switch, and the old automatic trigger is
  // retired so that turning the switch off really stops it. Asked-each-time setups keep asking.
  const legacyCleanupChoices = draft.get('cleanupChoices') as (Config['cleanupChoices'] & { trashSourceFile?: boolean }) | undefined;
  if (!storedKeys.has('trashSourceAfterExport') && legacyCleanupChoices?.cleanupAfterExport && legacyCleanupChoices.trashSourceFile && !legacyCleanupChoices.askForCleanup) {
    logger.info('Migrating cleanupChoices.trashSourceFile to trashSourceAfterExport');
    draft.set('trashSourceAfterExport', true);
    draft.set('cleanupChoices', { ...legacyCleanupChoices, trashSourceFile: false } as Config['cleanupChoices']);
  }

  // LosslessCut's thumbnail row is the clips lane's filmstrip now (filmstripEnabled). conf stored the row's default, off,
  // for everyone, so a stored "off" says nothing about what they'd want of the filmstrip.
  if (storedKeys.has('thumbnailsEnabled')) deleteStored('thumbnailsEnabled');

  // Beta 5's "Store next to media file" (storeProjectInWorkingDir false) was a deliberate choice, as conf stored the
  // default true for everyone else: keep those edits beside the recordings rather than moving them into ClipPress's folder.
  const storeProjectInWorkingDir = draft.get('storeProjectInWorkingDir') as boolean | undefined; // todo remove after a while
  if (storeProjectInWorkingDir != null) {
    if (storeProjectInWorkingDir === false && !storedKeys.has('projectFileLocation')) {
      logger.info('Migrating storeProjectInWorkingDir to projectFileLocation');
      draft.set('projectFileLocation', 'recording');
    }
    draft.delete('storeProjectInWorkingDir');
  }

  const customOutDir = draft.get('customOutDir'); // todo remove after a while
  if (customOutDir != null) {
    logger.info('Migrating customOutDir to recentCustomOutDirs');
    draft.delete('customOutDir');
    draft.set('recentCustomOutDirs', [customOutDir]);
    draft.set('enableCustomOutDir', customOutDir != null);
  }

  const hasSizeLimitControlMode = storedKeys.has('sizeLimitControlMode');
  const hasSizeLimitPreset = storedKeys.has('sizeLimitPreset');
  const hasSizeLimitAdvancedEncoder = storedKeys.has('sizeLimitAdvancedEncoder');
  const hasSizeLimitAdvancedTwoPass = storedKeys.has('sizeLimitAdvancedTwoPass');

  const hasLegacySizeLimitSettings = storedKeys.has('sizeLimitCodec') || storedKeys.has('sizeLimitQuality');
  if (hasLegacySizeLimitSettings && (!hasSizeLimitControlMode || !hasSizeLimitPreset || !hasSizeLimitAdvancedEncoder || !hasSizeLimitAdvancedTwoPass)) {
    logger.info('Migrating size-limited export mode settings');

    const sizeLimitCodec = draft.get('sizeLimitCodec');
    const sizeLimitQuality = draft.get('sizeLimitQuality');

    if (sizeLimitQuality === 'fast') {
      if (!hasSizeLimitControlMode) draft.set('sizeLimitControlMode', 'simple');
      if (!hasSizeLimitPreset) draft.set('sizeLimitPreset', 'fast');
      if (!hasSizeLimitAdvancedEncoder) draft.set('sizeLimitAdvancedEncoder', 'h264_nvenc');
      if (!hasSizeLimitAdvancedTwoPass) draft.set('sizeLimitAdvancedTwoPass', false);
    } else if (sizeLimitCodec === 'av1') {
      if (!hasSizeLimitControlMode) draft.set('sizeLimitControlMode', 'simple');
      if (!hasSizeLimitPreset) draft.set('sizeLimitPreset', 'max_quality');
      if (!hasSizeLimitAdvancedEncoder) draft.set('sizeLimitAdvancedEncoder', 'av1_cpu');
      if (!hasSizeLimitAdvancedTwoPass) draft.set('sizeLimitAdvancedTwoPass', false);
    } else {
      if (!hasSizeLimitControlMode) draft.set('sizeLimitControlMode', 'advanced');
      if (!hasSizeLimitPreset) draft.set('sizeLimitPreset', 'max_quality');
      if (!hasSizeLimitAdvancedEncoder) draft.set('sizeLimitAdvancedEncoder', 'h264_cpu');
      if (!hasSizeLimitAdvancedTwoPass) draft.set('sizeLimitAdvancedTwoPass', true);
    }
  }

  const storedSizeLimitPreset = draft.get('sizeLimitPreset') as string | undefined;
  if (storedSizeLimitPreset === 'ultra_fast') {
    logger.info('Migrating ultra_fast size-limited preset to fast');
    draft.set('sizeLimitPreset', 'fast');
  }

  if (!draft.has('sizeLimitSimpleResolution')) draft.set('sizeLimitSimpleResolution', defaults.sizeLimitSimpleResolution);
  if (!draft.has('sizeLimitSimpleResolutionTouched')) draft.set('sizeLimitSimpleResolutionTouched', defaults.sizeLimitSimpleResolutionTouched);
  if (!draft.has('sizeLimitSimpleFps')) draft.set('sizeLimitSimpleFps', defaults.sizeLimitSimpleFps);
  if (!draft.has('sizeLimitSimpleFpsTouched')) draft.set('sizeLimitSimpleFpsTouched', defaults.sizeLimitSimpleFpsTouched);
  if (!draft.has('sizeLimitAdvancedResolution')) draft.set('sizeLimitAdvancedResolution', defaults.sizeLimitAdvancedResolution);
  if (!draft.has('sizeLimitAdvancedFps')) draft.set('sizeLimitAdvancedFps', defaults.sizeLimitAdvancedFps);
  if (!draft.has('sizeLimitAdvancedAv1CpuPreset')) draft.set('sizeLimitAdvancedAv1CpuPreset', defaults.sizeLimitAdvancedAv1CpuPreset);
  if (!draft.has('sizeLimitAdvancedAv1NvencPreset')) draft.set('sizeLimitAdvancedAv1NvencPreset', defaults.sizeLimitAdvancedAv1NvencPreset);
  if (!draft.has('sizeLimitAdvancedH264CpuPreset')) draft.set('sizeLimitAdvancedH264CpuPreset', defaults.sizeLimitAdvancedH264CpuPreset);
  if (!draft.has('sizeLimitAdvancedH264NvencPreset')) draft.set('sizeLimitAdvancedH264NvencPreset', defaults.sizeLimitAdvancedH264NvencPreset);
  if (!draft.has('sizeLimitAdvancedHevcCpuPreset')) draft.set('sizeLimitAdvancedHevcCpuPreset', defaults.sizeLimitAdvancedHevcCpuPreset);
  if (!draft.has('sizeLimitAdvancedHevcNvencPreset')) draft.set('sizeLimitAdvancedHevcNvencPreset', defaults.sizeLimitAdvancedHevcNvencPreset);

  const hasSizeLimitSeparateNamingMode = storedKeys.has('sizeLimitSeparateNamingMode');
  const hasSizeLimitMergedNamingMode = storedKeys.has('sizeLimitMergedNamingMode');

  if (!hasSizeLimitSeparateNamingMode || !hasSizeLimitMergedNamingMode) {
    logger.info('Migrating size-limited export naming mode settings');

    const legacySeparateTemplate = draft.get('outSegTemplate');
    const legacyMergedTemplate = draft.get('mergedFileTemplate');

    // eslint-disable-next-line no-template-curly-in-string
    const legacyDefaultCutFileTemplate = '${FILENAME}-${CUT_FROM}-${CUT_TO}${SEG_SUFFIX}${EXT}';
    // eslint-disable-next-line no-template-curly-in-string
    const legacyDefaultCutMergedFileTemplate = '${FILENAME}-cut-merged-${EPOCH_MS}${EXT}';

    if (!hasSizeLimitSeparateNamingMode) {
      draft.set('sizeLimitSeparateNamingMode', legacySeparateTemplate != null && legacySeparateTemplate !== legacyDefaultCutFileTemplate ? 'custom_template' : 'auto');
    }

    if (!hasSizeLimitMergedNamingMode) {
      draft.set('sizeLimitMergedNamingMode', legacyMergedTemplate != null && legacyMergedTemplate !== legacyDefaultCutMergedFileTemplate ? 'custom_template' : 'auto');
    }
  }

  // Preserve templates saved before size-limited and lossless naming were separated.
  if (draft.get('sizeLimitCutFileTemplate') == null && draft.get('sizeLimitSeparateNamingMode') === 'custom_template') {
    draft.set('sizeLimitCutFileTemplate', draft.get('outSegTemplate'));
  }
  if (draft.get('sizeLimitCutMergedFileTemplate') == null && draft.get('sizeLimitMergedNamingMode') === 'custom_template') {
    draft.set('sizeLimitCutMergedFileTemplate', draft.get('mergedFileTemplate'));
  }

  // const configVersion: number = draft.get('version');

  // A hand-edited settings file (Help > Configuration file) mustn't stop ClipPress from starting: only well-formed
  // shortcuts are kept, and the default ones if the list itself is broken.
  const storedBindings: unknown = draft.get('keyBindings');
  const validBindings = Array.isArray(storedBindings)
    ? storedBindings.filter((binding: unknown): binding is KeyBinding => binding != null && typeof binding === 'object' && typeof (binding as KeyBinding).keys === 'string' && (binding as KeyBinding).keys.length > 0 && typeof (binding as KeyBinding).action === 'string')
    : defaultKeyBindings;
  if (!Array.isArray(storedBindings) || validBindings.length !== storedBindings.length) {
    logger.warn('Dropped malformed keyboard shortcuts from the settings file');
    draft.set('keyBindings', validBindings);
  }

  const keyBindings = (draft.get('keyBindings') as KeyBinding[]).map(({ keys, action }) => ({ keysStr: keys, keys: keys.split('+'), action }));

  // assume that if there is one binding with ctrl, then it's the old format where keys were stored as strings like "Ctrl+Shift+S". We want to migrate to the new format where keys are stored as "ControlLeft+ShiftLeft+KeyS"
  // todo remove after a while
  if (keyBindings.some(({ keys }) => keys.some((k) => k.toLowerCase() === 'ctrl'))) {
    draft.requestBackup();

    const newBindings = keyBindings.map(({ keys: keysOrig, keysStr, action }) => {
      try {
        assert(keysOrig.length > 0 && keysOrig.every((k) => k.length > 0), 'Invalid keys');

        const map: Record<string, string> = {
          /* eslint-disable quote-props */
          'esc': 'Escape',
          '1': 'Digit1',
          '2': 'Digit2',
          '3': 'Digit3',
          '4': 'Digit4',
          '5': 'Digit5',
          '6': 'Digit6',
          '7': 'Digit7',
          '8': 'Digit8',
          '9': 'Digit9',
          '0': 'Digit0',
          '-': 'Minus',
          '=': 'Equal',
          'backspace': 'Backspace',
          'tab': 'Tab',
          'q': 'KeyQ',
          'w': 'KeyW',
          'e': 'KeyE',
          'r': 'KeyR',
          't': 'KeyT',
          'y': 'KeyY',
          'u': 'KeyU',
          'i': 'KeyI',
          'o': 'KeyO',
          'p': 'KeyP',
          '[': 'BracketLeft',
          ']': 'BracketRight',
          'enter': 'Enter',
          'a': 'KeyA',
          's': 'KeyS',
          'd': 'KeyD',
          'f': 'KeyF',
          'g': 'KeyG',
          'h': 'KeyH',
          'j': 'KeyJ',
          'k': 'KeyK',
          'l': 'KeyL',
          ';': 'Semicolon',
          '\'': 'Quote',
          '`': 'Backquote',
          '\\': 'Backslash',
          'z': 'KeyZ',
          'x': 'KeyX',
          'c': 'KeyC',
          'v': 'KeyV',
          'b': 'KeyB',
          'n': 'KeyN',
          'm': 'KeyM',
          ',': 'Comma',
          '.': 'Period',
          '/': 'Slash',
          '*': 'NumpadMultiply',
          'space': 'Space',
          'capslock': 'CapsLock',
          'f1': 'F1',
          'f2': 'F2',
          'f3': 'F3',
          'f4': 'F4',
          'f5': 'F5',
          'f6': 'F6',
          'f7': 'F7',
          'f8': 'F8',
          'f9': 'F9',
          'f10': 'F10',
          'pause': 'Pause',
          'f11': 'F11',
          'f12': 'F12',
          'f13': 'F13',
          'f14': 'F14',
          'f15': 'F15',
          'f16': 'F16',
          'f17': 'F17',
          'f18': 'F18',
          'f19': 'F19',
          'f20': 'F20',
          'f21': 'F21',
          'f22': 'F22',
          'f23': 'F23',
          'f24': 'F24',
          '(': 'NumpadParenLeft',
          ')': 'NumpadParenRight',
          'help': 'Help',
          'numlock': 'NumLock',
          'home': 'Home',
          'up': 'ArrowUp',
          'pageup': 'PageUp',
          'left': 'ArrowLeft',
          'right': 'ArrowRight',
          'end': 'End',
          'down': 'ArrowDown',
          'pagedown': 'PageDown',
          'ins': 'Insert',
          'del': 'Delete',

          // modifiers
          'ctrl': 'ControlLeft',
          'shift': 'ShiftLeft',
          'alt': 'AltLeft',
          'meta': 'MetaLeft',
          /* eslint-enable quote-props */
        };

        const newKeys = keysOrig.flatMap((k) => {
          if (k === 'plus') return ['shift', '='];
          if (k === 'command') return ['meta'];
          if (k === 'option') return ['alt'];
          if (k === 'return') return ['enter'];
          if (k === 'escape') return ['esc'];
          return [k];
        }).map((k) => {
          const mapped = map[k.toLowerCase()];
          assert(mapped != null, `Unknown key: ${k}`);
          return mapped;
        });

        return { keys: newKeys.join('+'), action };
      } catch (err) {
        logger.error('Failed to migrate old keyboard binding', keysStr, action, err);
        return { keys: keysStr, action };
      }
    });
    draft.set('keyBindings', newBindings);

    logger.info('Migrated config to version 2');
    draft.set('version', 2);
  }

  if (draft.get('segmentSpeedShortcutsMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const addedBindings = defaultKeyBindings.filter((binding) => binding.action === 'toggleSegmentSpeedControls'
      && !existingBindings.some((existing) => existing.keys === binding.keys || existing.action === binding.action));
    if (addedBindings.length > 0) draft.set('keyBindings', [...existingBindings, ...addedBindings]);
    draft.set('segmentSpeedShortcutsMigrated', true);
  }

  // T used to toggle "strip all tracks", which silently left every track out of the next export
  // when pressed by accident. It now adds text. Settings still holding that old default get the new
  // one; a T the user bound to something else is left alone, and strip-all stays bindable.
  if (draft.get('textShortcutMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const withoutOldDefault = existingBindings.filter((existing) => !(existing.keys === 'KeyT' && existing.action === 'toggleStripAll'));
    const tIsFree = !withoutOldDefault.some((existing) => existing.keys === 'KeyT');
    const hasTextBinding = withoutOldDefault.some((existing) => existing.action === 'addTextOverlay');
    const migrated = tIsFree && !hasTextBinding ? [...withoutOldDefault, { keys: 'KeyT', action: 'addTextOverlay' as const }] : withoutOldDefault;
    if (migrated.length !== existingBindings.length || migrated.some((binding, i) => binding !== existingBindings[i])) draft.set('keyBindings', migrated);
    draft.set('textShortcutMigrated', true);
  }

  // The clips folder offer once more (Beta 7): "Show them" also marks it answered, and Reset all settings before 6.8
  // cleared the folder but not that mark, so neither the list nor the offer could come back. Asked once more; a
  // second "no" sticks.
  if (draft.get('clipsFolderOfferReaskMigrated') !== true) {
    if (draft.get('clipsFolder') == null && draft.get('clipsFolderOfferDismissed') === true) {
      logger.info('Offering the clips folder once more');
      draft.set('clipsFolderOfferDismissed', false);
    }
    draft.set('clipsFolderOfferReaskMigrated', true);
  }

  // Ctrl+Y redo for existing settings too, unless Ctrl+Y (either Ctrl key) already does something.
  if (draft.get('redoCtrlYShortcutMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const isCtrlY = (keys: string) => { const parts = keys.split('+'); return parts.length === 2 && parts.includes('KeyY') && (parts.includes('ControlLeft') || parts.includes('ControlRight')); };
    if (!existingBindings.some((existing) => isCtrlY(existing.keys))) draft.set('keyBindings', [...existingBindings, { keys: 'ControlLeft+KeyY', action: 'redo' }]);
    draft.set('redoCtrlYShortcutMigrated', true);
  }

  // Quick export presets still at their first defaults: Discord 20 MB, Email 17 MB, and a real name for the first.
  if (draft.get('quickExportPresetsMigrated') !== true) {
    const existingPresets = normalizeQuickExportPresets(draft.get('quickExportPresets'));
    const migratedPresets = migrateQuickExportPresets(existingPresets);
    if (migratedPresets.some((preset, i) => preset !== existingPresets[i])) draft.set('quickExportPresets', migratedPresets);
    draft.set('quickExportPresetsMigrated', true);
  }

  // Single keys that did something hard to notice by accident: D opened the clean-up dialog, R rotated the export.
  // Settings still holding those defaults lose D, and R zooms / crops instead (if that has no key of its own).
  if (draft.get('riskyLetterShortcutsMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const cropBound = existingBindings.some((existing) => existing.action === 'editCurrentSegmentCrop');
    const migrated = existingBindings.flatMap((existing): KeyBinding[] => {
      if (existing.keys === 'KeyD' && existing.action === 'cleanupFilesDialog') return [];
      if (existing.keys === 'KeyR' && existing.action === 'increaseRotation') return cropBound ? [] : [{ keys: 'KeyR', action: 'editCurrentSegmentCrop' }];
      return [existing];
    });
    if (migrated.length !== existingBindings.length || migrated.some((binding, i) => binding !== existingBindings[i])) draft.set('keyBindings', migrated);
    draft.set('riskyLetterShortcutsMigrated', true);
  }

  // Delete removes the selected clips, for existing settings too, unless Delete already does something.
  if (draft.get('deleteClipsShortcutMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    if (!existingBindings.some((existing) => existing.keys === 'Delete' || existing.action === 'removeSelectedClips')) draft.set('keyBindings', [...existingBindings, { keys: 'Delete', action: 'removeSelectedClips' as const }]);
    draft.set('deleteClipsShortcutMigrated', true);
  }

  // Ctrl+E and Ctrl+1/2/3 (quick exports) for existing settings too, where those keys are still free.
  if (draft.get('quickExportShortcutsMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const withQuickExports = addQuickExportKeyBindings(existingBindings);
    if (withQuickExports !== existingBindings) draft.set('keyBindings', withQuickExports);
    draft.set('quickExportShortcutsMigrated', true);
  }

  // Alt+P shows and hides the Clips panel, Ctrl+D duplicates a clip: for existing settings too, where the key is still
  // free and the action has none.
  if (draft.get('panelDuplicateShortcutsMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    // Either Alt (Ctrl…) does the same, in any order: AltRight+KeyP already in use counts.
    const normalize = (keys: string) => keys.split('+').map((key) => key.replace(/^(Control|Shift|Alt|Meta)Right$/, '$1Left')).sort().join('+');
    const added = defaultKeyBindings.filter((binding) => (binding.action === 'toggleSegmentsList' || binding.action === 'duplicateCurrentSegment')
      && !existingBindings.some((existing) => normalize(existing.keys) === normalize(binding.keys) || existing.action === binding.action));
    if (added.length > 0) draft.set('keyBindings', [...existingBindings, ...added]);
    draft.set('panelDuplicateShortcutsMigrated', true);
  }

  // Ctrl+Shift+R opens the clip's speed window, for existing settings too, where the key is still free and the action
  // has none.
  if (draft.get('changeSpeedShortcutMigrated') !== true) {
    const existingBindings = draft.get('keyBindings') as KeyBinding[];
    const normalize = (keys: string) => keys.split('+').map((key) => key.replace(/^(Control|Shift|Alt|Meta)Right$/, '$1Left')).sort().join('+');
    const added = defaultKeyBindings.filter((binding) => binding.action === 'changeCurrentSegmentSpeed'
      && !existingBindings.some((existing) => normalize(existing.keys) === normalize(binding.keys) || existing.action === binding.action));
    if (added.length > 0) draft.set('keyBindings', [...existingBindings, ...added]);
    draft.set('changeSpeedShortcutMigrated', true);
  }

  // The mouse's shortcuts are recorded like keys (Beta 7): made once from each gesture's modifier and those added in
  // Settings, which the settings file then no longer keeps. One write for it all, and none once done.
  const current: Record<string, unknown> = draft.toObject();
  const legacyStored = new Set<string>(legacyMouseSettings.filter((key) => key in current));
  const migrating = !storedKeys.has('mouseBindings');
  if (migrating && legacyStored.size > 0) logger.info('Migrating the mouse gestures\' modifiers to mouse shortcuts');
  const mouseBindings = migrating ? migrateLegacyMouseSettings(Object.fromEntries(legacyMouseSettings.map((key) => [key, current[key]]))) : sanitizeMouseBindings(current['mouseBindings']);
  if (!migrating && mouseBindings !== current['mouseBindings']) logger.warn('Dropped malformed mouse shortcuts from the settings file');
  if (migrating || legacyStored.size > 0 || mouseBindings !== current['mouseBindings']) {
    for (const key of legacyStored) draft.delete(key);
    draft.set('mouseBindings', mouseBindings);
  }
}

/** The defaults a file can hold: it can't hold `undefined`. */
const storableDefaults = Object.fromEntries(Object.entries(defaults).filter(([, value]) => value !== undefined));

/**
 * Opens the settings file and brings it up to date: read once, changed in memory, and written once if anything changed
 * (each setting used to be its own read and write of the whole file). As the write comes later than the read, the file is
 * read again just before it: if another ClipPress window saved something meanwhile, the newer file is brought up to date
 * instead, so its change isn't undone.
 */
async function openSettings() {
  let failures = 0;
  let backedUp = false;
  const waitAfterFailure = async (err: unknown) => {
    failures += 1;
    if (failures >= 5) throw new Error('Timed out while creating config store', { cause: err });
    await new Promise((r) => setTimeout(r, 2000));
    logger.error('Failed to create config store, retrying', err);
  };

  for (;;) {
    let stored: Record<string, unknown> | undefined;
    try {
      stored = createStore();
    } catch (err) {
      // eslint-disable-next-line no-await-in-loop
      await waitAfterFailure(err);
    }
    if (stored != null) {
      const draft = new SettingsDraft({ ...storableDefaults, ...stored });
      // Not retried: it can only fail the same way again.
      migrateSettings(draft, new Set(Object.keys(stored)));
      if (draft.needsBackup && !backedUp) {
        backedUp = true;
        // eslint-disable-next-line no-await-in-loop
        await tryBackupConfigFile(1, app.getVersion());
      }
      const settings = draft.toObject();
      try {
        if (isDeepStrictEqual(settings, stored) || saveUnlessChanged(stored, settings)) {
          startSettings = settings;
          return;
        }
        logger.info('The settings were changed meanwhile, starting over with the newer ones');
      } catch (err) {
        // eslint-disable-next-line no-await-in-loop
        await waitAfterFailure(err);
      }
    }
  }
}

export async function init({ customConfigDir }: { customConfigDir: string | undefined }) {
  const installDir = getInstallationDir();
  if (installDir != null) settingsInInstallationFolder = await keepSettingsOutOfInstallationFolder(installDir, customConfigDir);
  customStoragePath = customConfigDir ?? (installDir == null ? await lookForNeighbourConfigFile() : undefined);
  if (customStoragePath) logger.info('customStoragePath', customStoragePath);

  await preserveUnreadableConfigFile();
  await openSettings();
}
