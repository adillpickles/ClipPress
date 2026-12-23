import type { CSSProperties, MutableRefObject, PointerEvent as ReactPointerEvent, ReactNode, WheelEvent as ReactWheelEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import { FiChevronDown, FiSearch, FiZoomIn, FiZoomOut } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import type { CropCorner, CropShape, SegmentCrop } from '../segmentCrop';
import { cropZoomSliderSteps, cropZoomToSlider, getCropShapeAspect, getCropZoom, getFullCrop, getSegmentCropPixels, isSameSegmentCrop, minCropSize, moveSegmentCrop, resizeSegmentCrop, sliderToCropZoom, stepCropZoom, zoomSegmentCrop } from '../segmentCrop';
import { getRotatedVideoDimensions } from '../textOverlays';
import styles from './SegmentCrop.module.css';

const maxZoom = 1 / minCropSize;
/** Wheel zooming commits once the wheel goes quiet, so a scroll is one undo step. */
const wheelCommitDelayMs = 350;

const corners: CropCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

/** "16:9", "4:3": a recording's shape as people name it, else to two decimals. */
function formatAspect(width: number, height: number) {
  const aspect = width / height;
  const named = [[16, 9], [4, 3], [21, 9], [3, 2], [16, 10], [1, 1], [9, 16], [3, 4]].find(([w, h]) => Math.abs(aspect - w! / h!) < 0.01);
  return named != null ? `${named[0]}:${named[1]}` : `${aspect.toFixed(2)}:1`;
}

/** In a frame narrower than this, the toolbar would lie over the bottom corners: it sits a little higher then. */
const toolbarClearWidth = 760;

/** A small outline of a shape, for its menu entry. */
function ShapeGlyph({ aspect }: { aspect: number }) {
  const size = 14;
  const width = aspect >= 1 ? size : Math.max(6, size * aspect);
  const height = aspect >= 1 ? Math.max(6, size / aspect) : size;
  return <span className={styles['shapeGlyph']} style={{ width, height }} aria-hidden />;
}

/**
 * Shows each segment's crop in the preview and, while editing, the crop frame: a white frame with corner brackets
 * (as in the Photos app and phone editors), a faint thirds grid, a small chip with the clip and the size, and one
 * compact toolbar over the video. The frame is the exported picture and stays where the preview is: zooming scales
 * the picture under it, dragging moves the picture, a corner crops in from its side, and what's outside shows dimmed
 * around it. So the texts (drawn on the exported picture) never move while cropping, and the picture keeps its size
 * when editing starts.
 */
export default function SegmentCropPreview({ children, frameContent, videoWidth, videoHeight, rotation, crop, editing, clipLabel, onChange, onDone, doneKeys, finishRef, keysBlocked = false, shape = 'original', shapeOptions = [], onShapeChange, onMagnify }: {
  children: ReactNode,
  /** Drawn in the crop frame while editing, under its handles (the texts, which the export puts on the cropped picture). */
  frameContent?: ReactNode,
  videoWidth: number,
  videoHeight: number,
  rotation: number | undefined,
  crop: SegmentCrop,
  editing: boolean,
  /** The clip being cropped, named in the frame's chip: a crop is per clip, not for the whole export. */
  clipLabel?: string | undefined,
  onChange: (nextCrop: SegmentCrop) => void,
  onDone: () => void,
  /** Zoom / crop's own shortcut, which also finishes: shown in Done's hint. */
  doneKeys?: string | undefined,
  /** Set while editing: finishes like Done (a zoom still settling is kept), for the shortcut that closes it. */
  finishRef?: MutableRefObject<(() => void) | undefined> | undefined,
  /** A dialog or sheet is open over it: its Escape and Enter are that dialog's. */
  keysBlocked?: boolean,
  /** The export's shape, for the whole video (the crop already has its ratio), and the ones to offer. */
  shape?: CropShape,
  shapeOptions?: readonly CropShape[],
  onShapeChange?: ((nextShape: CropShape) => void) | undefined,
  /** Magnify (Beta 7): closes Zoom / Crop and enlarges a part of the picture for a stretch of time. */
  onMagnify?: (() => void) | undefined,
}) {
  const { t } = useTranslation();
  const [shapeMenuWanted, setShapeMenuOpen] = useState(false);
  // Only while editing: Done (or Escape) closes it with the bar.
  const shapeMenuOpen = shapeMenuWanted && editing;
  const wrapperRef = useRef<HTMLDivElement>(null);
  const keysBlockedRef = useRef(keysBlocked);
  const shapeMenuOpenRef = useRef(shapeMenuOpen);
  useEffect(() => {
    keysBlockedRef.current = keysBlocked;
    shapeMenuOpenRef.current = shapeMenuOpen;
  }, [keysBlocked, shapeMenuOpen]);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<SegmentCrop>();
  const draftRef = useRef<SegmentCrop>();
  const interactionRef = useRef<{ corner?: CropCorner, crop: SegmentCrop, x: number, y: number, pointerId: number }>();
  const [dragging, setDragging] = useState(false);
  const wheelTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const currentCrop = draft ?? crop;

  const setCropDraft = (next: SegmentCrop | undefined) => {
    draftRef.current = next;
    setDraft(next);
  };
  const cancelGesture = () => {
    clearTimeout(wheelTimerRef.current);
    setCropDraft(undefined);
    interactionRef.current = undefined;
    setDragging(false);
  };
  /**
   * Commits a pending wheel or slider zoom as its own undo step, before anything else edits the
   * crop. Returns the crop the next edit should build on. Never touches a pointer gesture.
   */
  const settleZoom = () => {
    clearTimeout(wheelTimerRef.current);
    const pending = interactionRef.current == null ? draftRef.current : undefined;
    if (pending == null) return draftRef.current ?? crop;
    setCropDraft(undefined);
    onChange(pending);
    return pending;
  };

  const lastCropRef = useRef(crop);
  useEffect(() => {
    const previousCrop = lastCropRef.current;
    lastCropRef.current = crop;
    // Leaving the editor, undo, project loading and segment switches cancel an unfinished
    // gesture. Re-renders that keep the crop, and the zoom a drag committed as it began, do not.
    const interaction = interactionRef.current;
    if (editing && (isSameSegmentCrop(previousCrop, crop) || (interaction != null && isSameSegmentCrop(interaction.crop, crop)))) return;
    clearTimeout(wheelTimerRef.current);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(undefined);
    draftRef.current = undefined;
    interactionRef.current = undefined;
    setDragging(false);
  }, [crop, editing]);

  useEffect(() => {
    const element = wrapperRef.current;
    if (element == null) return undefined;
    const updateSize = () => setSize({ width: element.clientWidth, height: element.clientHeight });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!editing) return undefined;
    const move = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      const surface = surfaceRef.current;
      if (interaction == null || surface == null || event.pointerId !== interaction.pointerId) return;
      const rect = surface.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // The frame shows the crop at the preview's size: a pointer move is that much smaller on the whole picture. A
      // drag moves the picture with the pointer (the crop the other way); a corner crops in from its side.
      const { crop: start } = interaction;
      const deltaX = ((event.clientX - interaction.x) / rect.width) * start.width;
      const deltaY = ((event.clientY - interaction.y) / rect.height) * start.height;
      const next = interaction.corner != null
        ? resizeSegmentCrop(start, interaction.corner, deltaX, deltaY)
        : moveSegmentCrop(start, -deltaX, -deltaY);
      draftRef.current = next;
      setDraft(next);
    };
    const end = (event: PointerEvent) => {
      const interaction = interactionRef.current;
      if (interaction == null || event.pointerId !== interaction.pointerId) return;
      // A press without movement is not an edit.
      if (draftRef.current != null && !isSameSegmentCrop(draftRef.current, interaction.crop)) onChange(draftRef.current);
      draftRef.current = undefined;
      setDraft(undefined);
      interactionRef.current = undefined;
      setDragging(false);
    };
    const cancel = () => {
      clearTimeout(wheelTimerRef.current);
      draftRef.current = undefined;
      setDraft(undefined);
      interactionRef.current = undefined;
      setDragging(false);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (keysBlockedRef.current || (event.key !== 'Escape' && event.key !== 'Enter')) return;
      // A focused field, or a menu or dialog open over it, keeps its own Enter and Escape.
      const { target } = event;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (target instanceof Element && target.closest('[role="dialog"], [role="menu"], [role="listbox"]') != null) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        // The shape menu first: Escape closes what's on top, and the bar stays.
        if (shapeMenuOpenRef.current) setShapeMenuOpen(false);
        else if (interactionRef.current != null || draftRef.current != null) cancel();
        else onDone();
      } else if (event.key === 'Enter' && interactionRef.current == null) {
        event.preventDefault();
        event.stopPropagation();
        clearTimeout(wheelTimerRef.current);
        if (draftRef.current != null) onChange(draftRef.current);
        cancel();
        onDone();
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', keyDown, true);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', keyDown, true);
    };
  }, [editing, onChange, onDone]);

  useEffect(() => () => clearTimeout(wheelTimerRef.current), []);

  const finish = () => {
    settleZoom();
    onDone();
  };
  useEffect(() => {
    if (finishRef == null) return undefined;
    // eslint-disable-next-line no-param-reassign
    finishRef.current = editing ? finish : undefined;
    return () => {
      // eslint-disable-next-line no-param-reassign
      finishRef.current = undefined;
    };
  });

  const begin = (event: ReactPointerEvent<HTMLElement>, corner?: CropCorner) => {
    if (event.button !== 0 || interactionRef.current != null) return;
    event.preventDefault();
    event.stopPropagation();
    // A zoom still waiting for the wheel to go quiet is committed first, as its own step; the
    // drag owns the crop from here until the pointer is released.
    const base = settleZoom();
    interactionRef.current = { ...(corner != null ? { corner } : {}), crop: base, x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    setCropDraft(base);
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };

  const zoom = getCropZoom(currentCrop);
  // Steps build on the latest draft, so several wheel ticks in one frame all count.
  const setZoom = (getNextZoom: (currentZoom: number) => number, commitNow: boolean) => {
    const base = commitNow ? settleZoom() : (draftRef.current ?? crop);
    const next = zoomSegmentCrop(base, Math.min(maxZoom, Math.max(1, getNextZoom(getCropZoom(base)))));
    if (commitNow) {
      onChange(next);
    } else {
      setCropDraft(next);
    }
  };

  const onWheel = (event: ReactWheelEvent) => {
    if (!editing || interactionRef.current != null) return;
    event.stopPropagation();
    setZoom((current) => current * (event.deltaY < 0 ? 1.08 : 1 / 1.08), false);
    clearTimeout(wheelTimerRef.current);
    wheelTimerRef.current = setTimeout(settleZoom, wheelCommitDelayMs);
  };
  /** Arrow-key moves and resizes build on a pending zoom, committed first as its own step. */
  const nudge = (getNext: (base: SegmentCrop) => SegmentCrop) => onChange(getNext(settleZoom()));

  const dimensions = getRotatedVideoDimensions({ width: videoWidth, height: videoHeight, rotation });
  // The exported picture's shape: the recording's, or the export's shape (the crop's sides in its ratio).
  const aspect = (dimensions.width / dimensions.height) * (crop.width / crop.height);
  const surfaceWidth = Math.min(size.width, size.height * aspect);
  const surfaceHeight = surfaceWidth / aspect;
  const pixels = getSegmentCropPixels(currentCrop, dimensions.width, dimensions.height);
  // Editing or not, the preview shows the cropped picture; editing, it follows the gesture as it goes.
  const visibleCrop = editing ? currentCrop : { x: pixels.x / pixels.frameWidth, y: pixels.y / pixels.frameHeight, width: pixels.width / pixels.frameWidth, height: pixels.height / pixels.frameHeight };
  const contentStyle: CSSProperties = {
    position: 'absolute',
    left: `${(-visibleCrop.x / visibleCrop.width) * 100}%`,
    top: `${(-visibleCrop.y / visibleCrop.height) * 100}%`,
    width: `${100 / visibleCrop.width}%`,
    height: `${100 / visibleCrop.height}%`,
  };

  return (
    <div ref={wrapperRef} className={styles['wrapper']}>
      <div ref={surfaceRef} className={styles['surface']} style={{ width: surfaceWidth, height: surfaceHeight }} onWheel={onWheel}>
        {/* Editing, the picture around the frame shows (dimmed) as far as the preview reaches. */}
        <div className={[styles['viewport'], ...(editing ? [styles['viewportEditing']] : [])].join(' ')} data-crop-preview={!editing ? 'true' : 'false'}>
          <div style={contentStyle}>{children}</div>
          {editing && <div className={styles['dim']} />}
        </div>
        {editing && (
          <div
            className={styles['frame']}
            role="group"
            aria-label={t('Crop frame')}
            data-dragging={dragging}
          >
            {frameContent}
            <button
              type="button"
              className={styles['move']}
              aria-label={t('Move the picture')}
              title={t('Drag to move the picture')}
              onPointerDown={(event) => begin(event)}
              onKeyDown={(event) => {
                if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
                event.stopPropagation();
                event.preventDefault();
                const delta = event.shiftKey ? 0.05 : 0.01;
                nudge((base) => moveSegmentCrop(base, event.key === 'ArrowLeft' ? -delta : (event.key === 'ArrowRight' ? delta : 0), event.key === 'ArrowUp' ? -delta : (event.key === 'ArrowDown' ? delta : 0)));
              }}
            />
            <div className={styles['grid']} />
            {/* Which clip, and the size it makes; the frame itself is what drags. */}
            <div className={styles['chip']}>
              {clipLabel != null && clipLabel !== '' && <span className={styles['chipClip']}>{clipLabel}</span>}
              <span className={styles['chipSize']}>{pixels.width} × {pixels.height}</span>
            </div>
            {corners.map((corner) => (
              <button
                key={corner}
                type="button"
                aria-label={t('Resize crop')}
                title={t('Drag to resize')}
                className={styles['corner']}
                data-crop-corner={corner}
                style={{ left: corner.endsWith('left') ? 0 : '100%', top: corner.startsWith('top') ? 0 : '100%', cursor: corner === 'top-left' || corner === 'bottom-right' ? 'nwse-resize' : 'nesw-resize' }}
                onPointerDown={(event) => begin(event, corner)}
                onKeyDown={(event) => {
                  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
                  event.stopPropagation();
                  event.preventDefault();
                  const delta = event.shiftKey ? 0.05 : 0.01;
                  nudge((base) => resizeSegmentCrop(base, corner, event.key === 'ArrowLeft' ? -delta : (event.key === 'ArrowRight' ? delta : 0), event.key === 'ArrowUp' ? -delta : (event.key === 'ArrowDown' ? delta : 0)));
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Over the preview rather than inside the frame, which can be narrower than the bar (a vertical video). */}
      {editing && (
        <div className={styles['toolbar']} style={{ bottom: Math.max(0, (size.height - surfaceHeight) / 2) + (surfaceWidth < toolbarClearWidth ? 30 : 14) }} role="group" aria-label={t('Zoom and crop controls')} data-dragging={dragging} onWheel={onWheel}>
          {onShapeChange != null && shapeOptions.length > 1 && (
            <>
              <div className={styles['shapeWrap']}>
                <button
                  type="button"
                  className={styles['shapeButton']}
                  onClick={() => setShapeMenuOpen((open) => !open)}
                  aria-haspopup="menu"
                  aria-expanded={shapeMenuOpen}
                  title={t('Shape of the video')}
                >
                  <ShapeGlyph aspect={getCropShapeAspect(shape, dimensions.width, dimensions.height)} />
                  <span>{shape === 'original' ? t('Original') : shape}</span>
                  <FiChevronDown aria-hidden />
                </button>
                {shapeMenuOpen && (
                  <div
                    className={styles['shapeMenu']}
                    role="menu"
                    aria-label={t('Shape of the video')}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape') return;
                      event.stopPropagation();
                      setShapeMenuOpen(false);
                    }}
                  >
                    {shapeOptions.map((option) => (
                      <button
                        key={option}
                        type="button"
                        role="menuitemradio"
                        aria-checked={option === shape}
                        className={styles['shapeItem']}
                        onClick={() => {
                          setShapeMenuOpen(false);
                          if (option !== shape) {
                            cancelGesture();
                            onShapeChange(option);
                          }
                        }}
                      >
                        <ShapeGlyph aspect={getCropShapeAspect(option, dimensions.width, dimensions.height)} />
                        <span>{{ original: t('Original'), '9:16': t('Vertical'), '1:1': t('Square'), '4:5': t('Portrait'), '16:9': t('Wide') }[option]}</span>
                        <span className={styles['shapeRatio']}>{option === 'original' ? formatAspect(dimensions.width, dimensions.height) : option}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className={styles['divider']} />
            </>
          )}
          <button type="button" className={styles['iconButton']} onClick={() => setZoom((current) => stepCropZoom(current, -1), true)} disabled={zoom <= 1.001} title={t('Zoom out')} aria-label={t('Zoom out')}><FiZoomOut aria-hidden /></button>
          <input
            className={styles['slider']}
            type="range"
            min={0}
            max={cropZoomSliderSteps}
            step={1}
            value={cropZoomToSlider(zoom)}
            aria-label={t('Zoom')}
            aria-valuetext={`${Math.round(zoom * 100)}%`}
            onPointerDown={settleZoom}
            onChange={(event) => { const value = sliderToCropZoom(Number(event.target.value)); setZoom(() => value, false); }}
            onPointerUp={settleZoom}
            onKeyUp={settleZoom}
            onBlur={settleZoom}
            onKeyDown={(event) => event.stopPropagation()}
          />
          <button type="button" className={styles['iconButton']} onClick={() => setZoom((current) => stepCropZoom(current, 1), true)} disabled={zoom >= maxZoom - 0.001} title={t('Zoom in')} aria-label={t('Zoom in')}><FiZoomIn aria-hidden /></button>
          <output className={styles['zoomValue']}>{Math.round(zoom * 100)}%</output>
          {onMagnify != null && (
            <button type="button" className={styles['shapeButton']} onClick={() => { finish(); onMagnify(); }} title={t('Enlarge a part of the picture for a while')}>
              <FiSearch aria-hidden />
              <span>{t('Magnify')}</span>
            </button>
          )}
          <span className={styles['divider']} />
          <button type="button" className={styles['textButton']} onClick={() => { cancelGesture(); onChange(getFullCrop(crop)); }} disabled={zoom <= 1.001 && isSameSegmentCrop(currentCrop, getFullCrop(crop))}>{t('Reset')}</button>
          <button type="button" className={styles['doneButton']} onClick={finish} title={t('Done')} data-tip-keys={doneKeys}>{t('Done')}</button>
        </div>
      )}
    </div>
  );
}
