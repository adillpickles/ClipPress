import type { ComponentProps, SetStateAction, Dispatch, MouseEventHandler, KeyboardEventHandler, SyntheticEvent, PointerEvent as ReactPointerEvent } from 'react';
import { memo, useMemo, useRef, useCallback, useState, useEffect } from 'react';
import { FiCheck, FiEdit2, FiMinus, FiMoreHorizontal, FiPlus, FiTag } from 'react-icons/fi';
import { LuListChecks, LuListOrdered, LuPanelRightClose } from 'react-icons/lu';
import { motion, useReducedMotionConfig } from 'motion/react';
import type { DragEndEvent, DragStartEvent, UniqueIdentifier } from '@dnd-kit/core';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors, DragOverlay } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove, useSortable } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { defaultRangeExtractor, useVirtualizer } from '@tanstack/react-virtual';
import type { Range } from '@tanstack/react-virtual';
import { CSS } from '@dnd-kit/utilities';
import invariant from 'tiny-invariant';
import prettyBytes from 'pretty-bytes';
import useTranslation from './hooks/useTranslation';

import useContextMenu from './hooks/useContextMenu';
import useUserSettings from './hooks/useUserSettings';
import useStableHandlers from './hooks/useStableHandlers';
import { darkModeTransition, getSegBadgeStyle, getSegColorVars } from './colors';
import { useSegColors } from './contexts';
import { getSegmentsTotalDuration, getSegmentTags } from './segments';
import formatClockTime, { formatClipLength } from './util/clockTime';
import { getClipVolumeMenuLabel } from './util/audioGain';
import IconButton from './components/IconButton';
import TagEditor from './components/TagEditor';
import type { ContextMenuTemplate, DefiniteSegmentBase, FormatTimecode, GetFrameCount, InverseCutSegment, SegmentBase, SegmentTags, StateSegment } from './types';
import type { UseSegments } from './hooks/useSegments';
import * as Dialog from './components/Dialog';
import { DialogButton } from './components/Button';
import getSwal from './swal';
import { getSegmentOutputDuration, getSegmentSpeed } from './segmentSpeed';
import getSegmentCardDetails from './segmentCardDetails';
import { openMenu } from './components/Menu';
import type { PickHow } from './clipPicking';
import styles from './SegmentList.module.css';


/** Room (px) kept around the rows for the selected card's glow and the focus rings; see also .rows. */
const listEdgeRoom = 6;

/** The shortcuts of the card menu's items (key strings, as in the key bindings). */
export interface ClipMenuKeys {
  rename?: string | undefined,
  duplicate?: string | undefined,
  remove?: string | undefined,
  /** Advanced mode's footer buttons. */
  add?: string | undefined,
  removeCutpoint?: string | undefined,
  invertSelection?: string | undefined,
}

/** Edits a clip's name in place: Enter or leaving the field saves, Escape cancels. */
function ClipNameInput({ name, placeholder, label, maxLength, onDone }: {
  name: string,
  placeholder: string,
  label: string,
  maxLength: number,
  onDone: (newName: string | undefined) => void,
}) {
  const { t } = useTranslation();
  const { simpleMode } = useUserSettings();
  const [value, setValue] = useState(name);
  const doneRef = useRef(false);

  const finish = useCallback((newName: string | undefined) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onDone(newName);
  }, [onDone]);

  const handleKeyDown = useCallback<KeyboardEventHandler<HTMLInputElement>>((e) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      finish(value.trim());
    } else if (e.key === 'Escape') {
      e.preventDefault();
      finish(undefined);
    }
  }, [finish, value]);

  // Keep clicks and drags in the field from selecting or dragging the clip.
  const stop = useCallback((e: SyntheticEvent) => e.stopPropagation(), []);

  return (
    <input
      // eslint-disable-next-line jsx-a11y/no-autofocus
      autoFocus
      className={styles['clipNameInput']}
      value={value}
      placeholder={placeholder}
      maxLength={maxLength}
      aria-label={label}
      title={simpleMode ? t('Used in the file name when clips are exported as separate files') : t('Used in the file name when segments are exported as separate files')}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={handleKeyDown}
      onBlur={() => finish(value.trim())}
      onFocus={(e) => e.currentTarget.select()}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
    />
  );
}

/** How the panel slides out and in: eased, without a bounce, as the editor resizes with it. */
const panelSlideTransition = { duration: 0.28, ease: [0.3, 0.7, 0.2, 1] } as const;
const panelSlotVariants = {
  // `custom` (from AnimatePresence, when it goes): whether the user hid it; closing a recording just removes it.
  hidden: (animated: boolean) => ({ width: 0, marginLeft: '-0.75rem', transition: animated ? panelSlideTransition : { duration: 0 } }),
};

// eslint-disable-next-line react/display-name
const Segment = memo(({
  seg,
  index,
  isActive,
  picked = false,
  dragging,
  formatTimecode,
  getFrameCount,
  updateSegOrder,
  onClick,
  onRemovePress,
  onRemoveSelected,
  onLabelSelectedSegments,
  onReorderPress,
  onLabelPress,
  selected,
  onSelectSingleSegment,
  onToggleSegmentSelected,
  onDeselectAllSegments,
  onSelectSegmentsByLabel,
  onSelectSegmentsByExpr,
  onSelectAllMarkers,
  onSelectAllSegments,
  onMutateSegmentsByExpr,
  jumpSegStart,
  jumpSegEnd,
  addSegment,
  onEditSegmentTags,
  onExtractSegmentsFramesAsImages,
  onExtractSelectedSegmentsFramesAsImages,
  onInvertSelectedSegments,
  onDuplicateSegmentClick,
  getSegEstimatedSize,
  onEditSpeed, onEditCrop, onEditVolume, noneTicked = false, renaming = false, onStartRename, onFinishRename, maxLabelLength,
  inPickedGroup = false, onRemovePicked, menuKeys,
}: {
  seg: StateSegment | InverseCutSegment,
  index: number,
  isActive?: boolean | undefined,
  /** One of the clips picked for Delete (Ctrl or Shift+click, a selection box). */
  picked?: boolean | undefined,
  /** Picked along with other clips: a right-click keeps them all, and its Remove takes them all, as Delete does. */
  inPickedGroup?: boolean | undefined,
  onRemovePicked: () => void,
  /** The keys the menu's items share with the shortcuts, true once a right-click has selected the card. */
  menuKeys?: ClipMenuKeys | undefined,
  dragging?: boolean | undefined,
  formatTimecode: FormatTimecode,
  getFrameCount: GetFrameCount,
  updateSegOrder: UseSegments['updateSegOrder'],
  onClick: (i: number, how?: PickHow) => void,
  onRemovePress: UseSegments['removeSegment'],
  onRemoveSelected: UseSegments['removeSelectedSegments'],
  onLabelSelectedSegments: UseSegments['labelSelectedSegments'],
  onReorderPress: (i: number) => Promise<void>,
  onLabelPress: UseSegments['labelSegment'],
  selected: boolean | undefined,
  onSelectSingleSegment: UseSegments['selectOnlySegment'],
  onToggleSegmentSelected: UseSegments['toggleSegmentSelected'],
  onDeselectAllSegments: UseSegments['deselectAllSegments'],
  onSelectSegmentsByLabel: UseSegments['selectSegmentsByLabel'],
  onSelectSegmentsByExpr: UseSegments['selectSegmentsByExpr'],
  onSelectAllMarkers: UseSegments['selectAllMarkers'],
  onSelectAllSegments: UseSegments['selectAllSegments'],
  onMutateSegmentsByExpr: UseSegments['mutateSegmentsByExpr'],
  jumpSegStart: (i: number) => void,
  jumpSegEnd: (i: number) => void,
  addSegment: UseSegments['addSegment'],
  onEditSegmentTags: (i: number) => void,
  onExtractSegmentsFramesAsImages: (segments: Pick<SegmentBase, 'start' | 'end'>[]) => Promise<void>,
  onExtractSelectedSegmentsFramesAsImages: () => void,
  onInvertSelectedSegments: UseSegments['invertSelectedSegments'],
  onDuplicateSegmentClick: UseSegments['duplicateSegment'],
  getSegEstimatedSize: UseSegments['getSegEstimatedSize'],
  onEditSpeed: (segmentIndex: number) => void,
  onEditCrop: (segmentIndex: number) => void,
  /** Opens the clip's volume popover at its card (simple mode). */
  onEditVolume?: ((segmentIndex: number, anchor: HTMLElement) => void) | undefined,
  /** No clip is ticked, so the export takes all of them. */
  noneTicked?: boolean,
  /** The list keeps track of which clip is being renamed, so its row stays mounted while scrolled out of view. */
  renaming?: boolean,
  onStartRename: (segId: string) => void,
  /** `newName` is undefined when renaming was cancelled. */
  onFinishRename: (segId: string, newName: string | undefined) => void,
  maxLabelLength: number,
}) => {
  const { invertCutSegments, simpleMode } = useUserSettings();
  const { t } = useTranslation();
  const { getSegColor } = useSegColors();

  const ref = useRef<HTMLDivElement | null>(null);

  // The pencil renames a clip in place (#23).
  const startRenaming = useCallback(() => onStartRename(seg.segId), [onStartRename, seg.segId]);

  const contextMenuTemplate = useMemo<ContextMenuTemplate>(() => {
    if (invertCutSegments) return [];

    const updateOrder = (dir: number) => updateSegOrder(index, index + dir);

    // Simple mode keeps what belongs to a card in the list: speed and crop are the timeline clip's, and the cards are
    // dragged to reorder.
    if (simpleMode) {
      // A right-click selects the card (see onContextMenu), so the keys are true: they act on the selected clip. Picked
      // with others, Remove takes them all (Delete's own action); Rename and Duplicate this one, without a key.
      return [
        { label: t('Rename clip'), keys: inPickedGroup ? undefined : menuKeys?.rename, click: startRenaming },
        { label: t('Duplicate clip'), keys: inPickedGroup ? undefined : menuKeys?.duplicate, click: () => onDuplicateSegmentClick(seg) },
        // Also from the keyboard (the menu key on the card): the timeline's clip blocks can't take focus.
        ...(onEditVolume != null && seg.end != null ? [{ label: getClipVolumeMenuLabel(seg, t), click: () => { if (ref.current != null) onEditVolume(index, ref.current); } }] : []),

        { type: 'separator' },

        { label: t('Include in export'), type: 'checkbox', checked: selected === true, click: () => onToggleSegmentSelected(seg) },
        { label: t('Export only this clip'), click: () => onSelectSingleSegment(seg) },

        { type: 'separator' },

        inPickedGroup
          ? { label: t('Remove the selected clips'), keys: menuKeys?.remove, click: onRemovePicked }
          // The whole clip, as the title bar's Remove clip does; without `true` it only takes off the end and leaves a marker.
          : { label: t('Remove clip'), keys: menuKeys?.remove, click: () => onRemovePress(index, true) },
      ];
    }

    return [
      { label: t('Jump to start time'), click: () => jumpSegStart(index) },
      { label: t('Jump to end time'), click: () => jumpSegEnd(index) },

      { type: 'separator' },

      { label: t('Add segment'), click: addSegment },
      { label: t('Label segment'), click: () => onLabelPress(index) },
      { label: t('Remove segment'), click: () => onRemovePress(index) },
      { label: t('Duplicate segment'), click: () => onDuplicateSegmentClick(seg) },
      { label: t('Change speed…'), enabled: seg.end != null, click: () => onEditSpeed(index) },
      { label: t('Zoom / Crop…'), enabled: seg.end != null, click: () => onEditCrop(index) },

      { type: 'separator' },

      { label: t('Select only this segment'), click: () => onSelectSingleSegment(seg) },
      { label: t('Select all segments'), click: () => onSelectAllSegments() },
      { label: t('Deselect all segments'), click: () => onDeselectAllSegments() },
      { label: t('Select all markers'), click: () => onSelectAllMarkers() },
      { label: t('Select segments by label'), click: () => onSelectSegmentsByLabel() },
      { label: t('Select segments by expression'), click: () => onSelectSegmentsByExpr() },
      { label: t('Invert selected segments'), click: () => onInvertSelectedSegments() },

      { type: 'separator' },

      { label: t('Label selected segments'), click: onLabelSelectedSegments },
      { label: t('Remove selected segments'), click: onRemoveSelected },
      { label: t('Edit segments by expression'), click: () => onMutateSegmentsByExpr() },
      { label: t('Extract frames from selected segments as image files'), click: onExtractSelectedSegmentsFramesAsImages },

      { type: 'separator' },

      { label: t('Change segment order'), click: () => onReorderPress(index) },
      { label: t('Increase segment order'), click: () => updateOrder(1) },
      { label: t('Decrease segment order'), click: () => updateOrder(-1) },

      { type: 'separator' },

      { label: t('Segment tags'), click: () => onEditSegmentTags(index) },
      { label: t('Extract frames as image files'), click: () => onExtractSegmentsFramesAsImages([seg]) },
    ];
  }, [invertCutSegments, simpleMode, startRenaming, inPickedGroup, menuKeys, onRemovePicked, selected, onToggleSegmentSelected, t, addSegment, onLabelSelectedSegments, onRemoveSelected, onExtractSelectedSegmentsFramesAsImages, updateSegOrder, index, jumpSegStart, jumpSegEnd, onLabelPress, onRemovePress, onDuplicateSegmentClick, seg, onSelectSingleSegment, onSelectAllSegments, onDeselectAllSegments, onSelectAllMarkers, onSelectSegmentsByLabel, onSelectSegmentsByExpr, onInvertSelectedSegments, onMutateSegmentsByExpr, onReorderPress, onEditSegmentTags, onExtractSegmentsFramesAsImages, onEditSpeed, onEditCrop, onEditVolume]);

  useContextMenu(ref, contextMenuTemplate);

  const duration = useMemo(() => (seg.end == null ? undefined : getSegmentOutputDuration(seg)), [seg]);
  const estimatedSize = useMemo(() => getSegEstimatedSize(seg), [getSegEstimatedSize, seg]);
  const sizeStr = useMemo(() => (estimatedSize != null ? prettyBytes(estimatedSize, { space: true, maximumFractionDigits: 1, minimumFractionDigits: 0 }) : undefined), [estimatedSize]);

  const timeStr = useMemo(() => (
    simpleMode
      ? (seg.end == null
        ? formatClockTime(seg.start)
        : `${formatClockTime(seg.start)}–${formatClockTime(seg.end)}`)
      : (seg.end == null
        ? formatTimecode({ seconds: seg.start })
        : `${formatTimecode({ seconds: seg.start })} – ${formatTimecode({ seconds: seg.end })}`)
  ), [formatTimecode, seg, simpleMode]);

  // Undefined for a part that's kept between the segments cut away: it has no colour of its own.
  const segColor = useMemo(() => {
    if (invertCutSegments || !('segColorIndex' in seg)) return undefined;
    return getSegColor(seg);
  }, [getSegColor, invertCutSegments, seg]);
  // Same tone and readable digits as the clip's number on the timeline (getSegBadgeStyle).
  const badgeStyle = useMemo(() => (segColor != null ? getSegBadgeStyle(segColor) : undefined), [segColor]);
  // The selected card is outlined and tinted in the clip's own colour (SegmentList.module.css).
  const colorVars = useMemo(() => (segColor != null ? getSegColorVars(segColor) : undefined), [segColor]);

  const onDoubleClick = useCallback(() => {
    if (invertCutSegments) return;
    jumpSegStart(index);
  }, [index, invertCutSegments, jumpSegStart]);

  const onToggleSegmentSelectedClick = useCallback<MouseEventHandler>((e) => {
    e.stopPropagation();
    onToggleSegmentSelected(seg);
  }, [onToggleSegmentSelected, seg]);

  const cursor = invertCutSegments ? undefined : (dragging ? 'grabbing' : 'grab');

  // The simple editor has no tags.
  const tags = useMemo(() => (simpleMode ? [] : Object.entries(getSegmentTags('tags' in seg ? seg : {}))), [seg, simpleMode]);

  const handleSegmentClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    e.currentTarget.blur();
    let how: PickHow = 'one';
    if (e.ctrlKey || e.metaKey) how = 'toggle';
    else if (e.shiftKey) how = 'range';
    if (!invertCutSegments) onClick(index, how);
  }, [index, invertCutSegments, onClick]);

  const handleDraggableClick = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    e.currentTarget.blur();
  }, []);

  const sortable = useSortable({
    id: seg.segId,
    transition: {
      duration: 150,
      easing: 'ease-in-out',
    },
    disabled: invertCutSegments,
  });

  const setRef = useCallback((node: HTMLDivElement | null) => {
    sortable.setNodeRef(node);
    ref.current = node;
  }, [sortable]);

  // The simple editor's "Clips are: Removed" keeps the card it had for the parts that are kept.
  if (simpleMode && invertCutSegments) {
    return (
      <div ref={setRef} role="button" onClick={handleSegmentClick} onDoubleClick={onDoubleClick} className={styles['keptPart']}>
        <div
          // eslint-disable-next-line react/jsx-props-no-spreading
          {...sortable.attributes}
          // eslint-disable-next-line react/jsx-props-no-spreading
          {...sortable.listeners}
          role="button"
          tabIndex={-1}
          className={styles['keptPartTitle']}
          onClick={handleDraggableClick}
        >
          <b className={styles['keptPartNumber']}>{index + 1}</b>
          <span className={styles['keptPartTime']}>{timeStr}</span>
        </div>
        {duration != null && (
          <div className={styles['keptPartDetails']}>
            {formatClipLength(duration)}
            {sizeStr != null && <span> · ~{sizeStr}</span>}
          </div>
        )}
      </div>
    );
  }

  const name = 'name' in seg ? seg.name : '';
  const speed = getSegmentSpeed(seg);
  const speedStr = `${Math.round(speed * 100)}%`;

  const details = getSegmentCardDetails({ seg, simpleMode, timeStr, duration, frameCount: duration != null ? getFrameCount(duration) : undefined, sizeStr, formatTimecode, t });
  const tooltip = [
    ...(name ? [name] : []),
    timeStr,
    ...(duration != null ? [`${t('Length')}: ${simpleMode ? formatClipLength(duration) : t('{{ms}} ms', { ms: Math.round(duration * 1000) })}${speed !== 1 ? ` (${speedStr})` : ''}`] : []),
    ...(sizeStr != null ? [`${t('Size at source quality')}: ~${sizeStr}`] : []),
  ].join('\n');
  const ticked = selected !== false;
  const included = ticked || noneTicked;
  // Which clip a button belongs to, for screen readers: its name, or its number as on the badge.
  const spokenName = name || (simpleMode ? t('Clip {{number}}', { number: index + 1 }) : t('Segment {{number}}', { number: index + 1 }));
  return (
    <div
      ref={setRef}
      // A part that's kept while cutting the segments away can't be selected.
      role={invertCutSegments ? undefined : 'button'}
      // Found by the clip volume popover, to give focus back to this card (App).
      data-clip-card={seg.segId}
      onClick={handleSegmentClick}
      onDoubleClick={onDoubleClick}
      // As in Explorer: the clip right-clicked is the one selected (picked along with others, they all stay).
      onContextMenu={simpleMode && !invertCutSegments && !inPickedGroup ? () => onClick(index) : undefined}
      style={{ ...colorVars, transform: CSS.Transform.toString(sortable.transform), transition: sortable.transition ?? undefined, visibility: sortable.isDragging ? 'hidden' : undefined }}
      className={[styles['clip'], ...(simpleMode ? [] : [styles['clipDetailed']]), ...(picked && !isActive ? [styles['clipPicked']] : []), ...(isActive ? [styles['clipActive']] : []), ...(!included ? [styles['clipExcluded']] : []), ...(dragging ? [styles['clipDragging']] : [])].join(' ')}
      aria-pressed={invertCutSegments ? undefined : picked || isActive}
    >
      <div
        // eslint-disable-next-line react/jsx-props-no-spreading
        {...sortable.attributes}
        // eslint-disable-next-line react/jsx-props-no-spreading
        {...sortable.listeners}
        role="button"
        tabIndex={-1}
        className={styles['clipBody']}
        style={{ cursor }}
        title={tooltip}
        onClick={handleDraggableClick}
      >
        <span className={styles['clipBadge']} style={badgeStyle}>{index + 1}</span>
        <span className={styles['clipText']}>
          {renaming ? (
            <ClipNameInput
              name={name ?? ''}
              placeholder={timeStr}
              label={simpleMode ? t('Clip name') : t('Segment name')}
              maxLength={maxLabelLength}
              onDone={(newName) => onFinishRename(seg.segId, newName)}
            />
          ) : (
            <span className={styles['clipTitleRow']}>
              {/* In advanced mode a double click anywhere on the card goes to the segment's start. */}
              {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
              <span className={[styles['clipTitle'], ...(simpleMode || name ? [] : [styles['clipTitleTime']])].join(' ')} onDoubleClick={simpleMode ? (e) => { e.stopPropagation(); startRenaming(); } : undefined}>{name || timeStr}</span>
              {/* Renames the title, so it sits right after it. Always in the tab order; shown on hover, focus and for the selected clip. */}
              {!invertCutSegments && (
                <button
                  type="button"
                  className={styles['renameButton']}
                  title={simpleMode ? t('Rename clip') : t('Rename segment')}
                  aria-label={t('Rename {{clip}}', { clip: spokenName })}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); startRenaming(); }}
                  onDoubleClick={(e) => e.stopPropagation()}
                >
                  <FiEdit2 aria-hidden />
                </button>
              )}
            </span>
          )}
          {details.map((line) => <span key={line} className={styles['clipDetails']}>{line}</span>)}
          {tags.length > 0 && (
            <span className={styles['clipTags']}>
              {tags.map(([tag, value]) => <span key={tag} className={styles['clipTag']}>{`${tag}: ${value}`}</span>)}
            </span>
          )}
        </span>
      </div>

      {!invertCutSegments && selected != null && (
        <button
          type="button"
          role="checkbox"
          aria-checked={ticked}
          className={[styles['includeToggle'], ...(ticked ? [styles['includeToggleOn']] : [])].join(' ')}
          title={noneTicked
            ? (simpleMode ? t('All clips are exported while none is ticked') : t('All segments are exported while none is ticked'))
            : (ticked ? t('Included in the export') : t('Left out of the export'))}
          aria-label={t('Include {{clip}} in the export', { clip: spokenName })}
          onClick={onToggleSegmentSelectedClick}
        >
          {ticked && <FiCheck aria-hidden />}
        </button>
      )}
    </div>
  );
});

/** Advanced mode's buttons under the segments. Their own component, so trimming a segment redraws only the total beside them. */
// eslint-disable-next-line react/display-name
const FooterButtons = memo(({ menuKeys, currentSegIndex, count, invertCutSegments, addSegment, removeSegment, onReorderSegs, onLabelSegment, onInvertSelectedSegments }: {
  menuKeys: ComponentProps<typeof Segment>['menuKeys'],
  currentSegIndex: number,
  count: number,
  invertCutSegments: boolean,
  addSegment: () => void,
  removeSegment: (index: number) => void,
  onReorderSegs: (index: number) => void,
  onLabelSegment: (index: number) => void,
  onInvertSelectedSegments: () => void,
}) => {
  const { t } = useTranslation();
  return (
    <div className={styles['footerButtons']}>
      <IconButton title={t('Add segment')} tipKeys={menuKeys?.add} onClick={() => addSegment()}>
        <FiPlus aria-hidden />
      </IconButton>
      <IconButton title={t('Remove cutpoint from segment {{segmentNumber}}', { segmentNumber: currentSegIndex + 1 })} tipKeys={menuKeys?.removeCutpoint} disabled={count === 0} onClick={() => removeSegment(currentSegIndex)}>
        <FiMinus aria-hidden />
      </IconButton>
      {!invertCutSegments && (
        <>
          <IconButton title={t('Change segment order')} disabled={count < 2} onClick={() => onReorderSegs(currentSegIndex)}>
            <LuListOrdered aria-hidden />
          </IconButton>
          <IconButton title={t('Label segment')} tipKeys={menuKeys?.rename} disabled={count === 0} onClick={() => onLabelSegment(currentSegIndex)}>
            <FiTag aria-hidden />
          </IconButton>
          <IconButton title={t('Invert segment selection')} tipKeys={menuKeys?.invertSelection} disabled={count === 0} onClick={() => onInvertSelectedSegments()}>
            <LuListChecks aria-hidden />
          </IconButton>
        </>
      )}
    </div>
  );
});

// One object for every render: dnd-kit remembers its sensors by it, and with new ones each time every card would render
// whenever the list does.
const dragSensorOptions = { activationConstraint: { distance: 10 } };

function SegmentList({
  filePath,
  width,
  fileDuration,
  formatTimecode,
  cutSegments,
  inverseCutSegments,
  getFrameCount,
  onSegClick,
  currentSegIndex,
  updateSegOrder,
  updateSegOrders,
  addSegment,
  removeSegment,
  onRemoveSelected,
  onLabelSegment,
  toggleSegmentsList,
  selectedSegments,
  onSelectSingleSegment,
  onToggleSegmentSelected,
  onDeselectAllSegments,
  onSelectAllSegments,
  onSelectSegmentsByLabel,
  onSelectSegmentsByExpr,
  onMutateSegmentsByExpr,
  onSelectAllMarkers,
  onExtractSegmentsFramesAsImages,
  onExtractSelectedSegmentsFramesAsImages,
  onLabelSelectedSegments,
  onInvertSelectedSegments,
  onDuplicateSegmentClick,
  jumpSegStart,
  jumpSegEnd,
  updateSegAtIndex,
  editingSegmentTags,
  editingSegmentTagsSegmentIndex,
  setEditingSegmentTags,
  setEditingSegmentTagsSegmentIndex,
  onEditSegmentTags,
  getSegEstimatedSize,
  onEditSpeed, onEditCrop, onEditVolume, maxLabelLength,
  renamingSegId, setRenamingSegId,
  pickedClipIds, onPickClipsInBox, onStartOver, animated, onRemovePicked, menuKeys, togglePanelKeys,
}: {
  width: number,
  /** Delete's own action: the picked clips, otherwise the selected one. */
  onRemovePicked: () => void,
  menuKeys?: ClipMenuKeys | undefined,
  /** The shortcut that shows and hides this panel, for its hint. */
  togglePanelKeys?: string | undefined,
  /** The open recording. */
  filePath: string,
  /** Shown or hidden by the user (not by opening a recording): it slides, and the editor widens or narrows with it. */
  animated: boolean,
  fileDuration: number | undefined,
  formatTimecode: FormatTimecode,
  cutSegments: StateSegment[],
  inverseCutSegments: InverseCutSegment[],
  getFrameCount: GetFrameCount,
  onSegClick: (index: number, how?: PickHow) => void,
  currentSegIndex: number,
  updateSegOrder: UseSegments['updateSegOrder'],
  updateSegOrders: UseSegments['updateSegOrders'],
  addSegment: UseSegments['addSegment'],
  removeSegment: UseSegments['removeSegment'],
  onRemoveSelected: UseSegments['removeSelectedSegments'],
  onLabelSegment: UseSegments['labelSegment'],
  toggleSegmentsList: () => void,
  selectedSegments: DefiniteSegmentBase[],
  onSelectSingleSegment: UseSegments['selectOnlySegment'],
  onToggleSegmentSelected: UseSegments['toggleSegmentSelected'],
  onDeselectAllSegments: UseSegments['deselectAllSegments'],
  onSelectAllSegments: UseSegments['selectAllSegments'],
  onSelectSegmentsByLabel: UseSegments['selectSegmentsByLabel'],
  onSelectSegmentsByExpr: UseSegments['selectSegmentsByExpr'],
  onSelectAllMarkers: UseSegments['selectAllMarkers'],
  onMutateSegmentsByExpr: UseSegments['mutateSegmentsByExpr'],
  onExtractSegmentsFramesAsImages: (segments: Pick<SegmentBase, 'start' | 'end'>[]) => Promise<void>,
  onExtractSelectedSegmentsFramesAsImages: () => void,
  onLabelSelectedSegments: UseSegments['labelSelectedSegments'],
  onInvertSelectedSegments: UseSegments['invertSelectedSegments'],
  onDuplicateSegmentClick: UseSegments['duplicateSegment'],
  jumpSegStart: (index: number) => void,
  jumpSegEnd: (index: number) => void,
  updateSegAtIndex: UseSegments['updateSegAtIndex'],
  editingSegmentTags: SegmentTags | undefined,
  editingSegmentTagsSegmentIndex: number | undefined,
  setEditingSegmentTags: Dispatch<SetStateAction<SegmentTags | undefined>>,
  setEditingSegmentTagsSegmentIndex: Dispatch<SetStateAction<number | undefined>>,
  onEditSegmentTags: (index: number) => void,
  getSegEstimatedSize: UseSegments['getSegEstimatedSize'],
  onEditSpeed: (segmentIndex: number) => void,
  onEditCrop: (segmentIndex: number) => void,
  /** Opens the clip's volume popover at its card (simple mode). */
  onEditVolume?: ((segmentIndex: number, anchor: HTMLElement) => void) | undefined,
  maxLabelLength: number,
  /** The clip whose name is being edited in place. Held by the app, so "Rename clip…" in the menu can start it too. */
  renamingSegId: string | undefined,
  setRenamingSegId: Dispatch<SetStateAction<string | undefined>>,
  /** The clips picked for Delete, beside the selected one. */
  pickedClipIds: readonly string[],
  /** A selection box touched these clips (added to `before`, what was picked when it started, with Ctrl). */
  onPickClipsInBox: (touched: readonly string[], additive: boolean, before: readonly string[]) => void,
  onStartOver: () => void,
}) {
  const { t } = useTranslation();

  // Looked up by id, since a clip's position can change while its name is being edited.
  const onFinishRename = useCallback((segId: string, newName: string | undefined) => {
    setRenamingSegId((current) => (current === segId ? undefined : current));
    if (newName == null) return;
    const index = cutSegments.findIndex((seg) => seg.segId === segId);
    const existing = cutSegments[index];
    if (existing != null && newName !== (existing.name ?? '')) updateSegAtIndex(index, { name: newName });
  }, [cutSegments, setRenamingSegId, updateSegAtIndex]);
  const [draggingId, setDraggingId] = useState<UniqueIdentifier | undefined>();

  const { invertCutSegments, simpleMode } = useUserSettings();
  const reducedMotion = useReducedMotionConfig();

  const segmentsTotal = useMemo(() => getSegmentsTotalDuration(
    selectedSegments.length > 0 ? selectedSegments : cutSegments.filter((segment) => segment.initial),
    fileDuration,
  ), [selectedSegments, cutSegments, fileDuration]);

  const segmentsOrInverse: (InverseCutSegment | StateSegment)[] = invertCutSegments ? inverseCutSegments : cutSegments;
  // With no clip ticked, the export falls back to all of them (useSegments).
  const noneTicked = !invertCutSegments && cutSegments.some((seg) => seg.end != null) && cutSegments.every((seg) => seg.end == null || !seg.selected);
  // Counted from the clips themselves: `selectedSegments` leaves out the whole-file clip a new file starts with,
  // which would read "0 of 1" while that clip is ticked. Markers aren't clips, so they don't count either.
  const { clipCount, tickedCount } = useMemo(() => {
    const clips = cutSegments.filter((seg) => seg.end != null);
    return { clipCount: clips.length, tickedCount: clips.filter((seg) => seg.selected).length };
  }, [cutSegments]);

  const sortableList = useMemo(() => segmentsOrInverse.map((seg) => ({ id: seg.segId, seg })), [segmentsOrInverse]);
  // The list's sort context takes a new value with every new array, and every card with it: only when the ids change.
  const sortableIdsKey = sortableList.map((item) => item.id).join(' ');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sortableIds = useMemo(() => sortableList.map((item) => item.id), [sortableIdsKey]);

  const renamingIndex = renamingSegId != null ? sortableList.findIndex((item) => item.id === renamingSegId) : -1;

  // The clip went away (removed, file closed), so don't bring it back mid-rename if an undo restores it.
  useEffect(() => {
    if (renamingSegId != null && renamingIndex === -1) setRenamingSegId(undefined);
  }, [renamingIndex, renamingSegId, setRenamingSegId]);

  // Keep the row being renamed rendered when it scrolls out of view, so what was typed isn't lost.
  const rangeExtractor = useCallback((range: Range) => {
    const indexes = defaultRangeExtractor(range);
    if (renamingIndex === -1 || indexes.includes(renamingIndex)) return indexes;
    return [...indexes, renamingIndex].sort((a, b) => a - b);
  }, [renamingIndex]);

  function getHeader() {
    if (segmentsOrInverse.length === 0) {
      // "Clips are: Removed" with nothing to export: they cover everything, or they overlap (which this mode can't cut).
      if (invertCutSegments && simpleMode) return t('Nothing is left to export: the clips cover all of it, or overlap.');
      if (invertCutSegments) return t('Nothing is left to export: the segments cover all of it, or overlap. Make room between them, combine the overlapping ones, or choose Keep.');
      return simpleMode ? t('Press I to start a clip and O to end it, or right-click the timeline.') : t('Set a start and end point to create your first segment.');
    }

    if (segmentsOrInverse.every((s) => s.end == null)) {
      return t('{{count}} markers', { count: segmentsOrInverse.length });
    }
    if (noneTicked) {
      return simpleMode ? t('None ticked, so all clips are exported') : t('None ticked, so all segments are exported');
    }
    if (!invertCutSegments && tickedCount < clipCount) {
      return t('{{selected}} of {{count}} in the export', { selected: tickedCount, count: clipCount });
    }
    const count = invertCutSegments ? segmentsOrInverse.length : clipCount;
    if (simpleMode) return t('{{count}} clips', { count });
    // The parts between the segments, which are kept.
    if (invertCutSegments) return t('{{count}} parts kept', { count, defaultValue_one: '{{count}} part kept', defaultValue_other: '{{count}} parts kept' });
    return t('{{count}} segments', { count, defaultValue_one: '{{count}} segment', defaultValue_other: '{{count}} segments' });
  }

  const onReorderSegs = useCallback(async (index: number) => {
    if (cutSegments.length < 2) return;
    const { value } = await getSwal().Swal.fire({
      title: t('Move segment {{num}}', { num: index + 1 }),
      text: t('Its new place, from 1 to {{n}}', { n: cutSegments.length }),
      input: 'text',
      inputValue: index + 1,
      showCancelButton: true,
      confirmButtonText: t('Move'),
      inputValidator: (v) => {
        const parsed = parseInt(v, 10);
        return Number.isNaN(parsed) || parsed > cutSegments.length || parsed < 1 ? t('Type a number from 1 to {{n}}', { n: cutSegments.length }) : undefined;
      },
    });

    if (value) {
      const newOrder = parseInt(value, 10);
      updateSegOrder(index, newOrder - 1);
    }
  }, [cutSegments.length, t, updateSegOrder]);

  const [editingTag, setEditingTag] = useState<string>();

  const onTagsChange = useCallback((keyValues: Record<string, string>) => setEditingSegmentTags((existingTags) => ({
    ...existingTags,
    ...keyValues,
  })), [setEditingSegmentTags]);

  const onTagReset = useCallback((tag: string) => setEditingSegmentTags((tags) => {
    invariant(tags != null);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { [tag]: _deleted, ...rest } = tags;
    return rest;
  }), [setEditingSegmentTags]);

  const onSegmentTagsCloseComplete = useCallback(() => {
    setEditingSegmentTagsSegmentIndex(undefined);
    setEditingSegmentTags(undefined);
  }, [setEditingSegmentTags, setEditingSegmentTagsSegmentIndex]);

  const onSegmentTagsConfirm = useCallback(() => {
    invariant(editingSegmentTagsSegmentIndex != null);
    updateSegAtIndex(editingSegmentTagsSegmentIndex, { tags: editingSegmentTags });
    onSegmentTagsCloseComplete();
  }, [editingSegmentTags, editingSegmentTagsSegmentIndex, onSegmentTagsCloseComplete, updateSegAtIndex]);

  const scrollerRef = useRef<HTMLDivElement>(null);

  const sensors = useSensors(useSensor(PointerSensor, dragSensorOptions));

  const rowVirtualizer = useVirtualizer({
    count: sortableList.length,
    gap: 4,
    getScrollElement: () => scrollerRef.current,
    estimateSize: () => (simpleMode ? 52 : 84), // measured afterwards; only the first layout uses this
    overscan: 5,
    getItemKey: (index) => sortableList[index]!.id,
    rangeExtractor,
    // Room above the first row and below the last for the selected card's glow and focus rings, also when
    // scrolling to a clip.
    paddingStart: listEdgeRoom,
    paddingEnd: listEdgeRoom,
    scrollPaddingStart: listEdgeRoom,
    scrollPaddingEnd: listEdgeRoom,
  });

  // A selection box, dragged from empty room in the list (a card drags to reorder): it picks the clips it touches, live,
  // added to those already picked with Ctrl. In the list's own coordinates, so it scrolls with it.
  const rowsRef = useRef<HTMLDivElement>(null);
  const boxStartRef = useRef<{ x: number, y: number, additive: boolean, before: readonly string[], moved: boolean }>();
  const [selectionBox, setSelectionBox] = useState<{ left: number, top: number, width: number, height: number }>();
  const canPick = simpleMode && !invertCutSegments;
  const toListPoint = (scroller: HTMLElement, e: { clientX: number, clientY: number }) => {
    const rect = scroller.getBoundingClientRect();
    return { x: e.clientX - rect.left + scroller.scrollLeft, y: e.clientY - rect.top + scroller.scrollTop };
  };
  const onListPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const scroller = scrollerRef.current;
    if (!canPick || e.button !== 0 || scroller == null || (e.target !== scroller && e.target !== rowsRef.current)) return;
    // Not on the scroll bar.
    if (e.clientX >= scroller.getBoundingClientRect().left + scroller.clientWidth) return;
    // A click here ends a rename like a click anywhere else (keeping the text from being selected also keeps focus).
    const { activeElement } = document;
    if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) activeElement.blur();
    e.preventDefault();
    scroller.setPointerCapture(e.pointerId);
    boxStartRef.current = { ...toListPoint(scroller, e), additive: e.ctrlKey || e.metaKey, before: pickedClipIds, moved: false };
  };
  const onListPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = boxStartRef.current;
    const scroller = scrollerRef.current;
    if (start == null || scroller == null) return;
    // Near the top or bottom: the list scrolls on.
    const rect = scroller.getBoundingClientRect();
    if (e.clientY < rect.top + 20) scroller.scrollTop -= 12;
    else if (e.clientY > rect.bottom - 20) scroller.scrollTop += 12;
    const point = toListPoint(scroller, e);
    if (!start.moved && Math.hypot(point.x - start.x, point.y - start.y) < 4) return;
    start.moved = true;
    const top = Math.min(start.y, point.y);
    const bottom = Math.max(start.y, point.y);
    setSelectionBox({ left: Math.min(start.x, point.x), top, width: Math.abs(point.x - start.x), height: bottom - top });
    // Rows sit in the list at their measured places (below the rows' own offset), shown or not.
    const rowsTop = rowsRef.current?.offsetTop ?? 0;
    const touched = rowVirtualizer.measurementsCache
      .filter((row) => rowsTop + row.end > top && rowsTop + row.start < bottom)
      .flatMap((row) => (sortableList[row.index] != null ? [sortableList[row.index]!.id] : []));
    onPickClipsInBox(touched, start.additive, start.before);
  };
  const onListPointerUp = () => {
    const start = boxStartRef.current;
    if (start == null) return;
    boxStartRef.current = undefined;
    setSelectionBox(undefined);
    // A click on empty room, as on a desktop: nothing picked any more (with Ctrl, as it was).
    if (!start.moved && !start.additive) onPickClipsInBox([], false, []);
  };

  useEffect(() => {
    if (invertCutSegments) return;
    rowVirtualizer.scrollToIndex(currentSegIndex, { behavior: 'smooth', align: 'auto' });
  }, [currentSegIndex, invertCutSegments, rowVirtualizer]);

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
      updateSegOrders(newList.map((item) => item.id));
    }
  };

  const draggingSeg = useMemo(() => sortableList.find((s) => s.id === draggingId), [sortableList, draggingId]);

  // The cards' handlers stay the same between edits (most change with the clips), so an edit re-draws only its card.
  const cardHandlers = useStableHandlers({
    onRemovePicked, onSegClick, addSegment, onRemoveSelected, removeSegment, onReorderSegs, onLabelSegment, jumpSegStart, jumpSegEnd, updateSegOrder, onSelectSingleSegment, onToggleSegmentSelected, onDeselectAllSegments, onSelectAllSegments, onEditSegmentTags, onSelectSegmentsByLabel, onSelectSegmentsByExpr, onMutateSegmentsByExpr, onExtractSegmentsFramesAsImages, onExtractSelectedSegmentsFramesAsImages, onLabelSelectedSegments, onSelectAllMarkers, onInvertSelectedSegments, onDuplicateSegmentClick, onEditSpeed, onEditCrop, onEditVolume, onFinishRename,
  });

  function renderFooter() {
    return (
      <>
        {!simpleMode && (
          <FooterButtons
            menuKeys={menuKeys}
            currentSegIndex={currentSegIndex}
            count={cutSegments.length}
            invertCutSegments={invertCutSegments}
            addSegment={cardHandlers.addSegment}
            removeSegment={cardHandlers.removeSegment}
            onReorderSegs={cardHandlers.onReorderSegs}
            onLabelSegment={cardHandlers.onLabelSegment}
            onInvertSelectedSegments={cardHandlers.onInvertSelectedSegments}
          />
        )}

        <div className={styles['footer']}>
          <div className={styles['footerLabel']}>{simpleMode ? t('Export length') : t('Segments total')}</div>
          <div className={styles['footerValue']}>{simpleMode ? formatClipLength(segmentsTotal) : formatTimecode({ seconds: segmentsTotal })}</div>
        </div>
      </>
    );
  }

  function renderSegment({ seg, index, selected, isActive, dragging }: {
    seg: StateSegment | InverseCutSegment,
    index: number,
    selected?: boolean,
    isActive?: boolean,
    dragging?: boolean,
  }) {
    return (
      <Segment
        seg={seg}
        index={index}
        isActive={isActive}
        picked={pickedClipIds.includes(seg.segId)}
        inPickedGroup={pickedClipIds.length > 1 && pickedClipIds.includes(seg.segId)}
        onRemovePicked={cardHandlers.onRemovePicked}
        menuKeys={menuKeys}
        dragging={dragging}
        selected={selected}
        onClick={cardHandlers.onSegClick}
        addSegment={cardHandlers.addSegment}
        onRemoveSelected={cardHandlers.onRemoveSelected}
        onRemovePress={cardHandlers.removeSegment}
        onReorderPress={cardHandlers.onReorderSegs}
        onLabelPress={cardHandlers.onLabelSegment}
        jumpSegStart={cardHandlers.jumpSegStart}
        jumpSegEnd={cardHandlers.jumpSegEnd}
        updateSegOrder={cardHandlers.updateSegOrder}
        getFrameCount={getFrameCount}
        formatTimecode={formatTimecode}
        onSelectSingleSegment={cardHandlers.onSelectSingleSegment}
        onToggleSegmentSelected={cardHandlers.onToggleSegmentSelected}
        onDeselectAllSegments={cardHandlers.onDeselectAllSegments}
        onSelectAllSegments={cardHandlers.onSelectAllSegments}
        onEditSegmentTags={cardHandlers.onEditSegmentTags}
        onSelectSegmentsByLabel={cardHandlers.onSelectSegmentsByLabel}
        onSelectSegmentsByExpr={cardHandlers.onSelectSegmentsByExpr}
        onMutateSegmentsByExpr={cardHandlers.onMutateSegmentsByExpr}
        onExtractSegmentsFramesAsImages={cardHandlers.onExtractSegmentsFramesAsImages}
        onExtractSelectedSegmentsFramesAsImages={cardHandlers.onExtractSelectedSegmentsFramesAsImages}
        onLabelSelectedSegments={cardHandlers.onLabelSelectedSegments}
        onSelectAllMarkers={cardHandlers.onSelectAllMarkers}
        onInvertSelectedSegments={cardHandlers.onInvertSelectedSegments}
        onDuplicateSegmentClick={cardHandlers.onDuplicateSegmentClick}
        getSegEstimatedSize={getSegEstimatedSize}
        onEditSpeed={cardHandlers.onEditSpeed}
        onEditCrop={cardHandlers.onEditCrop}
        onEditVolume={cardHandlers.onEditVolume}
        noneTicked={noneTicked}
        renaming={!dragging && seg.segId === renamingSegId}
        onStartRename={setRenamingSegId}
        onFinishRename={cardHandlers.onFinishRename}
        maxLabelLength={maxLabelLength}
      />
    );
  }

  return (
    <>
      <Dialog.Root open={editingSegmentTagsSegmentIndex != null} onOpenChange={(open) => !open && onSegmentTagsCloseComplete()}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content style={{ width: '40em' }} aria-describedby={undefined}>
            <Dialog.Title>{t('Edit segment tags')}</Dialog.Title>

            <TagEditor customTags={editingSegmentTags} editingTag={editingTag} setEditingTag={setEditingTag} onTagsChange={onTagsChange} onTagReset={onTagReset} addTagTitle={t('Add segment tag')} />

            <Dialog.ButtonRow>
              <DialogButton onClick={onSegmentTagsConfirm} disabled={editingTag != null} primary>{t('Save')}</DialogButton>
            </Dialog.ButtonRow>

            <Dialog.CloseButton />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* The slot's width goes to nothing (and the gap before it with it), so the preview and the timeline widen as
          the panel slides off to the right, in step; the panel inside keeps its width and is cut off at the edge. */}
      <motion.div
        className={styles['panelSlot']}
        custom={animated}
        variants={panelSlotVariants}
        initial={animated ? 'hidden' : false}
        animate={{ width, marginLeft: '0rem', transition: reducedMotion ? { duration: 0 } : panelSlideTransition }}
        exit="hidden"
      >
        {/* A new recording starts the list afresh (scrolled to the top); the slot itself stays, so the layout doesn't jump. */}
        <div key={filePath} className={styles['panel']} style={{ width, transition: darkModeTransition }}>
          <div className={`no-user-select ${styles['header']}`}>
            <div style={{ minWidth: 0 }}>
              <div className={styles['headerTitle']}>{simpleMode ? t('Clips') : t('Segments')}</div>
              <div className={styles['headerSubtitle']}>{getHeader()}</div>
            </div>

            <div className={styles['headerActions']}>
              <button
                type="button"
                className={styles['headerClose']}
                title={t('More')}
                aria-haspopup="menu"
                onClick={(e) => openMenu({
                  at: e.currentTarget,
                  keyboard: e.detail === 0,
                  items: [
                    { label: simpleMode ? t('Include all clips') : t('Select all segments'), click: () => onSelectAllSegments() },
                    { type: 'separator' },
                    // Asked in place (Ctrl+Z, and a backup copy of the saved edits, still bring it all back).
                    { label: t('Start over'), confirm: t('Really start over?'), danger: true, click: onStartOver },
                  ],
                })}
              >
                <FiMoreHorizontal aria-hidden />
              </button>
              {/* It moves off to the right: the tab at the window's edge brings it back. */}
              <button type="button" className={styles['headerClose']} title={simpleMode ? t('Hide the clips panel') : t('Hide the segments panel')} data-tip-keys={togglePanelKeys} onClick={toggleSegmentsList}>
                <LuPanelRightClose aria-hidden />
              </button>
            </div>
          </div>

          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd} onDragStart={handleDragStart} modifiers={[restrictToVerticalAxis]}>
            <SortableContext items={sortableIds} strategy={verticalListSortingStrategy}>
              {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
              <div
                ref={scrollerRef}
                className={`consistent-scrollbar ${styles['scroller']}`}
                onPointerDown={onListPointerDown}
                onPointerMove={onListPointerMove}
                onPointerUp={onListPointerUp}
                onPointerCancel={onListPointerUp}
              >
                {selectionBox != null && <div className={styles['selectionBox']} style={selectionBox} aria-hidden />}
                <div ref={rowsRef} className={styles['rows']} style={{ height: rowVirtualizer.getTotalSize() }}>
                  {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                    const { id, seg } = sortableList[virtualRow.index]!;
                    const selected = 'selected' in seg ? seg.selected : true;
                    const isActive = !invertCutSegments && currentSegIndex === virtualRow.index;

                    return (
                      <div
                        key={id}
                        data-index={virtualRow.index}
                        ref={rowVirtualizer.measureElement}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          transform: `translateY(${virtualRow.start}px)`,
                        }}
                      >
                        {renderSegment({ seg, index: virtualRow.index, selected, isActive })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </SortableContext>

            <DragOverlay>
              {draggingSeg ? renderSegment({ seg: draggingSeg.seg, index: sortableList.indexOf(draggingSeg), dragging: true }) : null}
            </DragOverlay>
          </DndContext>

          {renderFooter()}
        </div>
      </motion.div>
    </>
  );
}

export default memo(SegmentList);
