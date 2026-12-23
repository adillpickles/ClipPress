import type { CSSProperties, MouseEventHandler } from 'react';
import { memo, useRef, useMemo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { FaFile, FaTimes } from 'react-icons/fa';
import { FiX } from 'react-icons/fi';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import useContextMenu from '../hooks/useContextMenu';
import useUserSettings from '../hooks/useUserSettings';
import { dangerColor, primaryColor, primaryTextColor } from '../colors';
import styles from './BatchFilesList.module.css';

function BatchFile({ path, index, isOpen, isSelected, name, onSelect, onDelete, dragging }: {
  path: string,
  index: number,
  isOpen?: boolean,
  isSelected?: boolean,
  name: string,
  onSelect?: (a: string) => void,
  onDelete?: (a: string) => void,
  dragging?: boolean,
}) {
  const ref = useRef<HTMLDivElement | null>(null);

  const { t } = useTranslation();
  const { simpleMode } = useUserSettings();
  const contextMenuTemplate = useMemo(() => [
    { label: t('Remove'), click: () => onDelete?.(path) },
  ], [t, onDelete, path]);

  useContextMenu(ref, contextMenuTemplate);

  const sortable = useSortable({
    id: path,
    transition: {
      duration: 150,
      easing: 'ease-in-out',
    },
  });

  const setRef = useCallback((node: HTMLDivElement | null) => {
    sortable.setNodeRef(node);
    ref.current = node;
  }, [sortable]);

  const style = useMemo<CSSProperties>(() => ({
    visibility: sortable.isDragging ? 'hidden' : undefined,
    opacity: dragging ? 0.6 : 1,
    transform: CSS.Transform.toString(sortable.transform),
    transition: sortable.transition,
    background: isSelected ? 'var(--gray-7)' : undefined,
    cursor: dragging ? 'grabbing' : 'default',
    fontSize: 13,
    padding: '.2em .2em .2em .4em',
    display: 'flex',
    alignItems: 'center',
    alignContent: 'flex-start',
    borderRight: `.3em solid ${isOpen ? primaryColor : 'transparent'}`,
  }), [sortable.isDragging, sortable.transform, sortable.transition, dragging, isSelected, isOpen]);

  const handleClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    onSelect?.(path);
    e.currentTarget.blur();
  }, [onSelect, path]);

  const handleDeleteClick = useCallback<MouseEventHandler<SVGElement | HTMLButtonElement>>((e) => {
    e.stopPropagation();
    onDelete?.(path);
    e.currentTarget.blur();
  }, [onDelete, path]);

  if (!simpleMode) {
    return (
      // The name inside it is the button; the row around it only makes it easier to hit and to drag.
      // eslint-disable-next-line jsx-a11y/no-static-element-interactions
      <div
        // eslint-disable-next-line react/jsx-props-no-spreading
        {...sortable.listeners}
        ref={setRef}
        className={[styles['file'], ...(isSelected ? [styles['fileSelected']] : []), ...(isOpen ? [styles['fileOpen']] : []), ...(dragging ? [styles['fileDragging']] : [])].join(' ')}
        style={{ visibility: style.visibility, transform: style.transform, transition: style.transition }}
        title={path}
        onClick={handleClick}
      >
        <span className={styles['fileNum']}>{index + 1}</span>
        <button type="button" className={styles['fileName']} aria-current={isOpen || undefined}><span>{name}</span></button>
        {onDelete && <button type="button" className={[styles['iconButton'], styles['remove']].join(' ')} title={t('Remove from the list')} onClick={handleDeleteClick}><FiX aria-hidden /></button>}
      </div>
    );
  }

  return (
    <div
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...sortable.attributes}
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...sortable.listeners}
      ref={setRef}
      role="button"
      tabIndex={-1}
      style={style}
      title={path}
      onClick={handleClick}
    >
      <FaFile style={{ color: isSelected ? primaryTextColor : undefined, flexShrink: 0, fontSize: '1em', marginRight: '.1em' }} />
      <div style={{ flexShrink: 0, marginRight: '.1em' }}>{index + 1}.</div>
      <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', direction: 'rtl' }}>
        <span style={{ direction: 'ltr', unicodeBidi: 'isolate', display: 'inline-block' }}>{name}</span>
      </div>
      <div style={{ flexGrow: 1 }} />
      {onDelete && <FaTimes style={{ color: dangerColor, fontSize: '.9em', marginRight: '-.3em', flexShrink: 0, cursor: 'pointer', padding: '.3em' }} role="button" onClick={handleDeleteClick} />}
    </div>
  );
}

export default memo(BatchFile);
