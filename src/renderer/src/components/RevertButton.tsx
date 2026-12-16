import { useLayoutEffect, useRef } from 'react';
import { FiRotateCcw } from 'react-icons/fi';

import styles from './Settings.module.css';

const focusable = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Back to a setting's default, for that row alone: shown beside its name once it differs. Its hint says in words what
 * it goes back to (key caps in a hint would read as the arrow's own shortcut; it has none).
 */
export default function RevertButton({ title, onClick }: { title: string, onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);

  // It goes once the setting is back to its default, and focus would drop to the window (or the dialog) with it: the
  // control it sits before (always next in its container) takes the focus instead, so the keyboard carries on from the
  // same row. This runs before the button leaves the page, while it still has the focus.
  useLayoutEffect(() => {
    const button = ref.current;
    return () => {
      if (button == null || document.activeElement !== button) return;
      const container = button.parentElement;
      requestAnimationFrame(() => {
        if (container == null || !container.isConnected) return;
        // Unless the focus has gone on somewhere else meanwhile: it is still around the row (the page, the dialog).
        const { activeElement } = document;
        if (activeElement != null && !activeElement.contains(container)) return;
        container.querySelector<HTMLElement>(focusable)?.focus({ preventScroll: true });
      });
    };
  }, []);

  return (
    <button ref={ref} type="button" className={styles['revert']} title={title} aria-label={title} onClick={onClick}>
      <FiRotateCcw aria-hidden />
    </button>
  );
}
