import type { MouseEventHandler, ReactNode } from 'react';

import styles from './PreviewButton.module.css';

/** A small rounded button on the preview (advanced mode's volume and tracks), dark in both themes: it sits on any picture. */
export default function PreviewButton({ title, expanded, onClick, children }: {
  title: string,
  /** It opens a popover: whether that's open. */
  expanded: boolean,
  onClick: MouseEventHandler<HTMLButtonElement>,
  children: ReactNode,
}) {
  return (
    <button
      type="button"
      className={[styles['button'], ...(expanded ? [styles['open']] : [])].join(' ')}
      title={title}
      aria-label={title}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
