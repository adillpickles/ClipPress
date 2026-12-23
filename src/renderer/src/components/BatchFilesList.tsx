import type { DragEventHandler, PointerEvent as ReactPointerEvent } from 'react';
import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { motion } from 'motion/react';
import { FaTimes, FaHatWizard, FaSortAlphaDown, FaSortAlphaUp } from 'react-icons/fa';
import { AiOutlineMergeCells } from 'react-icons/ai';
import { FiX } from 'react-icons/fi';
import type { DragEndEvent, DragStartEvent, UniqueIdentifier } from '@dnd-kit/core';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import BatchFile from './BatchFile';
import Button from './Button';
import { controlsBackground, darkModeTransition, primaryColor, primaryContrastColor } from '../colors';
import type { BatchFile as BatchFileType } from '../types';
import useUserSettings from '../hooks/useUserSettings';
import styles from './BatchFilesList.module.css';


const iconStyle = {
  flexShrink: 0,
  color: 'var(--gray-12)',
  cursor: 'pointer',
  padding: '.2em .3em',
};

const minWidth = 200;
const maxWidth = 600;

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
  const { springAnimation, simpleMode } = useUserSettings();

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

  const sensors = useSensors(useSensor(PointerSensor, {
    activationConstraint: {
      distance: 10,
    },
  }));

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

  // The advanced editor: its right edge drags.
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
        <div className={simpleMode ? undefined : `consistent-scrollbar ${styles['files']}`} style={simpleMode ? { overflowX: 'hidden', overflowY: 'auto' } : undefined}>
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

  if (!simpleMode) {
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

  return (
    <motion.div
      className="no-user-select"
      style={{ width, background: controlsBackground, color: 'var(--gray-12)', borderRight: '1px solid var(--gray-7)', transition: darkModeTransition, display: 'flex', flexDirection: 'column', overflowY: 'hidden', overflowX: 'hidden', resize: 'horizontal' }}
      initial={{ x: -width }}
      animate={{ x: 0 }}
      exit={{ x: -width }}
      transition={springAnimation}
      onDrop={onDrop}
    >
      <div style={{ paddingBottom: '.5em', paddingTop: 0, paddingLeft: '.5em', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '.2em' }}>
        <div style={{ fontSize: '.8em' }}>{t('Batch file list')}{batchFiles.length > 0 && ` (${batchFiles.length})`}</div>
        <div style={{ flexGrow: 1 }} />
        {/* The app's own hints: an icon's title would be an SVG <title>, which Windows shows as its tooltip. */}
        <FaHatWizard role="button" data-tip={`${t('Convert to supported format')}...`} aria-label={t('Convert to supported format')} data-tip-keys={tipKeys?.convert} style={iconStyle} onClick={onBatchConvertToSupportedFormatClick} />
        <SortIcon role="button" data-tip={t('Sort items')} aria-label={t('Sort items')} style={iconStyle} onClick={onSortClick} />
        <AiOutlineMergeCells className={simpleMode ? 'export-animation' : undefined} role="button" data-tip={`${t('Merge/concatenate files')}...`} aria-label={t('Merge/concatenate files')} data-tip-keys={tipKeys?.merge} style={{ ...iconStyle, color: primaryContrastColor, background: primaryColor, borderRadius: '.5em' }} onClick={onMergeFilesClick} />
        <FaTimes role="button" data-tip={t('Close batch')} aria-label={t('Close batch')} data-tip-keys={tipKeys?.close} style={{ ...iconStyle, fontSize: '1.1em', color: 'var(--gray-11)' }} onClick={closeBatch} />
      </div>

      {list}
    </motion.div>
  );
}

export default memo(BatchFilesList);
