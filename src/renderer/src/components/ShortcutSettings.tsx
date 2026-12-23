import type { ReactNode } from 'react';
import { useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { FiSearch } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import type { KeyBinding, KeyboardAction, MouseBinding, MouseGesture } from '../../../common/types';
import defaultKeyBindings, { defaultMouseBindings } from '../../../common/defaultKeyBindings';
import { mouseGestureInputs } from '../../../common/mouseBindings';
import { normalizeQuickExportPresets, quickExportPresetActions } from '../../../common/quickExport';
import useUserSettings from '../hooks/useUserSettings';
import { useAppContext } from '../contexts';
import { getKeyDisplayName } from '../util/keyNames';
import { getQuickExportPresetLabel } from '../quickExport';
import { getActiveMouseBindings, getEventBindingKeys, getReservedDrags, getShownBindings, isMouseGestureChanged, normalizeBindingKeys, revertMouseGesture, sameBindingKeys } from '../shortcutKeys';
import { isMac } from '../util';
import Button from './Button';
import NumberSettingRow from './NumberSettingRow';
import RevertButton from './RevertButton';
import ConfirmButton from './ConfirmButton';
import SettingRow from './SettingRow';
import SearchHighlight from './SearchHighlight';
import ShortcutField, { FixedShortcut, GestureField } from './ShortcutField';
import Switch from './Switch';
import TextInput from './TextInput';
import SearchMatch from './SearchMatch';
import { SettingsSearchContext, combineSearches } from './settingsSearch';
import { createValueStore, useStoredValue } from '../valueStore';
import type { ValueStore } from '../valueStore';
import styles from './Settings.module.css';

interface ShortcutItem { action: KeyboardAction, label: string }

/** The Shortcuts tab's undo and redo steps: every shortcut, the keyboard's and the mouse's. */
interface ShortcutsSnapshot { keyBindings: KeyBinding[], mouseBindings: MouseBinding[] }

/**
 * The Shortcuts tab's groups of actions and their names, which Settings > Export's quick exports use too (to say which
 * action already has a shortcut).
 */
export function useShortcutGroups() {
  const { t } = useTranslation();
  const { quickExportPresets, simpleMode } = useUserSettings();

  const quickExportLabels = useMemo(() => normalizeQuickExportPresets(quickExportPresets).map((preset) => getQuickExportPresetLabel(preset, (key, options) => t(key, options))), [quickExportPresets, t]);

  const groups = useMemo<{ id: string, title: string, items: ShortcutItem[], extra?: ReactNode }[]>(() => [
    {
      id: 'playback',
      title: t('Playback'),
      items: [
        { action: 'togglePlayResetSpeed', label: t('Play / pause') },
        { action: 'seekBackwards', label: t('Back a little') },
        { action: 'seekForwards', label: t('Forward a little') },
        // The simple editor steps a frame with Ctrl+← / → (these actions, see App); , and . still work.
        ...(simpleMode ? [
          { action: 'seekBackwardsPercent', label: t('Previous frame') },
          { action: 'seekForwardsPercent', label: t('Next frame') },
        ] as const : [
          { action: 'seekPreviousFrame', label: t('Previous frame') },
          { action: 'seekNextFrame', label: t('Next frame') },
        ] as const),
        { action: 'reducePlaybackRate', label: t('Play slower') },
        { action: 'increasePlaybackRate', label: t('Play faster') },
        { action: 'toggleMuted', label: t('Mute the preview') },
        { action: 'goToTimecode', label: t('Go to a time') },
        { action: 'toggleFullscreenVideo', label: t('Full screen video') },
      ],
    },
    {
      id: 'clips',
      title: t('Clips'),
      items: [
        { action: 'setCutStart', label: t('Start a clip here') },
        { action: 'setCutEnd', label: t('End the clip here') },
        { action: 'addSegment', label: t('New clip') },
        { action: 'splitCurrentSegment', label: t('Split the clip') },
        { action: 'removeSelectedClips', label: t('Remove the selected clips') },
        { action: 'duplicateCurrentSegment', label: t('Duplicate the clip') },
        { action: 'labelCurrentSegment', label: t('Rename the clip') },
        { action: 'jumpPrevSegment', label: t('Select and go to the clip before') },
        { action: 'jumpNextSegment', label: t('Select and go to the clip after') },
        { action: 'jumpCutStart', label: t('Go to the clip\'s start') },
        { action: 'jumpCutEnd', label: t('Go to the clip\'s end') },
        // Alt+← / →: clip edges in the simple editor, keyframes in advanced mode (see App).
        ...(simpleMode ? [
          { action: 'seekBackwardsKeyframe', label: t('Go to the clip edge before') },
          { action: 'seekForwardsKeyframe', label: t('Go to the clip edge after') },
        ] as const : []),
        { action: 'startOver', label: t('Start over') },
      ],
    },
    {
      id: 'editing',
      title: t('Editing'),
      items: [
        { action: 'undo', label: t('Undo') },
        { action: 'redo', label: t('Redo') },
        { action: 'addTextOverlay', label: t('Add text') },
        { action: 'changeCurrentSegmentSpeed', label: t('Change the clip\'s speed') },
        { action: 'toggleSegmentSpeedControls', label: t('Speed controls') },
        { action: 'editCurrentSegmentCrop', label: t('Zoom / crop the clip') },
        { action: 'captureSnapshot', label: t('Save a still frame') },
      ],
    },
    {
      id: 'timeline',
      title: t('Timeline'),
      items: [
        { action: 'timelineZoomIn', label: t('Zoom in') },
        { action: 'timelineZoomOut', label: t('Zoom out') },
      ],
    },
    {
      id: 'export',
      title: t('Export'),
      items: [
        { action: 'export', label: t('Export') },
        { action: 'quickExport', label: t('Export with the last settings') },
        ...quickExportLabels.map((preset, index) => ({ action: quickExportPresetActions[index]!, label: t('Quick export {{number}}: {{preset}}', { number: index + 1, preset }) })),
        { action: 'batchOpenNextFile', label: t('Open the next clip in the folder') },
      ],
    },
    {
      id: 'app',
      title: t('ClipPress'),
      items: [
        { action: 'toggleKeyboardShortcuts', label: t('Keyboard shortcuts') },
        { action: 'toggleSegmentsList', label: simpleMode ? t('Show or hide the clips panel') : t('Show sidebar') },
        { action: 'cleanupFilesDialog', label: t('Close and clean up files') },
      ],
    },
  ], [quickExportLabels, simpleMode, t]);

  // , and . aren't listed in the simple editor, but can still be named when their keys are taken.
  const names = useMemo(() => new Map<KeyboardAction, string>([
    ['seekPreviousFrame', t('Previous frame')],
    ['seekNextFrame', t('Next frame')],
    ...groups.flatMap((group) => group.items.map((item) => [item.action, item.label] as const)),
  ]), [groups, t]);
  const getActionName = useCallback((action: KeyboardAction) => names.get(action) ?? action, [names]);

  return { groups, getActionName };
}

/** The tab's own search box: a letter typed draws it and the rows it changes (as Settings' one). */
function ShortcutSearchBox({ id, search }: { id: string, search: ValueStore<string> }) {
  const { t } = useTranslation();
  const query = useStoredValue(search);

  // As in the settings search: Escape clears a search first, and only one with nothing to clear closes Settings (the
  // dialog closes from a listener on the document, so this one listens on the window, before it).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (search.get() === '' || e.key !== 'Escape' || !(e.target instanceof HTMLElement) || e.target.id !== id) return;
      e.preventDefault();
      search.set('');
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [id, search]);

  return (
    <div className={styles['shortcutSearch']}>
      <FiSearch aria-hidden />
      <TextInput id={id} value={query} onChange={(e) => search.set(e.target.value)} placeholder={t('Search shortcuts')} aria-label={t('Search shortcuts')} />
    </div>
  );
}

/**
 * Settings > Shortcuts: the shortcuts of everything one makes sense for, grouped, each changed by clicking its keys
 * and pressing new ones. The mouse's sit beside their keyboard twins, recorded the same way with the wheel or a click.
 * Every action (the advanced ones too) is in the full list of the shortcuts dialog.
 */
export default function ShortcutSettings({ onAllShortcutsRequested, showAdvancedSettings }: {
  onAllShortcutsRequested: () => void,
  showAdvancedSettings: boolean,
}) {
  const { t } = useTranslation();
  const { keyboardLayoutMap } = useAppContext();
  const outerSearch = useContext(SettingsSearchContext);
  const [ownSearch] = useState(() => createValueStore(''));
  const search = useMemo(() => combineSearches(outerSearch, ownSearch), [outerSearch, ownSearch]);
  const searchId = useId();
  const {
    keyBindings, setKeyBindings, mouseBindings, setMouseBindings, resetShortcuts,
    invertTimelineScroll, setInvertTimelineScroll, wheelSensitivity, setWheelSensitivity,
    keyboardNormalSeekSpeed, setKeyboardNormalSeekSpeed, setKeyboardSeekSpeed2, setKeyboardSeekSpeed3, setKeyboardSeekAccFactor,
    keyboardSeekSpeed2, keyboardSeekSpeed3, keyboardSeekAccFactor, simpleMode,
  } = useUserSettings();

  // Shortcut changes made here, the keyboard's and the mouse's, can be undone and redone with the keys Undo and Redo
  // are set to.
  const historyRef = useRef<{ past: ShortcutsSnapshot[], future: ShortcutsSnapshot[] }>({ past: [], future: [] });
  const remember = useCallback(() => {
    historyRef.current = { past: [...historyRef.current.past.slice(-49), { keyBindings, mouseBindings }], future: [] };
  }, [keyBindings, mouseBindings]);
  const changeKeyBindings = useCallback((update: (bindings: KeyBinding[]) => KeyBinding[]) => {
    const next = update(keyBindings);
    if (next === keyBindings) return;
    remember();
    setKeyBindings(next);
  }, [keyBindings, remember, setKeyBindings]);
  const changeMouseBindings = useCallback((update: (bindings: MouseBinding[]) => MouseBinding[]) => {
    const next = update(mouseBindings);
    if (next === mouseBindings) return;
    remember();
    setMouseBindings(next);
  }, [mouseBindings, remember, setMouseBindings]);
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Only keys pressed in the Settings dialog itself, not in one opened over it (Every action…, with its own recorder).
      const settingsDialog = document.getElementById(searchId)?.closest('[role="dialog"]');
      if (settingsDialog == null || !(e.target instanceof Node) || !settingsDialog.contains(e.target)) return;
      // Not while a shortcut is being recorded (those keys are the new shortcut), nor in a text field (its own undo).
      if (document.querySelector('[data-shortcut-recording]') != null) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"]') != null) return;
      const pressed = normalizeBindingKeys(getEventBindingKeys(e));
      const isAction = (name: KeyboardAction) => keyBindings.some((binding) => binding.action === name && normalizeBindingKeys(binding.keys) === pressed);
      const undo = isAction('undo');
      if (!undo && !isAction('redo')) return;
      const { past, future } = historyRef.current;
      const restore = undo ? past.at(-1) : future.at(-1);
      if (restore == null) return;
      e.preventDefault();
      e.stopPropagation();
      const now = { keyBindings, mouseBindings };
      historyRef.current = undo ? { past: past.slice(0, -1), future: [...future, now] } : { past: [...past, now], future: future.slice(0, -1) };
      setKeyBindings(restore.keyBindings);
      setMouseBindings(restore.mouseBindings);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [keyBindings, mouseBindings, searchId, setKeyBindings, setMouseBindings]);

  // Confirmed in place (ConfirmButton), and Ctrl+Z brings the shortcuts back, the mouse's too.
  const resetAll = () => {
    remember();
    resetShortcuts();
  };

  const { groups, getActionName } = useShortcutGroups();
  const keysText = (action: KeyboardAction) => keyBindings.filter((b) => b.action === action).map((b) => b.keys.replaceAll(/Left|Right|Key|Digit/g, '').replaceAll('Control', 'Ctrl')).join(' ');

  // The keys a row goes back to, in words ("Ctrl + Shift + Z", "Ctrl + Scroll"; none: "no shortcut").
  const keysInWords = (keys: string | undefined) => (keys == null ? t('no shortcut') : keys.split('+').map((code) => getKeyDisplayName(code, keyboardLayoutMap)).map((name) => (name.length === 1 ? name.toUpperCase() : name)).join(' + '));

  // A row back to its default: its own keys as they came; a key of those another action took meanwhile comes back.
  const revertAction = (action: KeyboardAction) => {
    const defaults = defaultKeyBindings.filter((binding) => binding.action === action);
    const taken = new Set(defaults.map((binding) => normalizeBindingKeys(binding.keys)));
    changeKeyBindings((bindings) => [...bindings.filter((binding) => binding.action !== action && !taken.has(normalizeBindingKeys(binding.keys))), ...defaults]);
  };

  // The mouse's shortcuts, named as their rows are (for "Already used by…" too).
  const gestureLabels = useMemo<Record<MouseGesture, string>>(() => ({
    seek: t('Move along the timeline with the mouse wheel'),
    zoom: t('Zoom with the mouse wheel'),
    frameSeek: t('Step frames with the mouse wheel'),
    keyframeSeek: t('Jump keyframes with the mouse wheel'),
    segment: t('Move or resize a clip with the mouse'),
  }), [t]);
  const getGestureName = useCallback((gesture: MouseGesture) => gestureLabels[gesture], [gestureLabels]);
  // The drags the editor does itself, which the clip drag can't take.
  const getReservedName = useCallback((keys: string) => {
    const normalized = normalizeBindingKeys(keys);
    if (!getReservedDrags(simpleMode).some((reserved) => normalizeBindingKeys(reserved) === normalized)) return undefined;
    if (normalized === 'Drag') return simpleMode ? t('Move a clip to another place') : t('Move the playhead');
    return t('Copy a clip to another place');
  }, [simpleMode, t]);

  const renderGesture = (gesture: MouseGesture) => {
    const label = gestureLabels[gesture];
    const input = mouseGestureInputs[gesture];
    // A drag the editor in use does itself does nothing as this gesture here, so isn't shown.
    const shown = getActiveMouseBindings(mouseBindings.filter((binding) => binding.gesture === gesture), simpleMode);
    const defaultKeys = defaultMouseBindings.find((binding) => binding.gesture === gesture)?.keys;
    return (
      <SearchMatch key={gesture} texts={[label, `${shown.map((binding) => keysInWords(binding.keys)).join(' ')} ${input === 'Wheel' ? 'mouse wheel scroll' : 'mouse drag click'}`]}>
        <div className={styles['row']} data-setting-row="">
          <div className={styles['rowText']}>
            <div className={styles['rowLabel']}>
              <SearchHighlight text={label} />
            </div>
          </div>
          {/* Mouse caps are wider than keys: two of them need more than half the row. */}
          <div className={[styles['rowControl'], styles['rowControlWide']].join(' ')}>
            {isMouseGestureChanged(mouseBindings, gesture, simpleMode) && <RevertButton title={t('Back to {{value}}', { value: keysInWords(defaultKeys) })} onClick={() => changeMouseBindings((bindings) => revertMouseGesture(bindings, gesture, simpleMode))} />}
            <GestureField
              gesture={gesture}
              label={label}
              shown={shown}
              mouseBindings={mouseBindings}
              setMouseBindings={changeMouseBindings}
              getGestureName={getGestureName}
              getReservedName={input === 'Drag' ? getReservedName : undefined}
            />
          </div>
        </div>
      </SearchMatch>
    );
  };

  return (
    <SettingsSearchContext.Provider value={search}>
      <ShortcutSearchBox id={searchId} search={ownSearch} />

      {groups.map((group) => (
        <section key={group.id} className={styles['group']}>
          <h3 className={styles['groupTitle']}>{group.title}</h3>
          {group.items.map(({ action, label }) => (
            <SearchMatch key={action} texts={[label, keysText(action)]}>
              <div className={styles['row']} data-setting-row="">
                <div className={styles['rowText']}>
                  <div className={styles['rowLabel']}>
                    <SearchHighlight text={label} />
                  </div>
                </div>
                <div className={styles['rowControl']}>
                  {!sameBindingKeys(getShownBindings(keyBindings.filter((binding) => binding.action === action)), getShownBindings(defaultKeyBindings.filter((binding) => binding.action === action))) && (
                    <RevertButton title={t('Back to {{value}}', { value: keysInWords(getShownBindings(defaultKeyBindings.filter((binding) => binding.action === action))[0]?.keys) })} onClick={() => revertAction(action)} />
                  )}
                  <ShortcutField
                    action={action}
                    label={label}
                    shown={getShownBindings(keyBindings.filter((binding) => binding.action === action))}
                    keyBindings={keyBindings}
                    setKeyBindings={changeKeyBindings}
                    getActionName={getActionName}
                  />
                </div>
              </div>
            </SearchMatch>
          ))}
          {/* The mouse's shortcuts, each beside its keyboard twin. */}
          {group.id === 'playback' && renderGesture('frameSeek')}
          {group.id === 'clips' && renderGesture('segment')}
          {group.id === 'timeline' && (
            <>
              {renderGesture('seek')}
              {renderGesture('zoom')}
              {/* Off by default (configStore.ts has it unset). */}
              <SettingRow label={t('Reverse wheel direction')} description={t('For moving along the timeline with the wheel.')} revert={invertTimelineScroll ? <RevertButton title={t('Back to {{value}}', { value: t('Off') })} onClick={() => setInvertTimelineScroll(false)} /> : undefined}>
                <Switch checked={invertTimelineScroll ?? false} onCheckedChange={setInvertTimelineScroll} aria-label={t('Reverse wheel direction')} />
              </SettingRow>
              {/* Defaults as in configStore.ts. */}
              <NumberSettingRow label={t('Wheel and trackpad sensitivity')} value={wheelSensitivity} setValue={setWheelSensitivity} defaultValue={0.2} min={0.01} max={4} step={0.05} fineStep={0.01} decimals={2} />
              <NumberSettingRow label={t('Arrow key seek step')} description={t('How far the arrow keys move.')} value={keyboardNormalSeekSpeed} setValue={setKeyboardNormalSeekSpeed} defaultValue={1} min={0.1} max={120} step={0.5} fineStep={0.1} decimals={1} unit="s" />
              {/* Shown once changed too, with its ↺: another row may have taken its Shift+Scroll. */}
              {(showAdvancedSettings || isMouseGestureChanged(mouseBindings, 'keyframeSeek', simpleMode)) && renderGesture('keyframeSeek')}
              {showAdvancedSettings && (
                <>
                  <NumberSettingRow label={t('Longer seek step')} value={keyboardSeekSpeed2} setValue={setKeyboardSeekSpeed2} defaultValue={10} min={0.1} max={600} step={1} fineStep={0.1} decimals={1} unit="s" />
                  <NumberSettingRow label={t('Longest seek step')} value={keyboardSeekSpeed3} setValue={setKeyboardSeekSpeed3} defaultValue={60} min={1} max={3600} step={5} fineStep={1} decimals={0} unit="s" />
                  <NumberSettingRow label={t('Seek acceleration')} description={t('How quickly holding a seek key speeds up.')} value={keyboardSeekAccFactor} setValue={setKeyboardSeekAccFactor} defaultValue={1.03} min={1} max={2} step={0.01} fineStep={0.01} decimals={2} unit="×" />
                </>
              )}
            </>
          )}
          {group.id === 'app' && (
            <>
              {/* The menu's own keys: fixed. */}
              {[{ label: t('Open a clip'), keys: isMac ? 'MetaLeft+KeyO' : 'ControlLeft+KeyO' }, { label: t('Close the clip'), keys: isMac ? 'MetaLeft+KeyW' : 'ControlLeft+KeyW' }, { label: t('Settings'), keys: isMac ? 'MetaLeft+Comma' : 'ControlLeft+Comma' }]
                .map((item) => (
                  <SearchMatch key={item.label} texts={[item.label]}>
                    <div className={styles['row']} data-setting-row="">
                      <div className={styles['rowText']}><div className={styles['rowLabel']}><SearchHighlight text={item.label} /></div></div>
                      <div className={styles['rowControl']}><FixedShortcut keys={item.keys} title={t('Set by the menu')} /></div>
                    </div>
                  </SearchMatch>
                ))}
            </>
          )}
        </section>
      ))}

      <div className={styles['shortcutActions']}>
        {/* LosslessCut's every action is advanced mode's: the simple editor's own are all above. */}
        {!simpleMode && <Button onClick={onAllShortcutsRequested}>{t('Every action…')}</Button>}
        <ConfirmButton question={t('Reset every shortcut?')} confirmLabel={t('Reset')} onConfirm={resetAll}>{t('Reset all shortcuts')}</ConfirmButton>
      </div>
    </SettingsSearchContext.Provider>
  );
}
