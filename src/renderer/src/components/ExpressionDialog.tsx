import type { FormEventHandler, ReactNode } from 'react';
import { forwardRef, useCallback, useId, useLayoutEffect, useRef, useState } from 'react';
import useTranslation from '../hooks/useTranslation';

import * as AlertDialog from './AlertDialog';
import Button, { DialogButton } from './Button';
import TextInput from './TextInput';
import { useGenericDialogContext } from './GenericDialog';
import styles from './ExpressionDialog.module.css';
import lazyRemote from '../lazyRemote';

const remote = window.require('@electron/remote');
const shell = lazyRemote(() => remote.shell);


interface Props {
  onSubmit: (value: string) => Promise<{ error: string } | undefined>,
  examples: { name: string, code: string }[],
  title: string,
  description: ReactNode,
  /** Where the syntax is explained. */
  helpUrl: string,
  variables?: string[],
  inputValue?: string | undefined,
  confirmButtonText?: string,
}

// eslint-disable-next-line react/display-name
const ExpressionDialog = forwardRef<HTMLDivElement, Props>(({ onSubmit, examples, title, description, helpUrl, variables, inputValue, confirmButtonText }, ref) => {
  const { t } = useTranslation();
  const [value, setValue] = useState(inputValue ?? '');
  const [error, setError] = useState<string | undefined>();
  const errorId = useId();

  const { onOpenChange } = useGenericDialogContext();

  const handleSubmit = useCallback<FormEventHandler<HTMLFormElement>>(async (e) => {
    e.preventDefault();
    const resp = await onSubmit(value);
    setError(resp?.error);

    if (resp == null) {
      // success
      onOpenChange(false);
    }
  }, [onOpenChange, onSubmit, value]);

  const valueRef = useRef<HTMLInputElement>(null);

  // Not the Cancel button, which Radix would choose.
  const focusValue = useCallback((e: Event) => {
    e.preventDefault();
    valueRef.current?.focus();
  }, []);

  const onExampleClick = useCallback((code: string) => {
    setValue(code);
    setError(undefined);
    valueRef.current?.focus();
  }, []);

  // Where the cursor goes once the inserted variable is in the field.
  const cursorAfterInsertRef = useRef<number>();
  const onVariableClick = useCallback((variable: string) => {
    const input = valueRef.current;
    if (input == null) return;
    const start = input.selectionStart ?? value.length;
    const end = input.selectionEnd ?? start;
    // "segment.tags.*" stands for any tag: its name is still to be typed.
    const toInsert = variable.replace(/\*$/, '');
    const cursor = start + toInsert.length;
    const newValue = `${value.slice(0, start)}${toInsert}${value.slice(end)}`;
    if (newValue === value) {
      // Inserted over itself: nothing renders, so nothing would place the cursor.
      input.focus();
      input.setSelectionRange(cursor, cursor);
      return;
    }
    cursorAfterInsertRef.current = cursor;
    setValue(newValue);
  }, [value]);

  useLayoutEffect(() => {
    const cursor = cursorAfterInsertRef.current;
    if (cursor == null) return;
    cursorAfterInsertRef.current = undefined;
    valueRef.current?.focus();
    valueRef.current?.setSelectionRange(cursor, cursor);
  }, [value]);

  return (
    <AlertDialog.Content ref={ref} className={styles['content']} onOpenAutoFocus={focusValue}>
      <AlertDialog.Title>{title}</AlertDialog.Title>

      <AlertDialog.Description asChild>
        <div className={styles['description']}>{description}</div>
      </AlertDialog.Description>

      <form onSubmit={handleSubmit}>
        <TextInput
          ref={valueRef}
          className={styles['expression']}
          placeholder={t('JavaScript expression')}
          aria-label={t('JavaScript expression')}
          aria-invalid={error != null}
          aria-describedby={error != null ? errorId : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />

        {error != null && <div id={errorId} role="alert" className={styles['error']}>{error}</div>}

        {variables != null && (
          <div className={styles['variables']}>
            {variables.map((variable) => <button key={variable} type="button" className={styles['variable']} onClick={() => onVariableClick(variable)}>{variable}</button>)}
          </div>
        )}

        <div className={styles['examplesTitle']}>{t('Examples')}</div>
        <div className={styles['examples']}>
          {examples.map(({ name, code }) => (
            <button key={code} type="button" className={styles['example']} data-tip={code} data-tip-if-cut="" onClick={() => onExampleClick(code)}>
              <span>{name}</span>
              <code data-cuttable="">{code}</code>
            </button>
          ))}
        </div>

        <div className={styles['buttons']}>
          <Button variant="ghost" size="sm" onClick={() => shell.openExternal(helpUrl)}>{t('Syntax help')}</Button>

          <AlertDialog.Cancel asChild>
            <DialogButton>{t('Cancel')}</DialogButton>
          </AlertDialog.Cancel>

          <DialogButton type="submit" primary>{confirmButtonText ?? t('Confirm')}</DialogButton>
        </div>
      </form>
    </AlertDialog.Content>
  );
});

export default ExpressionDialog;
