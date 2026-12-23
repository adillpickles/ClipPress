import { memo } from 'react';
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react';
import { FaCaretDown } from 'react-icons/fa';
import useTranslation from '../hooks/useTranslation';

import { segmentSpeedPresets } from '../segmentSpeed';
import { formatClipLength } from '../util/clockTime';
import { useShownEdges } from '../hooks/useGlidingSegments';
import type { Glide } from '../hooks/useGlidingSegments';
import styles from './SegmentSpeed.module.css';
import LaneDeleteButton from './LaneDeleteButton';
import { openMenu } from './Menu';

const baseArrowSpacing = 14;

/**
 * The speed band's inset from its clip's edges. It clears TimelineSeg's 10px trim handles, so pressing a selected
 * clip's edge always trims. Every band has it, selected clip or not: pressing a band selects its clip, and the
 * band mustn't then move under the cursor.
 */
const overlayInset = 12;

/**
 * Resolve-style retime header: a slim band along the bottom of the clip block, so showing it doesn't add a lane. The
 * timeline owns the drag because a speed change ripples every lane; this only renders the bar and its menus.
 */
function SegmentRetimeBar({ segId, index, start, end, glide, toLanePercent, speed, committedSpeed, outputDuration, isActive, dragging, onHandleMouseDown, onSelect, onChange, onEdit, onRemove, onHide }: {
  /** The clip it belongs to, by id and by place: the handlers are shared by every band. */
  segId: string,
  index: number,
  /** The clip's edges, and where they're drawn meanwhile when an edit moves them. */
  start: number,
  end: number,
  glide: Glide,
  toLanePercent: (time: number) => number,
  speed: number,
  committedSpeed: number,
  outputDuration: number,
  isActive: boolean,
  dragging: boolean,
  onHandleMouseDown: (id: string, event: ReactMouseEvent<HTMLButtonElement>) => void,
  onSelect: (place: number) => void,
  onChange: (id: string, nextSpeed: number) => void,
  onEdit: (place: number) => void,
  /** Like Resolve: deleting the retime returns the segment to 100% and closes the bar. */
  onRemove: (id: string) => void,
  /** Close the bar but keep the speed. */
  onHide: (id: string) => void,
}) {
  const { t } = useTranslation();
  const shown = useShownEdges(glide, segId, start, end);
  const left = toLanePercent(shown.start);

  /** Under the speed button, or where the strip was right-clicked. */
  const openSpeedMenu = (at: HTMLElement | { x: number, y: number }) => {
    onSelect(index);
    openMenu({ at,
      items: [
        ...segmentSpeedPresets.map((preset) => ({
          label: `${Math.round(preset * 100)}%`,
          type: 'checkbox' as const,
          checked: preset === committedSpeed,
          click: () => onChange(segId, preset),
        })),
        { type: 'separator' as const },
        { label: t('Custom speed…'), click: () => onEdit(index) },
        { type: 'separator' as const },
        { label: t('Remove speed change'), click: () => onRemove(segId) },
        { label: t('Hide speed controls (keep speed)'), click: () => onHide(segId) },
      ] });
  };

  const arrowsStyle = { '--retime-arrow-spacing': `${Math.min(48, Math.max(5, baseArrowSpacing / speed))}px` } as CSSProperties;

  return (
    // Clicks select the segment without seeking; the controls inside are real buttons.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <div
      className={styles['retimeBar']}
      data-tone={speed < 1 ? 'slow' : 'normal'}
      data-active={isActive}
      data-dragging={dragging}
      data-overlay="true"
      style={{
        left: `calc(${left}% + ${overlayInset}px)`,
        // max(): a clip narrower than the insets gets no band rather than a negative width.
        width: `max(0px, calc(${toLanePercent(shown.end) - left}% - ${overlayInset * 2}px))`,
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={() => onSelect(index)}
      // Double-click anywhere on it for the exact speed (resetting is in there, and in its menu).
      onDoubleClick={(event) => {
        event.stopPropagation();
        onEdit(index);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        openSpeedMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className={styles['retimeHeader']}>
        <div className={styles['retimeArrows']} style={arrowsStyle} />
      </div>

      <div className={styles['retimeBody']}>
        <button type="button" className={styles['retimeSpeed']} onClick={(event) => { event.stopPropagation(); openSpeedMenu(event.currentTarget); }} title={t('Change speed')}>
          {Math.round(speed * 100)}%<FaCaretDown size={9} />
        </button>
        <span className={styles['retimeDurationSlot']}>
          <span className={styles['retimeDuration']}>{formatClipLength(outputDuration)}</span>
        </span>
      </div>

      {/* The selected clip's band, like a selected text: its X puts the clip back to 100% (Ctrl+Z brings it back). */}
      {isActive && !dragging && (
        <LaneDeleteButton title={t('Remove speed change (back to 100%)')} onDelete={() => onRemove(segId)} style={{ right: 12 }} className={styles['overlayDelete']} />
      )}

      <button
        type="button"
        className={styles['retimeHandle']}
        onMouseDown={(event) => onHandleMouseDown(segId, event)}
        title={t('Drag to change the speed')}
        aria-label={`${t('Clip speed')} ${Math.round(speed * 100)}%`}
      />
    </div>
  );
}

export default memo(SegmentRetimeBar);
