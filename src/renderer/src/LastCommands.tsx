import type { Dispatch, SetStateAction } from 'react';
import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import sortBy from 'lodash/sortBy.js';

import CopyClipboardButton from './components/CopyClipboardButton';
import type { FfmpegCommandLog } from './types';
import Button from './components/Button';
import * as Dialog from './components/Dialog';
import HelpTip from './components/HelpTip';
import useUserSettings from './hooks/useUserSettings';
import mainApi from './mainApi';
import styles from './LastCommands.module.css';

// A command's time of day with seconds, in the system's own format.
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: 'numeric', second: 'numeric' });

/** Copies the command; says so for a moment. */
function CopyButton({ text }: { text: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const onClick = async () => {
    try {
      await mainApi.writeClipboardText(text);
      setCopied(true);
    } catch (err) {
      console.error('Could not copy to the clipboard', err);
    }
  };
  return <Button size="sm" onClick={onClick} onBlur={() => setCopied(false)} onMouseLeave={() => setCopied(false)}>{copied ? t('Copied') : t('Copy')}</Button>;
}

function LastCommands({ visible, onTogglePress, ffmpegCommandLog, setFfmpegCommandLog }: {
  visible: boolean,
  onTogglePress: () => void,
  ffmpegCommandLog: FfmpegCommandLog,
  setFfmpegCommandLog: Dispatch<SetStateAction<FfmpegCommandLog>>,
}) {
  const { t } = useTranslation();
  const { simpleMode } = useUserSettings();

  if (!simpleMode) {
    return (
      <Dialog.Root open={visible} onOpenChange={onTogglePress}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content
            style={{ width: ffmpegCommandLog.length > 0 ? '48rem' : '30rem' }}
            aria-describedby={undefined}
            // Focus the dialog itself: its first control is an "i", whose bubble would open with it.
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
            }}
          >
            <Dialog.Title>
              <span className={styles['title']}>
                {t('Last ffmpeg commands')}
                <HelpTip>{t('Copy one to change it and run it on your own command line.')}</HelpTip>
              </span>
            </Dialog.Title>

            {ffmpegCommandLog.length > 0 ? (
              <>
                <div className={`consistent-scrollbar ${styles['commands']}`}>
                  {sortBy(ffmpegCommandLog, (l) => -l.time).map(({ command, time }, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <div key={i} className={styles['command']}>
                      <div className={styles['commandHeading']}>
                        <span>{timeFormat.format(time)}</span>
                        <CopyButton text={command} />
                      </div>
                      <code>{command}</code>
                    </div>
                  ))}
                </div>

                <Dialog.ButtonRow>
                  <Button onClick={() => setFfmpegCommandLog([])}>{t('Clear')}</Button>
                </Dialog.ButtonRow>
              </>
            ) : (
              <div className={styles['empty']}>{t('Nothing has run yet. Commands show up here when you export or use a tool.')}</div>
            )}

            <Dialog.CloseButton />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  return (
    <Dialog.Root open={visible} onOpenChange={onTogglePress}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content style={{ width: '200em' }}>
          <Dialog.Title>{t('Last ffmpeg commands')}</Dialog.Title>
          <Dialog.Description>{t('The last executed ffmpeg commands will show up here after you run operations. You can copy them to clipboard and modify them to your needs before running on your command line.')}</Dialog.Description>

          {ffmpegCommandLog.length > 0 && (
            <div>
              <Button onClick={() => setFfmpegCommandLog([])} style={{ fontSize: '1em', marginBottom: '.5em' }}>{t('Clear')}</Button>

              {sortBy(ffmpegCommandLog, (l) => -l.time).map(({ command, time }, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <div key={i} style={{ whiteSpace: 'pre', padding: '.3em 0', fontFamily: 'monospace', overflow: 'scroll' }}>
                  <CopyClipboardButton text={command} style={{ marginRight: '.5em', verticalAlign: 'middle' }} />
                  <span style={{ opacity: 0.5, marginRight: '.5em' }}>{timeFormat.format(time)}</span>
                  {command}
                </div>
              ))}
            </div>
          )}

          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default memo(LastCommands);
