import type { DragEventHandler, PointerEvent as ReactPointerEvent } from 'react';
import { memo, useCallback, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { FaSortAlphaDown, FaSortAlphaUp } from 'react-icons/fa';
import { FiX } from 'react-icons/fi';
import type { DragEndEvent, DragStartEvent, UniqueIdentifier } from '@dnd-kit/core';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import useTranslation from '../hooks/useTranslation';

import BatchFile from './BatchFile';
import Button from './Button';
import type { BatchFile as BatchFileType } from '../types';
import useUserSettings from '../hooks/useUserSettings';
import styles from './BatchFilesList.module.css';

const minWidth = 200;
const maxWidth = 600;

// One object for every render: dnd-kit remembers its sensors by it, and with new ones each time every file would render
// whenever the list does.
const dragSensorOptions = { activationConstraint: { distance: 10 } };

function BatchFilesList({ selectedBatchFiles, filePath, width, batchFiles, setBatchFiles, onBatchFileSelect, batchListRemoveFile, closeBatch, onMergeFilesClick, onBatchConvertToSupportedFormatClick, onDrop, tipKeys }: {
  selectedBatchFiles: string[],
  filePath: string | undefined,
  width: number,
  batchFiles: BatchFileType[],
  setBatchFiles: (f: BatchFileType[]) => void,
  onBatchFileSelect: (f: string) => void,
  batchListRemoveFile: (path: string | undefined) => void,
  closeBatch: () => void,
  onMergeFilesClick: () => void,
  onBatchConvertToSupportedFormatClick: () => void,
  onDrop: DragEventHandler<HTMLDivElement>,
  /** The shortcuts of the header's buttons, shown in their hints. */
  tipKeys?: { convert?: string | undefined, merge?: string | undefined, close?: string | undefined } | undefined,
}) {
  const { t } = useTranslation();
  const { springAnimation } = useUserSettings();

  const [sortDesc, setSortDesc] = useState<boolean>();
  const [draggingId, setDraggingId] = useState<UniqueIdentifier | undefined>();

  const sortableList = batchFiles.map((batchFile) => ({ id: batchFile.path, batchFile }));

  const onSortClick = useCallback(() => {
    const newSortDesc = sortDesc == null ? false : !sortDesc;
    const sortedFiles = [...batchFiles];
    const order = newSortDesc ? -1 : 1;
    // natural language sort (numeric) https://github.com/mifi/lossless-cut/issues/844
    sortedFiles.sort((a, b) => order * a.name.localeCompare(b.name, 'en-US', { numeric: true }));
    setBatchFiles(sortedFiles);
    setSortDesc(newSortDesc);
  }, [batchFiles, setBatchFiles, sortDesc]);

  const SortIcon = sortDesc ? FaSortAlphaDown : FaSortAlphaUp;

  const sensors = useSensors(useSensor(PointerSensor, dragSensorOptions));

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingId(event.active.id);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingId(undefined);
    const { active, over } = event;
    if (over != null && active.id !== over?.id) {
      const ids = sortableList.map((s) => s.id);
      const oldIndex = ids.indexOf(active.id as string);
      const newIndex = ids.indexOf(over.id as string);
      const newList = arrayMove(sortableList, oldIndex, newIndex);
      setBatchFiles(newList.map((item) => item.batchFile));
    }
  };

  const draggingFile = useMemo(() => sortableList.find((s) => s.id === draggingId), [sortableList, draggingId]);

  // Its right edge drags.
  const [draggedWidth, setDraggedWidth] = useState<number>();
  const shownWidth = draggedWidth ?? width;
  const onEdgePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const edge = e.currentTarget;
    edge.setPointerCapture(e.pointerId);
    const onMove = (move: PointerEvent) => setDraggedWidth(Math.min(maxWidth, Math.max(minWidth, shownWidth + move.clientX - startX)));
    edge.addEventListener('pointermove', onMove);
    edge.addEventListener('lostpointercapture', () => edge.removeEventListener('pointermove', onMove), { once: true });
  };

  const list = (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} onDragStart={handleDragStart} modifiers={[restrictToVerticalAxis]}>
      <SortableContext items={sortableList} strategy={verticalListSortingStrategy}>
        <div className={`consistent-scrollbar ${styles['files']}`}>
          {sortableList.map(({ batchFile: { path, name } }, index) => (
            <BatchFile key={path} index={index} path={path} name={name} isSelected={selectedBatchFiles.includes(path)} isOpen={filePath === path} onSelect={onBatchFileSelect} onDelete={batchListRemoveFile} />
          ))}
        </div>
      </SortableContext>

      <DragOverlay>
        {draggingFile ? <BatchFile dragging index={sortableList.indexOf(draggingFile)} path={draggingFile.batchFile.path} name={draggingFile.batchFile.name} /> : null}
      </DragOverlay>
    </DndContext>
  );

  return (
    <motion.div
      className={`no-user-select ${styles['panel']}`}
      style={{ width: shownWidth }}
      initial={{ x: -shownWidth }}
      animate={{ x: 0 }}
      exit={{ x: -shownWidth }}
      transition={springAnimation}
      onDrop={onDrop}
    >
      <div className={styles['header']}>
        <div>
          <div className={styles['title']}>{t('Files')}</div>
          <div className={styles['subtitle']}>{t('{{count}} in the list', { count: batchFiles.length })}</div>
        </div>
        <button type="button" className={styles['iconButton']} title={t('Close all files')} data-tip-keys={tipKeys?.close} onClick={closeBatch}><FiX aria-hidden /></button>
      </div>

      <div className={styles['actions']}>
        <Button size="sm" variant="primary" className={styles['grow']} title={t('Join the files into one, in this order')} data-tip-keys={tipKeys?.merge} onClick={onMergeFilesClick}>{t('Join…')}</Button>
        <Button size="sm" className={styles['grow']} title={t('Convert to supported format')} data-tip-keys={tipKeys?.convert} onClick={onBatchConvertToSupportedFormatClick}>{t('Convert…')}</Button>
        <button type="button" className={styles['iconButton']} title={sortDesc === false ? t('Sort by name, Z to A') : t('Sort by name, A to Z')} onClick={onSortClick}><SortIcon aria-hidden /></button>
      </div>

      {list}

      <div className={styles['edge']} onPointerDown={onEdgePointerDown} />
    </motion.div>
  );
}

export default memo(BatchFilesList);
