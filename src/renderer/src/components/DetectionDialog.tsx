import type { FormEvent } from 'react';
import { useRef, useState } from 'react';
import useTranslation from '../hooks/useTranslation';

import * as Dialog from './Dialog';
import Button, { DialogButton } from './Button';
import TextInput from './TextInput';
import Select from './Select';
import SettingRow from './SettingRow';
import { useGenericDialogContext } from './GenericDialog';
import type { FfmpegDialog } from '../ffmpegParameters';
import { getHint, getLabel, getOptions } from '../ffmpegParameters';
import styles from './DetectionDialog.module.css';
import lazyRemote from '../lazyRemote';

const remote = window.require('@electron/remote');
const shell = lazyRemote(() => remote.shell);

/** What to look for, before FFmpeg detects black scenes, silence or scene changes. */
export default function DetectionDialog({ title, dialogType, initialParameters, docUrl, onSubmit }: {
  title: string,
  dialogType: FfmpegDialog,
  initialParameters: Record<string, string>,
  docUrl?: string | undefined,
  onSubmit: (parameters: Record<string, string>) => void,
}) {
  const { t } = useTranslation();
  const { onOpenChange } = useGenericDialogContext();
  const firstInputRef = useRef<HTMLInputElement>(null);
  const [parameters, setParameters] = useState(initialParameters);

  // Not the first "i", whose bubble would open with it.
  const focusFirstInput = (e: Event) => {
    e.preventDefault();
    firstInputRef.current?.focus();
  };

  const handleChange = (key: string, value: string) => setParameters((existing) => ({ ...existing, [key]: value }));

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSubmit(parameters);
    onOpenChange(false);
  };

  return (
    <Dialog.Content aria-describedby={undefined} className={styles['content']} onOpenAutoFocus={focusFirstInput}>
      <Dialog.Title>{title}</Dialog.Title>

      <form onSubmit={handleSubmit}>
        <div>
          {Object.keys(initialParameters).map((key, i) => {
            const id = `parameter-${key}`;
            const options = getOptions(dialogType, key);
            return (
              <SettingRow key={key} label={getLabel(dialogType, key) ?? key} description={getHint(dialogType, key)} controlId={id}>
                {options != null ? (
                  <Select id={id} value={parameters[key]} onChange={(e) => handleChange(key, e.target.value)}>
                    {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                  </Select>
                ) : (
                  <TextInput id={id} ref={i === 0 ? firstInputRef : undefined} className={styles['value']} value={parameters[key]} onChange={(e) => handleChange(key, e.target.value)} />
                )}
              </SettingRow>
            );
          })}
        </div>

        <div className={styles['buttons']}>
          {docUrl != null && <Button variant="ghost" size="sm" className={styles['help']} onClick={() => shell.openExternal(docUrl)}>{t('Read more')}</Button>}

          <Dialog.Close asChild>
            <DialogButton>{t('Cancel')}</DialogButton>
          </Dialog.Close>

          <DialogButton type="submit" primary>{t('Detect')}</DialogButton>
        </div>
      </form>
    </Dialog.Content>
  );
}
