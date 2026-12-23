import { memo } from 'react';
import { FaExclamationTriangle } from 'react-icons/fa';
import useTranslation from '../hooks/useTranslation';

import * as Dialog from './Dialog';
import { DialogButton } from './Button';
import { warningColor } from '../colors';
import useLastDefined from '../hooks/useLastDefined';


export interface GenericError {
  err?: unknown | undefined;
  title?: string | undefined;
}

/**
 * We need to be able to show errors from anywhere in the app, also while dialogs are open. Also originating from keyboard actions
 */
function ErrorDialog({ error, onOpenChange }: {
  error: GenericError | undefined,
  onOpenChange: (open: boolean) => void,
}) {
  const { t } = useTranslation();
  // The message stays while the dialog fades out; then nothing is drawn.
  const shownError = useLastDefined(error, Dialog.closeFadeMs);
  if (shownError == null) return null;

  return (
    <Dialog.Root open={error != null} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby={t('An error has occurred.')} style={{ width: '40em' }}>
          <Dialog.Title>
            <FaExclamationTriangle style={{ color: warningColor, marginRight: '.5em', verticalAlign: 'middle' }} />
            {shownError.title ?? t('Error')}
          </Dialog.Title>

          <div style={{ overflow: 'auto', maxHeight: '50vh', whiteSpace: 'pre-wrap' }}>
            {shownError.err instanceof Error ? shownError.err.message : String(shownError.err)}
          </div>

          <Dialog.ButtonRow>
            <Dialog.Close asChild>
              <DialogButton primary>{t('OK')}</DialogButton>
            </Dialog.Close>
          </Dialog.ButtonRow>

        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default memo(ErrorDialog);
