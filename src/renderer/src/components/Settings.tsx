import type { ChangeEventHandler, KeyboardEventHandler, ReactNode } from 'react';
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FiChevronRight, FiFolder, FiSearch } from 'react-icons/fi';
import invariant from 'tiny-invariant';
import useTranslation from '../hooks/useTranslation';

import AutoExportToggler from './AutoExportToggler';
import Switch from './Switch';
import UpdateSettings from './UpdateSettings';
import useUserSettings from '../hooks/useUserSettings';
import { askForFfPath, showOpenDialog } from '../dialogs';
import RevertButton from './RevertButton';
import ConfirmButton from './ConfirmButton';
import settingDefaults from '../settingDefaults';
import { getEnableImportChaptersOptions, isMasBuild, isStoreBuild, isWindows } from '../util';
import type { SupportedLanguage } from '../../../common/i18n';
import { langNames } from '../../../common/i18n';
import type { CaptureFormat, Config, EnableImportChapters, ProjectFileLocation, SizeLimitVideoFormat, TimecodeFormat } from '../../../common/types.js';
import { getProjectsDir, getProjectStoreEnv } from '../projectStore';
import styles from './Settings.module.css';
import Select from './Select';
import Button from './Button';
import NumberSettingRow from './NumberSettingRow';
import OutDirButtons from './OutDirButtons';
import SettingRow from './SettingRow';
import QuickExportSettings from './QuickExportSettings';
import ShortcutSettings from './ShortcutSettings';
import TextInput from './TextInput';
import Slider from './Slider';
import HelpTip from './HelpTip';
import SearchHighlight from './SearchHighlight';
import SearchMatch from './SearchMatch';
import { SettingsGroupContext, SettingsSearchContext } from './settingsSearch';
import { createValueStore, useStoredValue } from '../valueStore';
import type { ValueStore } from '../valueStore';
import getAfterExportAction from '../afterExportAction';
import type { AfterExportAction } from '../afterExportAction';

export type SettingsCategory = 'general' | 'interface' | 'editing' | 'export' | 'shortcuts' | 'updates' | 'advanced';
type Category = SettingsCategory;

/**
 * Some of a tab's settings under a small heading, as the Shortcuts tab's groups. The search finds them by the heading
 * too (and by `keywords`, such as a tab's old name); a group with nothing found hides with its heading (CSS).
 */
function SettingsGroup({ title, help, keywords, children }: { title: string, help?: ReactNode, keywords?: string, children: ReactNode }) {
  return (
    <SettingsGroupContext.Provider value={keywords != null ? `${title} ${keywords}` : title}>
      <section className={styles['settingsGroup']}>
        <h3 className={styles['groupTitle']}>
          <SearchHighlight text={title} />
          {help}
        </h3>
        {children}
      </section>
    </SettingsGroupContext.Provider>
  );
}

/** The search box: a letter typed draws it and what it changes in the settings, not all of them. */
function SettingsSearchBox({ search }: { search: ValueStore<string> }) {
  const { t } = useTranslation();
  const query = useStoredValue(search);
  const ref = useRef<HTMLInputElement>(null);

  // Escape in the search box clears a search first; only one with nothing to clear closes Settings. The dialog closes on
  // any Escape not already handled, from a listener on the document, so this one listens on the window, before it.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (search.get() === '' || e.key !== 'Escape' || e.target !== ref.current) return;
      e.preventDefault();
      search.set('');
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [search]);

  return (
    <div className={styles['settingsSearch']}>
      <FiSearch aria-hidden />
      <TextInput ref={ref} value={query} onChange={(e) => search.set(e.target.value)} placeholder={t('Search settings')} aria-label={t('Search settings')} />
    </div>
  );
}

function NoResults({ search }: { search: ValueStore<string> }) {
  const { t } = useTranslation();
  const query = useStoredValue(search);
  return <div className={styles['noResults']}>{t('No settings match "{{query}}".', { query })}</div>;
}

function Settings({
  category,
  setCategory,
  onKeyboardShortcutsDialogRequested,
  askForCleanupChoices,
  onProjectFileLocationChange,
}: {
  /** The tab shown: held by the app, so the shortcuts dialog can open Settings at Shortcuts. */
  category: Category,
  setCategory: (newCategory: Category) => void,
  onKeyboardShortcutsDialogRequested: () => void,
  askForCleanupChoices: () => Promise<unknown>,
  onProjectFileLocationChange: (location: ProjectFileLocation) => Promise<void>,
}) {
  const { t } = useTranslation();
  // Searching shows the matching settings of every tab at once. What's searched for is kept out of this component's own
  // state, so typing draws only the rows it changes.
  const [search] = useState(() => createValueStore(''));
  const searching = useSyncExternalStore(search.subscribe, () => search.get().trim() !== '');
  const projectLocationId = useId();
  const showProjectsFolder = useCallback(() => {
    window.require('electron').shell.openPath(getProjectsDir(getProjectStoreEnv())).catch?.(() => undefined);
  }, []);

  const { customOutDir, clipsFolder, setClipsFolder, cleanupChoices, simpleMode, captureFormat, setCaptureFormat, waveformHeight, setWaveformHeight, keyframeCut, toggleKeyframeCut, timecodeFormat, setTimecodeFormat, invertCutSegments, setInvertCutSegments, askBeforeClose, setAskBeforeClose, enableImportChapters, setEnableImportChapters, enableAskForFileOpenAction, setEnableAskForFileOpenAction, autoSaveProjectFile, setAutoSaveProjectFile, language, setLanguage, hideNotifications, setHideNotifications, hideOsNotifications, setHideOsNotifications, autoLoadTimecode, setAutoLoadTimecode, enableAutoHtml5ify, setEnableAutoHtml5ify, customFfPath, setCustomFfPath, projectFileLocation, captureFrameMethod, setCaptureFrameMethod, captureFrameQuality, setCaptureFrameQuality, captureFrameFileNameFormat, setCaptureFrameFileNameFormat, enableNativeHevc, setEnableNativeHevc, allowMultipleInstances, setAllowMultipleInstances, preferStrongColors, setPreferStrongColors, treatInputFileModifiedTimeAsStart, setTreatInputFileModifiedTimeAsStart, treatOutputFileModifiedTimeAsStart, setTreatOutputFileModifiedTimeAsStart, exportConfirmEnabled, toggleExportConfirmEnabled, storeWindowBounds, setStoreWindowBounds, reducedMotion, setReducedMotion, exportProgressStyle, setExportProgressStyle, ffmpegHwaccel, setFfmpegHwaccel, exportGpuAcceleration, setExportGpuAcceleration, sizeLimitVideoFormat, setSizeLimitVideoFormat, trashSourceAfterExport, setTrashSourceAfterExport, enableAdvancedMode, setEnableAdvancedMode, trashProjectWithSource, setTrashProjectWithSource, copyAfterExport, setCopyAfterExport, playOnOpen, setPlayOnOpen, resetAllSettings, darkMode, setDarkMode, autoExportExtraStreams, setAutoExportExtraStreams, showAdvancedSettings, setShowAdvancedSettings } = useUserSettings();

  const onLangChange = useCallback<ChangeEventHandler<HTMLSelectElement>>((e) => {
    const { value } = e.target;
    const l = value !== '' ? value : null;
    setLanguage(l as SupportedLanguage | null);
  }, [setLanguage]);

  // A dropdown off its default gets a ↺ just before it, as every setting does (SettingRow's `revert`).
  const backTo = (changed: boolean, defaultText: string, revert: () => void) => (changed ? <RevertButton title={t('Back to {{value}}', { value: defaultText })} onClick={revert} /> : undefined);
  // A switch off its default too: the ↺ turns it back.
  const switchBack = (checked: boolean, defaultChecked: boolean, setChecked: (value: boolean) => void) => backTo(checked !== defaultChecked, defaultChecked ? t('On') : t('Off'), () => setChecked(defaultChecked));

  // Reset all settings: everything here back to its default, shortcuts included; where projects are kept goes back the
  // way its ↺ does (moving them).
  const resetEverySetting = useCallback(() => {
    resetAllSettings();
    if (projectFileLocation !== settingDefaults.projectFileLocation) onProjectFileLocationChange(settingDefaults.projectFileLocation).catch(() => undefined);
  }, [onProjectFileLocationChange, projectFileLocation, resetAllSettings]);

  const timecodeFormatOptions = useMemo<Record<TimecodeFormat, string>>(() => ({
    frameCount: t('Frame counts'),
    seconds: t('Total seconds'),
    timecodeWithDecimalFraction: t('Millisecond fractions'),
    timecodeWithFramesFraction: t('Frame fractions'),
  }), [t]);

  const changeCustomFfPath = useCallback(async () => {
    const newCustomFfPath = await askForFfPath(customFfPath);
    if (newCustomFfPath == null) return;
    setCustomFfPath(newCustomFfPath);
  }, [customFfPath, setCustomFfPath]);

  const clearCustomFfPath = useCallback(() => {
    setCustomFfPath(undefined);
  }, [setCustomFfPath]);

  // In the simple editor's words (preview copies, edits), as its Clean up files window has them.
  const afterExportLabels = useMemo<Record<AfterExportAction, string>>(() => ({
    nothing: t('Keep the recording open'),
    close: t('Close the recording'),
    ask: t('Ask each time'),
    ...(simpleMode ? {
      binTemp: t('Move preview copies to the Recycle Bin'),
      closeAndBinTemp: t('Close the recording and move its preview copies to the Recycle Bin'),
      binProject: t('Move the recording\'s edits to the Recycle Bin'),
      closeAndBinProject: t('Close the recording and move its edits to the Recycle Bin'),
      binTempAndProject: t('Move the recording\'s preview copies and edits to the Recycle Bin'),
      closeAndBinTempAndProject: t('Close the recording and move its preview copies and edits to the Recycle Bin'),
    } : {
      binTemp: t('Move temporary files to the Recycle Bin'),
      closeAndBinTemp: t('Close the recording and move temporary files to the Recycle Bin'),
      binProject: t('Move the project file to the Recycle Bin'),
      closeAndBinProject: t('Close the recording and move its project file to the Recycle Bin'),
      binTempAndProject: t('Move temporary and project files to the Recycle Bin'),
      closeAndBinTempAndProject: t('Close the recording and move temporary and project files to the Recycle Bin'),
    }),
  }), [simpleMode, t]);

  // Snapshots and the edits are groups in Editing rather than thin tabs of their own.
  const categories = useMemo(() => ([
    { id: 'general', label: t('General') },
    { id: 'interface', label: t('Appearance') },
    { id: 'editing', label: t('Editing') },
    { id: 'export', label: t('Export') },
    { id: 'shortcuts', label: t('Shortcuts') },
    ...(!isStoreBuild ? [{ id: 'updates' as const, label: t('Updates') }] : []),
    ...(showAdvancedSettings ? [{ id: 'advanced' as const, label: t('Advanced') }] : []),
  ] satisfies { id: Category, label: string }[]), [showAdvancedSettings, t]);

  const activeCategory = categories.some((c) => c.id === category) ? category : 'general';
  const activeLabel = categories.find((c) => c.id === activeCategory)?.label;
  invariant(activeLabel != null);

  const languageId = useId();

  const chooseClipsFolder = useCallback(async () => {
    const { canceled, filePaths } = await showOpenDialog({ properties: ['openDirectory'], title: t('Choose your clips folder'), ...(clipsFolder != null ? { defaultPath: clipsFolder } : {}) });
    const [folder] = filePaths;
    if (!canceled && folder != null) setClipsFolder(folder);
  }, [clipsFolder, setClipsFolder, t]);
  const exportProgressId = useId();
  const timecodeId = useId();
  const outputDateId = useId();
  const sourceDateId = useId();
  const chaptersId = useId();
  const captureFormatId = useId();
  const videoFormatId = useId();
  const themeId = useId();
  const extraTracksId = useId();
  const advancedToggleId = useId();
  const tabsId = useId();
  const getTabId = (id: Category) => `${tabsId}-tab-${id}`;
  const panelId = `${tabsId}-panel`;

  // The categories are tabs: one Tab stop, and the arrow keys (or Home and End) move between them.
  const onTabListKeyDown: KeyboardEventHandler<HTMLDivElement> = (e) => {
    const index = categories.findIndex((c) => c.id === activeCategory);
    const targets: Partial<Record<string, number>> = {
      ArrowDown: (index + 1) % categories.length,
      ArrowUp: (index - 1 + categories.length) % categories.length,
      Home: 0,
      End: categories.length - 1,
    };
    const next = targets[e.key];
    const nextCategory = next != null ? categories[next] : undefined;
    if (next == null || nextCategory == null) return;
    e.preventDefault();
    setCategory(nextCategory.id);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  function renderCategory(shown: Category) {
    switch (shown) {
      case 'general': {
        return (
          <>
            <SettingRow label={t('Language')} controlId={languageId} revert={backTo(language !== settingDefaults.language, langNames[settingDefaults.language], () => setLanguage(settingDefaults.language))}>
              <Select id={languageId} value={language ?? ''} onChange={onLangChange}>
                <option key="" value="">{t('System language')}</option>
                {Object.keys(langNames).map((lang) => <option key={lang} value={lang}>{langNames[lang as keyof typeof langNames]}</option>)}
              </Select>
            </SettingRow>

            <SettingRow
              label={t('Clips folder')}
              description={t('Where your recorder saves clips. Its newest clips show when ClipPress starts.')}
              value={clipsFolder ?? t('None')}
            >
              <div className={styles['controlGroup']}>
                {clipsFolder != null && <RevertButton title={t('Stop showing these clips')} onClick={() => setClipsFolder(undefined)} />}
                <Button onClick={chooseClipsFolder}>
                  <FiFolder aria-hidden />
                  {t('Change…')}
                </Button>
              </div>
            </SettingRow>

            <SettingRow label={t('System notifications')} description={t('Tell me when an export finishes.')} revert={switchBack(!hideOsNotifications, settingDefaults.hideOsNotifications == null, (v) => setHideOsNotifications(v ? undefined : 'all'))}>
              <Switch checked={!hideOsNotifications} onCheckedChange={(v) => setHideOsNotifications(v ? undefined : 'all')} aria-label={t('System notifications')} />
            </SettingRow>

            <SettingRow label={t('In-app messages')} description={t('Short messages about what just happened.')} revert={switchBack(!hideNotifications, settingDefaults.hideNotifications == null, (v) => setHideNotifications(v ? undefined : 'all'))}>
              <Switch checked={!hideNotifications} onCheckedChange={(v) => setHideNotifications(v ? undefined : 'all')} aria-label={t('In-app messages')} />
            </SettingRow>

            <SettingRow label={t('Confirm before closing')} description={t('Ask before closing ClipPress or a recording.')} revert={switchBack(askBeforeClose, settingDefaults.askBeforeClose, setAskBeforeClose)}>
              <Switch checked={askBeforeClose} onCheckedChange={setAskBeforeClose} aria-label={t('Confirm before closing')} />
            </SettingRow>

            <SettingRow label={t('Advanced mode')} description={t('Adds a switch to the top bar for the classic editor, with frame-by-frame tools and every export option. Still unfinished.')} revert={switchBack(enableAdvancedMode, settingDefaults.enableAdvancedMode, setEnableAdvancedMode)}>
              <Switch checked={enableAdvancedMode} onCheckedChange={setEnableAdvancedMode} aria-label={t('Advanced mode')} />
            </SettingRow>

            {showAdvancedSettings && (
              <SettingRow label={t('Ask when opening another file')} description={t('Choose what happens when a file is opened while another is open.')} revert={switchBack(enableAskForFileOpenAction, settingDefaults.enableAskForFileOpenAction, setEnableAskForFileOpenAction)}>
                <Switch checked={enableAskForFileOpenAction} onCheckedChange={setEnableAskForFileOpenAction} aria-label={t('Ask when opening another file')} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow label={t('Remember window size and position')} revert={switchBack(storeWindowBounds, settingDefaults.storeWindowBounds, setStoreWindowBounds)}>
                <Switch checked={storeWindowBounds} onCheckedChange={setStoreWindowBounds} aria-label={t('Remember window size and position')} />
              </SettingRow>
            )}

            {/* Tucked at the end of General, as apps keep a global reset (Chrome at the end of its settings); asks in
                place, like Reset all shortcuts at the end of Shortcuts. */}
            {/* The theme is how it was left, like the window (keptByResetAllSettings). */}
            <SettingRow label={t('Reset all settings')} description={t('Every setting back to how ClipPress starts, shortcuts and folders included. The theme stays.')} keywords={t('default restore')}>
              {/* Bordered, like the rows' other buttons (Change…); it grows into its question. */}
              <ConfirmButton variant="default" grow question={t('Reset every setting?')} confirmLabel={t('Reset')} onConfirm={resetEverySetting}>{t('Reset…')}</ConfirmButton>
            </SettingRow>
          </>
        );
      }

      case 'interface': {
        return (
          <>
            {/* The same setting as the toggle-dark-mode shortcut. */}
            <SettingRow label={t('Theme')} controlId={themeId} keywords={t('dark light mode')} revert={backTo(darkMode !== settingDefaults.darkMode, t('Dark'), () => setDarkMode(settingDefaults.darkMode))}>
              <Select id={themeId} value={darkMode ? 'dark' : 'light'} onChange={(e) => setDarkMode(e.target.value === 'dark')}>
                <option value="dark">{t('Dark')}</option>
                <option value="light">{t('Light')}</option>
              </Select>
            </SettingRow>

            <SettingRow label={t('Stronger colors')} description={t('More saturated colors for clips on the timeline.')} revert={switchBack(preferStrongColors, settingDefaults.preferStrongColors, setPreferStrongColors)}>
              <Switch checked={preferStrongColors} onCheckedChange={setPreferStrongColors} aria-label={t('Stronger colors')} />
            </SettingRow>

            {/* Off unless turned on here (Windows' own setting isn't followed); an older "System default" counts as off. */}
            <SettingRow label={t('Reduce motion')} description={t('Turn off animations.')} revert={switchBack(reducedMotion === 'always', (settingDefaults.reducedMotion as Config['reducedMotion']) === 'always', (v) => setReducedMotion(v ? 'always' : 'never'))}>
              <Switch checked={reducedMotion === 'always'} onCheckedChange={(v) => setReducedMotion(v ? 'always' : 'never')} aria-label={t('Reduce motion')} />
            </SettingRow>

            {/* The export card: the clip's own pictures lighting up (a waveform for sound only), or the plain bar. */}
            <SettingRow label={t('Export progress')} description={t('What the card shows while a clip exports.')} controlId={exportProgressId} revert={backTo(exportProgressStyle !== settingDefaults.exportProgressStyle, t('Clip pictures with sparks'), () => setExportProgressStyle(settingDefaults.exportProgressStyle))}>
              <Select id={exportProgressId} value={exportProgressStyle} onChange={(e) => setExportProgressStyle(e.target.value as Config['exportProgressStyle'])}>
                {Object.entries({ 'pictures-sparks': t('Clip pictures with sparks'), pictures: t('Clip pictures'), bar: t('Simple bar') } satisfies Record<Config['exportProgressStyle'], string>).map(([key, value]) => (
                  <option key={key} value={key}>{value}</option>
                ))}
              </Select>
            </SettingRow>

            {/* Simple mode writes times its own way, so this only matters with the advanced options. */}
            {showAdvancedSettings && (
              <SettingRow label={t('Time format')} description={enableAdvancedMode ? t('How times are shown in advanced mode and in exported file names.') : t('How times are shown in exported file names.')} controlId={timecodeId} revert={backTo(timecodeFormat !== settingDefaults.timecodeFormat, timecodeFormatOptions[settingDefaults.timecodeFormat], () => setTimecodeFormat(settingDefaults.timecodeFormat))}>
                <Select id={timecodeId} value={timecodeFormat} onChange={(e) => setTimecodeFormat(e.target.value as TimecodeFormat)}>
                  {Object.entries(timecodeFormatOptions).map(([key, value]) => (
                    <option key={key} value={key}>{value}</option>
                  ))}
                </Select>
              </SettingRow>
            )}

            {/* Only advanced mode's timeline has that waveform. */}
            {showAdvancedSettings && !simpleMode && (
              <NumberSettingRow label={t('Waveform height')} value={waveformHeight} setValue={setWaveformHeight} defaultValue={40} min={20} max={1000} step={10} fineStep={1} decimals={0} unit="px" />
            )}
          </>
        );
      }

      case 'editing': {
        return (
          <>
            <SettingRow label={t('Start playing when a clip opens')} revert={switchBack(playOnOpen, settingDefaults.playOnOpen, setPlayOnOpen)}>
              <Switch checked={playOnOpen} onCheckedChange={setPlayOnOpen} aria-label={t('Start playing when a clip opens')} />
            </SettingRow>

            <SettingRow
              label={t('Clips are')}
              revert={backTo(invertCutSegments !== settingDefaults.invertCutSegments, t('Kept'), () => setInvertCutSegments(settingDefaults.invertCutSegments))}
              value={invertCutSegments ? t('The export keeps everything except the clips.') : t('The export contains only the clips.')}
              details={t('"Kept" is the usual way to make clips. "Removed" cuts the marked parts out of the recording instead, for example to drop a pause or a loading screen.')}
            >
              <Select value={invertCutSegments ? 'remove' : 'keep'} onChange={(e) => setInvertCutSegments(e.target.value === 'remove')} aria-label={t('Clips are')}>
                <option value="keep">{t('Kept')}</option>
                <option value="remove">{t('Removed')}</option>
              </Select>
            </SettingRow>

            {showAdvancedSettings && (
              <SettingRow label={t('Convert unsupported files')} description={t('Make a playable preview when a file cannot be played directly.')} revert={switchBack(enableAutoHtml5ify, settingDefaults.enableAutoHtml5ify, setEnableAutoHtml5ify)}>
                <Switch checked={enableAutoHtml5ify} onCheckedChange={setEnableAutoHtml5ify} aria-label={t('Convert unsupported files')} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow label={t('Use the file\'s timecode')} description={t('Start the timeline at the timecode stored in the file.')} revert={switchBack(autoLoadTimecode, settingDefaults.autoLoadTimecode, setAutoLoadTimecode)}>
                <Switch checked={autoLoadTimecode} onCheckedChange={setAutoLoadTimecode} aria-label={t('Use the file\'s timecode')} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow label={t('Chapters as clips')} description={t('Turn a file\'s chapters into clips when opening it.')} controlId={chaptersId} revert={backTo(enableImportChapters !== settingDefaults.enableImportChapters, getEnableImportChaptersOptions()[settingDefaults.enableImportChapters], () => setEnableImportChapters(settingDefaults.enableImportChapters))}>
                <Select id={chaptersId} value={enableImportChapters} onChange={(e) => setEnableImportChapters(e.target.value as EnableImportChapters)}>
                  {Object.entries(getEnableImportChaptersOptions() satisfies Record<EnableImportChapters, string>).map(([key, name]) => (
                    <option key={key} value={key}>{name}</option>
                  ))}
                </Select>
              </SettingRow>
            )}

            {/* Once a tab of its own, "Projects": its old name still finds it. */}
            <SettingsGroup title={t('Your edits')} keywords={t('projects')}>
              <SettingRow
                label={t('Save edits automatically')}
                description={t('Opening the same recording again brings back your clips, text and settings.')}
                details={t('Edits of recordings that have been gone for 30 days, and backups older than that, move to the Recycle Bin.')}
                revert={switchBack(autoSaveProjectFile, settingDefaults.autoSaveProjectFile, setAutoSaveProjectFile)}
              >
                <Switch checked={autoSaveProjectFile} onCheckedChange={setAutoSaveProjectFile} aria-label={t('Save edits automatically')} />
              </SettingRow>

              <SettingRow
                label={t('Where edits are kept')}
                revert={backTo(autoSaveProjectFile && projectFileLocation !== settingDefaults.projectFileLocation, t('In ClipPress'), () => { onProjectFileLocationChange(settingDefaults.projectFileLocation).catch(() => undefined); })}
                description={t('Where ClipPress saves the clips, text and settings for each recording.')}
                details={(
                  <>
                    {t('In ClipPress: your recording folders stay clean.')}
                    <br />
                    {simpleMode ? t('Next to the recording: a small file of its edits beside each edited recording.') : t('Next to the recording: a small project file beside each edited recording.')}
                    <br />
                    {t('Both: a copy in each place, in case one is lost.')}
                    <br />
                    {simpleMode ? t('In the export folder: a file of the edits beside your exports, or next to the recording while none is chosen.') : t('In the export folder: a project file beside your exports, or next to the recording while none is chosen.')}
                  </>
                )}
                // The words the simple editor's explanations no longer use still find it, as they do in advanced mode.
                keywords={t('project file')}
                controlId={projectLocationId}
              >
                <div className={styles['inlineControls']}>
                  {/* The saved choice, even when it waits for an export folder (its label says so): showing "Next to the
                      recording" instead would make that option impossible to pick, and leave a later export folder
                      quietly taking the project files. */}
                  <Select
                    id={projectLocationId}
                    value={projectFileLocation}
                    disabled={!autoSaveProjectFile}
                    onChange={(e) => onProjectFileLocationChange(e.target.value as ProjectFileLocation)}
                  >
                    <option value="app">{t('In ClipPress')}</option>
                    <option value="recording">{t('Next to the recording')}</option>
                    <option value="both">{t('Both')}</option>
                    <option value="exportFolder" disabled={customOutDir == null}>{customOutDir == null ? t('In the export folder (choose one under Export)') : t('In the export folder')}</option>
                  </Select>
                  {(projectFileLocation === 'app' || projectFileLocation === 'both') && (
                    <Button onClick={showProjectsFolder}>
                      <FiFolder aria-hidden />
                      {t('Show folder')}
                    </Button>
                  )}
                </div>
              </SettingRow>

              <SettingRow
                label={t('Recycle edits with the original')}
                description={t('When the original goes to the Recycle Bin after an export, its edits go too.')}
                details={(
                  <>
                    {t('Every copy: in ClipPress, next to the recording, and older backups. You can restore them from the Recycle Bin.')}
                    <br />
                    {/* Named as the Clean up files window names that box in each mode. */}
                    {simpleMode ? t('A clean-up after exporting follows its own "Move the recording\'s edits" choice instead.') : t('A clean-up after exporting follows its own "Move the project file" choice instead.')}
                  </>
                )}
                keywords={t('project file')}
                revert={switchBack(trashProjectWithSource, settingDefaults.trashProjectWithSource, setTrashProjectWithSource)}
              >
                <Switch checked={trashProjectWithSource} onCheckedChange={setTrashProjectWithSource} aria-label={t('Recycle edits with the original')} />
              </SettingRow>
            </SettingsGroup>

            <SettingsGroup title={t('Snapshots')} keywords={t('screenshots')}>
              {/* Found by the formats it offers, too. */}
              <SettingRow label={t('Image format')} description={t('For frames captured from the video.')} keywords="JPEG PNG WebP" controlId={captureFormatId} revert={backTo(captureFormat !== settingDefaults.captureFormat, 'JPEG', () => setCaptureFormat(settingDefaults.captureFormat))}>
                <Select id={captureFormatId} value={captureFormat} onChange={(e) => setCaptureFormat(e.target.value as CaptureFormat)}>
                  <option value="jpeg">JPEG</option>
                  <option value="png">PNG</option>
                  <option value="webp">WebP</option>
                </Select>
              </SettingRow>

              {/* PNG is lossless, so quality only matters there for the copies to the clipboard (always JPEG):
                  that stays reachable with the advanced options. */}
              {(captureFormat !== 'png' || showAdvancedSettings) && (
                <SettingRow
                  label={t('Image quality')}
                  value={`${Math.round(captureFrameQuality * 100)}%`}
                  details={t('Also used for snapshots copied to the clipboard.')}
                  revert={backTo(Math.round(captureFrameQuality * 100) !== Math.round(settingDefaults.captureFrameQuality * 100), `${Math.round(settingDefaults.captureFrameQuality * 100)}%`, () => setCaptureFrameQuality(settingDefaults.captureFrameQuality))}
                >
                  <Slider
                    className={styles['qualitySlider']}
                    aria-label={t('Image quality')}
                    aria-valuetext={`${Math.round(captureFrameQuality * 100)}%`}
                    min={1}
                    max={100}
                    step={1}
                    value={Math.round(captureFrameQuality * 100)}
                    onChange={(e) => setCaptureFrameQuality(Math.max(Math.min(1, parseInt(e.target.value, 10) / 100), 0.01))}
                  />
                </SettingRow>
              )}

              {showAdvancedSettings && (
                <SettingRow
                  label={t('Capture method')}
                  revert={backTo(captureFrameMethod !== settingDefaults.captureFrameMethod, t('HTML video tag'), () => setCaptureFrameMethod(settingDefaults.captureFrameMethod))}
                  details={t('FFmpeg capture method might sometimes capture more correct colors, but the captured snapshot might be off by one or more frames, relative to the preview.')}
                >
                  <Select value={captureFrameMethod} onChange={(e) => setCaptureFrameMethod(e.target.value as typeof captureFrameMethod)} aria-label={t('Capture method')}>
                    <option value="videotag">{t('HTML video tag')}</option>
                    <option value="ffmpeg">{t('FFmpeg')}</option>
                  </Select>
                </SettingRow>
              )}

              {showAdvancedSettings && (
                <SettingRow
                  label={t('Names of extracted frames')}
                  revert={backTo(captureFrameFileNameFormat !== settingDefaults.captureFrameFileNameFormat, t('Frame timestamp'), () => setCaptureFrameFileNameFormat(settingDefaults.captureFrameFileNameFormat))}
                  details={t('Note that this only applies when extracting multiple frames. When "Frame number" is selected, frame numbers are relative to the start of the clip (starting from 1).')}
                >
                  <Select value={captureFrameFileNameFormat} onChange={(e) => setCaptureFrameFileNameFormat(e.target.value as typeof captureFrameFileNameFormat)} aria-label={t('Names of extracted frames')}>
                    <option value="timestamp">{t('Frame timestamp')}</option>
                    <option value="index">{t('Frame number')}</option>
                  </Select>
                </SettingRow>
              )}
            </SettingsGroup>
          </>
        );
      }

      case 'export': {
        return (
          <>
            <SettingRow
              label={t('Review before exporting')}
              description={t('Show the export options each time you export.')}
              details={t('The export options let you choose the quality or file size, how clips are saved and what they are called. Without them, Export uses your last choices straight away.')}
              revert={switchBack(exportConfirmEnabled, settingDefaults.exportConfirmEnabled, toggleExportConfirmEnabled)}
            >
              <Switch checked={exportConfirmEnabled} onCheckedChange={toggleExportConfirmEnabled} aria-label={t('Review before exporting')} />
            </SettingRow>

            <SettingRow
              label={t('Use the GPU')}
              description={t('Reads and encodes video on the graphics card (NVIDIA, AMD or Intel), which makes most exports several times faster.')}
              keywords="hardware acceleration"
              revert={switchBack(exportGpuAcceleration, settingDefaults.exportGpuAcceleration, setExportGpuAcceleration)}
            >
              <Switch checked={exportGpuAcceleration} onCheckedChange={setExportGpuAcceleration} aria-label={t('Use the GPU')} />
            </SettingRow>

            {/* What the size presets make (Custom settings pick their own encoder). The codec names are the same in every language. */}
            <SettingRow
              label={t('Video format')}
              // One line each: what it looks like, and how widely phones, graphics cards and apps take it.
              description={(
                <>
                  {t('HEVC: sharp, supported almost everywhere.')}
                  <br />
                  {t('AV1: as sharp or sharper, but less widely supported.')}
                  <br />
                  {t('H.264: less sharp, supported everywhere.')}
                </>
              )}
              controlId={videoFormatId}
              revert={backTo(sizeLimitVideoFormat !== settingDefaults.sizeLimitVideoFormat, 'HEVC', () => setSizeLimitVideoFormat(settingDefaults.sizeLimitVideoFormat))}
              keywords="codec H.265 iPhone Android Discord"
            >
              <Select id={videoFormatId} value={sizeLimitVideoFormat} onChange={(e) => setSizeLimitVideoFormat(e.target.value as SizeLimitVideoFormat)}>
                <option value="hevc">HEVC</option>
                <option value="h264">H.264</option>
                <option value="av1">AV1</option>
              </Select>
            </SettingRow>

            <SettingRow
              label={t('Save exports to')}
              value={customOutDir ?? t('The same folder as the recording.')}
            >
              <OutDirButtons>
                <FiFolder aria-hidden />
                {t('Change…')}
              </OutDirButtons>
            </SettingRow>

            {/* Files go on the clipboard through Windows (see src/main/fileClipboard.ts). */}
            {isWindows && (
              <SettingRow label={t('Copy the video after exporting')} description={t('Puts the exported video on the clipboard.')} revert={switchBack(copyAfterExport, settingDefaults.copyAfterExport, setCopyAfterExport)}>
                <Switch checked={copyAfterExport} onCheckedChange={setCopyAfterExport} aria-label={t('Copy the video after exporting')} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow
                label={t('Keyframe cut')}
                value={keyframeCut ? t('Cut at the keyframe before the start (lossless exports).') : t('Cut at the exact time (lossless exports).')}
                details={keyframeCut ? (
                  <>
                    {t('Cut at the preceding keyframe (not accurate time.) Equiv to')}: <code className="highlighted">ffmpeg -ss N -i input.mp4</code>
                  </>
                ) : (
                  <>
                    {t('Accurate time but could leave an empty portion at the beginning of the video. Equiv to')}: <code className="highlighted">ffmpeg -i input -ss N</code>
                  </>
                )}
                revert={switchBack(keyframeCut, settingDefaults.keyframeCut, () => toggleKeyframeCut())}
              >
                <Switch checked={keyframeCut} onCheckedChange={() => toggleKeyframeCut()} aria-label={t('Keyframe cut')} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow
                label={t('Tracks that cannot be cut')}
                description={t('Data tracks such as GoPro GPS or telemetry.')}
                details={t("They can't be cut, so an export can't copy them. Extract saves them to their own files; Discard leaves them out.")}
                controlId={extraTracksId}
                revert={backTo(autoExportExtraStreams !== settingDefaults.autoExportExtraStreams, t('Extract'), () => setAutoExportExtraStreams(settingDefaults.autoExportExtraStreams))}
              >
                <AutoExportToggler id={extraTracksId} />
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow label={t('Date of exported files')} controlId={outputDateId} revert={backTo(treatOutputFileModifiedTimeAsStart !== settingDefaults.treatOutputFileModifiedTimeAsStart, t('Recording time + clip start'), () => setTreatOutputFileModifiedTimeAsStart(settingDefaults.treatOutputFileModifiedTimeAsStart))}>
                <Select id={outputDateId} value={typeof treatOutputFileModifiedTimeAsStart === 'boolean' ? String(treatOutputFileModifiedTimeAsStart) : 'disabled'} onChange={(e) => setTreatOutputFileModifiedTimeAsStart(e.target.value === 'disabled' ? null : (e.target.value === 'true'))}>
                  <option value="disabled">{t('Current time')}</option>
                  <option value="true">{t('Recording time + clip start')}</option>
                  <option value="false">{t('Recording time − clip end')}</option>
                </Select>
              </SettingRow>
            )}

            {showAdvancedSettings && (
              <SettingRow label={t('Treat the recording\'s date as')} details={t('The recording file\'s modified date and time.')} controlId={sourceDateId} revert={backTo(treatOutputFileModifiedTimeAsStart != null && treatInputFileModifiedTimeAsStart !== settingDefaults.treatInputFileModifiedTimeAsStart, t('Start of video'), () => setTreatInputFileModifiedTimeAsStart(settingDefaults.treatInputFileModifiedTimeAsStart))}>
                <Select id={sourceDateId} disabled={treatOutputFileModifiedTimeAsStart == null} value={String(treatInputFileModifiedTimeAsStart)} onChange={(e) => setTreatInputFileModifiedTimeAsStart((e.target.value === 'true'))}>
                  <option value="true">{t('Start of video')}</option>
                  <option value="false">{t('End of video')}</option>
                </Select>
              </SettingRow>
            )}

            {/* What happens to the recording once its clips are out: the switch for the original, and the clean-up
                (shouldRecycleOriginalAfterExport: when the clean-up asks after an export, its own box decides). */}
            <SettingsGroup title={t('After exporting')}>
              <SettingRow
                label={t('Move the original to the Recycle Bin')}
                description={t('After each export, only once every exported file is saved and checked. Your clip keeps its own name.')}
                details={t('Never deleted permanently: if the Recycle Bin can\'t take the recording (too large, a drive without one, or in use), ClipPress keeps it and tells you.')}
                revert={switchBack(trashSourceAfterExport, settingDefaults.trashSourceAfterExport, setTrashSourceAfterExport)}
              >
                <Switch checked={trashSourceAfterExport} onCheckedChange={setTrashSourceAfterExport} aria-label={t('Move the original to the Recycle Bin')} />
              </SettingRow>

              <SettingRow
                label={t('Clean up files')}
                description={t('Whether the recording closes after each export, and what a clean-up moves to the Recycle Bin.')}
                // Its old explanation's words.
                keywords={t('temporary project')}
                value={afterExportLabels[getAfterExportAction(cleanupChoices, simpleMode)]}
              >
                <Button onClick={askForCleanupChoices}>{t('Choose…')}</Button>
              </SettingRow>
            </SettingsGroup>

            <SettingsGroup
              title={t('Quick exports')}
              help={(
                <HelpTip>
                  <p>{t('Export straight away, without the export options.')}</p>
                  <p>{t('The first uses your last export settings, like Ctrl+click on Export. The others export once with the quality set here, and leave your export options as they are. Files, names and the save folder are always your last ones.')}</p>
                </HelpTip>
              )}
            >
              <SearchMatch texts={[t('Quick exports'), t('Original quality'), 'Discord Email Ctrl']}>
                <div data-setting-row="">
                  <QuickExportSettings
                    endAction={searching ? undefined : (
                      <Button variant="ghost" size="sm" onClick={() => setCategory('shortcuts')}>
                        {t('More shortcuts')}
                        <FiChevronRight aria-hidden />
                      </Button>
                    )}
                  />
                </div>
              </SearchMatch>
            </SettingsGroup>
          </>
        );
      }

      case 'shortcuts': {
        return (
          <ShortcutSettings
            onAllShortcutsRequested={onKeyboardShortcutsDialogRequested}
            showAdvancedSettings={showAdvancedSettings}
          />
        );
      }

      case 'updates': {
        return <UpdateSettings />;
      }

      case 'advanced': {
        return (
          <>
            {!isMasBuild && (
              <SettingRow
                label={t('Custom FFmpeg')}
                value={customFfPath ?? t('Using the FFmpeg that comes with ClipPress.')}
                details={t('This allows you to specify custom FFmpeg and FFprobe binaries to use. Make sure the "ffmpeg" and "ffprobe" executables exist in the same directory, and then select the directory.')}
                revert={customFfPath ? <RevertButton title={t('Use the built-in FFmpeg')} onClick={clearCustomFfPath} /> : undefined}
              >
                <Button onClick={changeCustomFfPath}>{t('Choose…')}</Button>
              </SettingRow>
            )}

            <SettingRow
              label={t('HEVC hardware decoding')}
              description={t('Turn off if H.265 recordings show problems.')}
              revert={switchBack(enableNativeHevc, settingDefaults.enableNativeHevc, setEnableNativeHevc)}
            >
              <Switch checked={enableNativeHevc} onCheckedChange={setEnableNativeHevc} aria-label={t('HEVC hardware decoding')} />
            </SettingRow>

            <SettingRow
              label={t('FFmpeg hardware acceleration')}
              description={t('Lets FFmpeg use the graphics card to read recordings, for detection and the assisted player.')}
              revert={switchBack(ffmpegHwaccel === 'auto', (settingDefaults.ffmpegHwaccel as Config['ffmpegHwaccel']) === 'auto', (v) => setFfmpegHwaccel(v ? 'auto' : 'none'))}
            >
              <Switch checked={ffmpegHwaccel === 'auto'} onCheckedChange={(v) => setFfmpegHwaccel(v ? 'auto' : 'none')} aria-label={t('FFmpeg hardware acceleration')} />
            </SettingRow>

            <SettingRow
              label={t('Allow several windows')}
              description={t('Run more than one ClipPress at a time (experimental).')}
              revert={switchBack(allowMultipleInstances, settingDefaults.allowMultipleInstances, setAllowMultipleInstances)}
            >
              <Switch checked={allowMultipleInstances} onCheckedChange={setAllowMultipleInstances} aria-label={t('Allow several windows')} />
            </SettingRow>
          </>
        );
      }

      default: {
        return null;
      }
    }
  }

  return (
    <div className={styles['layout']}>
      <nav className={styles['nav']} aria-label={t('Settings categories')}>
        <div className={styles['navTop']}>
          <SettingsSearchBox search={search} />
          <div className={styles['navList']} role="tablist" aria-orientation="vertical" onKeyDown={onTabListKeyDown}>
            {categories.map((c) => (
              <button
                key={c.id}
                id={getTabId(c.id)}
                type="button"
                role="tab"
                aria-selected={!searching && c.id === activeCategory}
                aria-controls={c.id === activeCategory ? panelId : undefined}
                tabIndex={c.id === activeCategory ? 0 : -1}
                className={[styles['navItem'], ...(!searching && c.id === activeCategory ? [styles['navItemActive']] : [])].join(' ')}
                onClick={() => {
                  search.set('');
                  setCategory(c.id);
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        </div>

        <div className={styles['advancedToggle']}>
          <Switch id={advancedToggleId} checked={showAdvancedSettings} onCheckedChange={setShowAdvancedSettings} />
          <label htmlFor={advancedToggleId}>{t('Show advanced options')}</label>
        </div>
      </nav>

      {searching ? (
        <SettingsSearchContext.Provider value={search}>
          {/* Every tab's matching settings under its name; tabs with none hide (CSS), and so does the "none found". */}
          <div className={`consistent-scrollbar ${styles['content']} ${styles['searchResults']}`} role="region" aria-label={t('Search results')}>
            {categories.map((c) => (
              <section key={c.id} className={styles['searchSection']}>
                <h2 className={styles['contentTitle']}>{c.label}</h2>
                {renderCategory(c.id)}
              </section>
            ))}
            <NoResults search={search} />
          </div>
        </SettingsSearchContext.Provider>
      ) : (
        // Keyed by tab, so each one opens scrolled to the top.
        <div key={activeCategory} id={panelId} className={`consistent-scrollbar ${styles['content']}`} role="tabpanel" aria-labelledby={getTabId(activeCategory)}>
          <h2 className={styles['contentTitle']}>{activeLabel}</h2>
          {renderCategory(activeCategory)}
        </div>
      )}
    </div>
  );
}

export default memo(Settings);
