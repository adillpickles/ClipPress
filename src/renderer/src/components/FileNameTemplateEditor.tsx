import type { ChangeEventHandler, FocusEvent, KeyboardEvent, ReactNode } from 'react';
import { memo, useState, useEffect, useLayoutEffect, useCallback, useId, useRef, useMemo } from 'react';
import { useDebounce } from 'use-debounce';
import { FaExclamationTriangle } from 'react-icons/fa';
import useTranslation from '../hooks/useTranslation';

import type { GenerateOutFileNames, GeneratedOutFileNames } from '../util/outputNameTemplate';
import { segNumVariable, segSuffixVariable, extVariable, segTagsVariable, segNumIntVariable, selectedSegNumVariable, selectedSegNumIntVariable } from '../util/outputNameTemplate';
import useUserSettings from '../hooks/useUserSettings';
import Switch from './Switch';
import Select from './Select';
import TextInput from './TextInput';
import Button from './Button';
import AnimatedHeight from './AnimatedHeight';
import HelpTip from './HelpTip';
import * as Dialog from './Dialog';
import styles from './FileNameTemplateEditor.module.css';
import { dangerColor, warningColor } from '../colors';
import { exportedFileNameTemplateHelpUrl } from '../../../common/constants';

const electron = window.require('electron');
const { parse: parsePath } = window.require('path');


const formatVariable = (variable: string) => `\${${variable}}`;

const extVariableFormatted = formatVariable(extVariable);
const segTagsExample = `${segTagsVariable}.XX`;

function FileNameTemplateEditor(opts: {
  template: string,
  setTemplate: (text: string) => void,
  defaultTemplate: string,
  generateFileNames: GenerateOutFileNames,
  ignoreMissingExtensionWarning?: boolean,
  onReset?: (() => void) | undefined,
  resetLabel?: string | undefined,
  /** Advanced mode: the name's label, where "File name" doesn't say enough. */
  title?: string | undefined,
  /** The user just asked to edit the name: put the cursor in it once it's ready (advanced mode: open the template). */
  autoFocus?: boolean | undefined,
} & ({
  currentSegIndexSafe: number,
  mode: 'separate'
} | {
  mode: 'merge-segments' | 'merge-files'
})) {
  const { template: templateIn, setTemplate, defaultTemplate, generateFileNames, mode, onReset, resetLabel, title, autoFocus } = opts;
  const { currentSegIndexSafe } = 'currentSegIndexSafe' in opts ? opts : { currentSegIndexSafe: undefined };

  const { safeOutputFileName, toggleSafeOutputFileName, outputFileNameMinZeroPadding, setOutputFileNameMinZeroPadding, simpleMode } = useUserSettings();

  const [text, setText] = useState(templateIn);
  const [simpleDraft, setSimpleDraft] = useState('');
  const [debouncedText] = useDebounce(text, 500);
  const [generated, setGenerated] = useState<GeneratedOutFileNames>();

  const haveImportantMessage = generated != null && (generated.problems.error != null || generated.problems.sameAsInputFileNameWarning);
  const [open, setOpen] = useState(haveImportantMessage || simpleMode || autoFocus === true);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => {
    // if an important message appears, make sure we don't auto-close after it's resolved
    // https://github.com/mifi/lossless-cut/issues/2567
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (haveImportantMessage) setOpen(true);
  }, [haveImportantMessage]);

  useEffect(() => {
    if (simpleMode) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setText(templateIn);
  }, [simpleMode, templateIn]);

  const inputRef = useRef<HTMLInputElement>(null);
  // Set by Escape so the blur that follows doesn't save the edit being cancelled.
  const skipSimpleCommitRef = useRef(false);
  // The name the field shows when nothing is being edited: the preview, or the name last saved here. In simple mode
  // `text` keeps the template the editor opened with, so previewFileName doesn't follow a saved name; Escape and the
  // "no real change" check use this instead, so the field never shows a name that won't be used.
  const savedSimpleDraftRef = useRef('');
  // Once a name is saved here the field keeps it, with the extension the export will use (the format can still
  // change): the preview, made from the template the editor opened with, would otherwise put the old name back.
  const savedBaseNameRef = useRef<string>();
  const autoFocusDoneRef = useRef(false);
  const simpleInputId = useId();
  const sanitizeId = useId();
  const paddingId = useId();

  const { t } = useTranslation();

  const hasTextNumericPaddedValue = useMemo(() => [segNumVariable, selectedSegNumVariable, segSuffixVariable].some((v) => debouncedText.includes(formatVariable(v))), [debouncedText]);

  useEffect(() => {
    if (debouncedText == null) {
      return undefined;
    }

    const abortController = new AbortController();

    (async () => {
      try {
        // console.time('generateFileNames')
        const newGenerated = await generateFileNames(debouncedText);
        // console.timeEnd('generateCutFileNames')
        if (abortController.signal.aborted) return;
        setGenerated(newGenerated);
      } catch (err) {
        console.error(err); // shouldn't really happen
      }
    })();

    return () => abortController.abort();
  }, [debouncedText, generateFileNames, t]);

  const availableVariables = useMemo(() => {
    const common = ['FILENAME', extVariable, 'EPOCH_MS', 'SEG_LABEL', 'EXPORT_COUNT'];
    if (mode === 'merge-segments') {
      return [...common, 'FILE_EXPORT_COUNT'];
    }
    if (mode === 'separate') {
      return [
        ...common,
        'CUT_FROM',
        ...(!simpleMode ? ['CUT_FROM_NUM'] : []),
        'CUT_TO',
        ...(!simpleMode ? ['CUT_TO_NUM'] : []),
        'CUT_DURATION',
        segNumVariable,
        ...(!simpleMode ? [segNumIntVariable] : []),
        selectedSegNumVariable,
        ...(!simpleMode ? [selectedSegNumIntVariable] : []),
        segSuffixVariable, segTagsExample,
      ];
    }
    // merge-files
    return common;
  }, [mode, simpleMode]);

  const isMissingExtension = !debouncedText.endsWith(extVariableFormatted);

  useEffect(() => {
    if (simpleMode) return;
    setTemplate(debouncedText);
  }, [debouncedText, setTemplate, simpleMode]);

  useEffect(() => {
    if (simpleMode) return;
    if (open) inputRef.current?.focus();
  }, [open, simpleMode]);

  const reset = useCallback(() => {
    if (onReset != null) {
      onReset();
      return;
    }
    setTemplate(defaultTemplate);
    setText(defaultTemplate);
  }, [defaultTemplate, onReset, setTemplate]);

  const toggleOpen = useCallback(() => setOpen((v) => !v), []);

  const onTextChange = useCallback<ChangeEventHandler<HTMLInputElement>>((e) => setText(e.target.value), []);

  // Where the cursor goes once the inserted variable is in the field.
  const cursorAfterInsertRef = useRef<number>();
  const onVariableClick = useCallback((variable: string) => {
    const input = inputRef.current;
    if (input == null) return;
    const start = input.selectionStart ?? text.length;
    const end = input.selectionEnd ?? start;
    const toInsert = formatVariable(variable === segTagsExample ? `${segTagsExample} ?? ''` : variable);
    const cursor = start + toInsert.length;
    const newText = `${text.slice(0, start)}${toInsert}${text.slice(end)}`;
    if (newText === text) {
      // Inserted over itself: nothing renders, so nothing would place the cursor.
      input.focus();
      input.setSelectionRange(cursor, cursor);
      return;
    }
    cursorAfterInsertRef.current = cursor;
    setText(newText);
  }, [text]);

  useLayoutEffect(() => {
    const cursor = cursorAfterInsertRef.current;
    if (cursor == null) return;
    cursorAfterInsertRef.current = undefined;
    inputRef.current?.focus();
    inputRef.current?.setSelectionRange(cursor, cursor);
  }, [text]);

  // In simple mode for merge-files, we auto generate file name, so there will be no ${EXT} variable
  const shouldIgnoreMissingExtension = useMemo(() => simpleMode && mode === 'merge-files', [simpleMode, mode]);

  const currentSeparateSegIndex = mode === 'separate' ? currentSegIndexSafe : undefined;

  const formatCurrentSegFileOrFirst = useCallback((names: string[]) => {
    if (mode === 'separate' && currentSeparateSegIndex != null) {
      const fileName = names[currentSeparateSegIndex];
      if (fileName != null) {
        return fileName;
      }
    }

    return names[0];
  }, [currentSeparateSegIndex, mode]);

  const previewFileName = useMemo(
    () => (generated != null ? formatCurrentSegFileOrFirst(generated.fileNames) ?? '' : ''),
    [formatCurrentSegFileOrFirst, generated],
  );

  useEffect(() => {
    if (!simpleMode) return;
    const shown = savedBaseNameRef.current != null ? `${savedBaseNameRef.current}${parsePath(previewFileName).ext}` : previewFileName;
    const previous = savedSimpleDraftRef.current;
    savedSimpleDraftRef.current = shown;
    // A name being typed stays; only a field showing the last name follows the preview.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSimpleDraft((draft) => (draft === previous ? shown : draft));
  }, [previewFileName, simpleMode]);

  const commitSimpleRename = useCallback(() => {
    if (!simpleMode) return;
    if (skipSimpleCommitRef.current) {
      skipSimpleCommitRef.current = false;
      return;
    }

    const trimmed = simpleDraft.trim();
    const savedDraft = savedSimpleDraftRef.current;
    // Only a real edit saves a name. Clicking in to read or copy the name, or tabbing past
    // it, used to save the current preview as a fixed template, which froze this clip's
    // name (times and label included) into every later export.
    if (trimmed === '' || trimmed === savedDraft) {
      setSimpleDraft(savedDraft);
      return;
    }

    const { ext: previewExt } = parsePath(previewFileName);
    let baseName = trimmed;

    if (previewExt !== '' && trimmed.toLowerCase().endsWith(previewExt.toLowerCase())) {
      baseName = trimmed.slice(0, -previewExt.length);
    }

    const suffixTemplate = mode === 'separate' && generated != null && generated.fileNames.length > 1
      ? formatVariable(segSuffixVariable)
      : '';

    const nextTemplate = `${baseName}${suffixTemplate}${formatVariable(extVariable)}`;
    savedBaseNameRef.current = baseName;
    savedSimpleDraftRef.current = trimmed;
    setSimpleDraft(trimmed);
    setTemplate(nextTemplate);
  }, [generated, mode, previewFileName, setTemplate, simpleDraft, simpleMode]);

  const resetSimpleRename = useCallback(() => {
    onReset?.();
  }, [onReset]);

  const onSimpleInputKeyDown = useCallback((event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      // Leaving the field saves it (onBlur).
      event.currentTarget.blur();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // This Escape only cancels the edit; without this it also reaches the document and closes the export sheet.
      event.stopPropagation();
      skipSimpleCommitRef.current = true;
      setSimpleDraft(savedSimpleDraftRef.current);
      event.currentTarget.blur();
    }
  }, []);

  // Select the name without its extension, as Windows does when renaming a file.
  const selectSimpleBaseName = useCallback((input: HTMLInputElement) => {
    const { ext } = parsePath(input.value);
    input.setSelectionRange(0, input.value.length - ext.length);
  }, []);

  const onSimpleInputFocus = useCallback((event: FocusEvent<HTMLInputElement>) => selectSimpleBaseName(event.currentTarget), [selectSimpleBaseName]);

  // Waits for the name to be in the field, so focusing it can select it.
  useEffect(() => {
    if (!simpleMode || !autoFocus || autoFocusDoneRef.current || simpleDraft === '') return;
    autoFocusDoneRef.current = true;
    inputRef.current?.focus();
  }, [autoFocus, simpleDraft, simpleMode]);

  if (simpleMode) {
    const simpleTitle = (mode === 'merge-files' || mode === 'merge-segments')
      ? t('Merged file name')
      : t('File name');

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '.4rem', width: '100%', minWidth: 0 }}>
        {/* Same layout and type as the automatic name preview it replaces, so the block doesn't jump. */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '.75rem', minHeight: '1.75rem' }}>
          <label htmlFor={simpleInputId} style={{ color: 'var(--cp-text-muted)', fontSize: '.8125rem', fontWeight: 600 }}>
            {simpleTitle}
          </label>
          {onReset != null && (
            <Button size="sm" onClick={resetSimpleRename}>
              {resetLabel ?? t('Reset')}
            </Button>
          )}
        </div>

        <TextInput
          ref={inputRef}
          id={simpleInputId}
          value={simpleDraft}
          onChange={(event) => setSimpleDraft(event.target.value)}
          onFocus={onSimpleInputFocus}
          onBlur={commitSimpleRename}
          onKeyDown={onSimpleInputKeyDown}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          style={{
            width: '100%',
            minWidth: 0,
            padding: '.45rem .7rem',
            fontSize: '.8125rem',
            lineHeight: 1.4,
          }}
        />

        {generated?.problems.error != null ? (
          <div style={{ fontSize: '.8125rem', lineHeight: 1.45 }}>
            <FaExclamationTriangle color={dangerColor} style={{ verticalAlign: 'middle', marginRight: '.3rem' }} />
            {generated.problems.error}
          </div>
        ) : (
          <>
            {generated?.problems.sameAsInputFileNameWarning && (
              <div style={{ fontSize: '.8125rem', lineHeight: 1.45 }}>
                <FaExclamationTriangle style={{ verticalAlign: 'middle', marginRight: '.3rem' }} color={warningColor} />
                {t('This export would use the same path as the source file. Change the filename or save location to avoid overwriting it.')}
              </div>
            )}

            {!shouldIgnoreMissingExtension && isMissingExtension && (
              <div style={{ fontSize: '.8125rem', lineHeight: 1.45 }}>
                <FaExclamationTriangle style={{ verticalAlign: 'middle', marginRight: '.3rem' }} color={warningColor} />
                {t('The file name template is missing {{ext}} and will result in a file without the suggested extension. This may result in an unplayable output file.', { ext: extVariableFormatted })}
              </div>
            )}
          </>
        )}
      </div>
    );
  }

  const renderProblem = (message: ReactNode, danger = false) => (
    <div className={styles['problem']}>
      <FaExclamationTriangle color={danger ? dangerColor : warningColor} aria-hidden />
      <span>{message}</span>
    </div>
  );

  const defaultTitle = mode === 'separate' ? t('File name') : t('Merged file name');
  const shownName = generated != null ? formatCurrentSegFileOrFirst(generated.fileNames) : undefined;
  // A name that couldn't be used, with the one used instead.
  const rejectedName = generated?.originalFileNames != null ? formatCurrentSegFileOrFirst(generated.originalFileNames) : undefined;

  return (
    <div>
      <div className={styles['header']}>
        <div className={styles['title']}>
          {title ?? defaultTitle}
          <HelpTip>{t('The name is made from a template: text of your own mixed with variables such as the recording\'s name.')}</HelpTip>
        </div>
        <Button size="sm" onClick={toggleOpen} aria-expanded={open}>{open ? t('Done') : t('Edit filename')}</Button>
      </div>

      <div className={styles['preview']} data-tip={shownName} data-tip-if-cut="">
        <span className={styles['previewName']} data-cuttable="">
          {shownName ?? t('Generating preview...')}
          {rejectedName != null && <span className={styles['rejected']}>{rejectedName}</span>}
        </span>
      </div>

      <AnimatedHeight>
        {open && (
          <div className={styles['editor']}>
            <TextInput ref={inputRef} className={styles['template']} aria-label={t('Output file name template')} onChange={onTextChange} value={text} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} />

            <div className={styles['variables']}>
              {availableVariables.map((variable) => (
                <button key={variable} type="button" className={styles['variable']} onClick={() => onVariableClick(variable)}>{variable}</button>
              ))}
            </div>

            <div className={styles['actions']}>
              <Button size="sm" onClick={reset}>{resetLabel ?? t('Reset')}</Button>

              {generated != null && generated.fileNames.length > 1 && (
                <Dialog.Root>
                  <Dialog.Trigger asChild>
                    <Button size="sm">{t('Show all {{count}} names', { count: generated.fileNames.length })}</Button>
                  </Dialog.Trigger>

                  <Dialog.Portal>
                    <Dialog.Overlay />
                    <Dialog.Content aria-describedby={undefined} style={{ width: 'min(36rem, 92vw)' }}>
                      <Dialog.Title>{t('File names')}</Dialog.Title>
                      <ol className={styles['names']}>
                        {generated.fileNames.map((name) => <li key={name}>{name}</li>)}
                      </ol>
                      <Dialog.CloseButton />
                    </Dialog.Content>
                  </Dialog.Portal>
                </Dialog.Root>
              )}

              <Button size="sm" variant="ghost" onClick={() => electron.shell.openExternal(exportedFileNameTemplateHelpUrl)}>{t('About the variables')}</Button>
            </div>

            <div className={styles['setting']}>
              <label htmlFor={sanitizeId} className={styles['settingName']}>{t('Sanitize file names')}</label>
              <HelpTip>{t('Whether or not to sanitize output file names (sanitizing removes special characters)')}</HelpTip>
              {!safeOutputFileName && <FaExclamationTriangle color={warningColor} aria-hidden />}
              <div className={styles['settingControl']}>
                <Switch id={sanitizeId} checked={safeOutputFileName} onCheckedChange={toggleSafeOutputFileName} />
              </div>
            </div>

            {hasTextNumericPaddedValue && (
              <div className={styles['setting']}>
                <label htmlFor={paddingId} className={styles['settingName']}>{t('Minimum numeric padded length')}</label>
                <div className={styles['settingControl']}>
                  <Select id={paddingId} value={outputFileNameMinZeroPadding} onChange={(e) => setOutputFileNameMinZeroPadding(parseInt(e.target.value, 10))}>
                    {Array.from({ length: 10 }, (_v, i) => i + 1).map((v) => <option key={v} value={v}>{v}</option>)}
                  </Select>
                </div>
              </div>
            )}
          </div>
        )}
      </AnimatedHeight>

      {generated?.problems.error != null && renderProblem(generated.problems.error, true)}
      {generated != null && generated.problems.error == null && (
        <>
          {generated.problems.sameAsInputFileNameWarning && renderProblem(t('Output file name is the same as the source file name. This increases the risk of accidentally overwriting or deleting source files!'))}
          {!shouldIgnoreMissingExtension && isMissingExtension && renderProblem(t('The file name template is missing {{ext}} and will result in a file without the suggested extension. This may result in an unplayable output file.', { ext: extVariableFormatted }))}
        </>
      )}
    </div>
  );
}

export default memo(FileNameTemplateEditor);
