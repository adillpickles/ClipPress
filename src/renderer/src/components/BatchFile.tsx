import type { MouseEventHandler } from 'react';
import { memo, useRef, useMemo, useCallback } from 'react';
import { FiX } from 'react-icons/fi';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import useTranslation from '../hooks/useTranslation';

import useContextMenu from '../hooks/useContextMenu';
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

  const handleClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    onSelect?.(path);
    e.currentTarget.blur();
  }, [onSelect, path]);

  const handleDeleteClick = useCallback<MouseEventHandler<HTMLButtonElement>>((e) => {
    e.stopPropagation();
    onDelete?.(path);
    e.currentTarget.blur();
  }, [onDelete, path]);

  return (
    // The name inside it is the button; the row around it only makes it easier to hit and to drag.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      // eslint-disable-next-line react/jsx-props-no-spreading
      {...sortable.listeners}
      ref={setRef}
      className={[styles['file'], ...(isSelected ? [styles['fileSelected']] : []), ...(isOpen ? [styles['fileOpen']] : []), ...(dragging ? [styles['fileDragging']] : [])].join(' ')}
      style={{ visibility: sortable.isDragging ? 'hidden' : undefined, transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition }}
      title={path}
      onClick={handleClick}
    >
      <span className={styles['fileNum']}>{index + 1}</span>
      <button type="button" className={styles['fileName']} aria-current={isOpen || undefined}><span>{name}</span></button>
      {onDelete && <button type="button" className={[styles['iconButton'], styles['remove']].join(' ')} title={t('Remove from the list')} onClick={handleDeleteClick}><FiX aria-hidden /></button>}
    </div>
  );
}

export default memo(BatchFile);
