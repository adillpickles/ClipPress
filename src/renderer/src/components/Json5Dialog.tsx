import { lazy, Suspense } from 'react';
import JSON5 from 'json5';

import * as Dialog from './Dialog';
import useUserSettings from '../hooks/useUserSettings';
import styles from './Json5Dialog.module.css';

const JsonHighlight = lazy(() => import('./JsonHighlight'));

/** What ffprobe says about something, as it is. */
export default function Json5Dialog({ title, json, onClose }: {
  title: string,
  json: unknown,
  onClose: () => void,
}) {
  const { darkMode } = useUserSettings();
  const text = JSON5.stringify(json, null, 2);

  return (
    <Dialog.Root defaultOpen onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content aria-describedby={undefined} style={{ width: '34rem' }}>
          <Dialog.Title>{title}</Dialog.Title>

          <div className={`consistent-scrollbar ${styles['text']}`}>
            <Suspense fallback={<pre>{text}</pre>}>
              <JsonHighlight text={text} darkMode={darkMode} />
            </Suspense>
          </div>

          <Dialog.CloseButton />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
