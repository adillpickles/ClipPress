import type { MouseEventHandler, ReactNode } from 'react';
import { memo } from 'react';

import styles from './IconButton.module.css';

/**
 * A quiet icon button of advanced mode's rows: no box until it's hovered. Its hint is the app's own (`title`), with the
 * action's real shortcut, and names it for screen readers. Given the same icon and handler, an edit doesn't redraw it.
 */
function IconButton({ title, tipKeys, onClick, disabled, pressed, lit = false, danger = false, small = false, children }: {
  title: string,
  tipKeys?: string | undefined,
  onClick: MouseEventHandler<HTMLButtonElement>,
  disabled?: boolean | undefined,
  /** A toggle: whether it's on. */
  pressed?: boolean | undefined,
  /** In the accent colour without being a toggle: it has something to say (the playhead is on a keyframe). */
  lit?: boolean | undefined,
  danger?: boolean | undefined,
  /** Inside another control, like a time field. */
  small?: boolean | undefined,
  /** The icon, and any text beside it. */
  children: ReactNode,
}) {
  return (
    <button
      type="button"
      className={[styles['button'], ...(small ? [styles['small']] : []), ...(pressed ? [styles['on']] : []), ...(lit ? [styles['lit']] : []), ...(danger ? [styles['danger']] : [])].join(' ')}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      data-tip-keys={tipKeys}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default memo(IconButton);
