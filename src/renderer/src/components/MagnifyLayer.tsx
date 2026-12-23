import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';
import useTranslation from '../hooks/useTranslation';

import type { MagnifyOverlayClip, OverlayBox, OverlayClip } from '../types';
import type { SegmentCrop } from '../segmentCrop';
import type { TimeStore } from '../timeStore';
import { useTimeSelector } from '../timeStore';
import type { UndoableSetOptions } from '../undoableHistory';
import { getRotatedVideoDimensions, isOverlayActiveAtTime } from '../textOverlays';
import holdDragCursor from '../dragCursor';
import styles from './MagnifyLayer.module.css';

/** The smallest part or copy, as a fraction of the picture's width. */
const minSize = 0.03;

interface Gesture { target: 'source' | 'box', mode: 'move' | 'resize' }

const clampBox = (box: OverlayBox): OverlayBox => {
  const width = Math.min(1, Math.max(minSize, box.width));
  const height = Math.min(1, Math.max(minSize, box.height));
  return { width, height, x: Math.min(1 - width, Math.max(0, box.x)), y: Math.min(1 - height, Math.max(0, box.y)) };
};

/** The copy keeps the part's shape: its height follows its width, and a tall part's copy is only as wide as still fits. */
const fitBoxToSource = (box: OverlayBox, source: OverlayBox) => {
  const shape = source.height / source.width;
  const width = Math.min(Math.max(box.width, minSize, minSize / shape), 1, 1 / shape);
  return clampBox({ ...box, width, height: width * shape });
};

/** The enlarged copy, drawn from the video's own picture each time a new frame shows. */
function MagnifiedCopy({ clip, videoRef, crop }: { clip: MagnifyOverlayClip, videoRef: RefObject<HTMLVideoElement>, crop: SegmentCrop }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const video = videoRef.current;
    if (canvas == null || video == null) return undefined;
    const draw = () => {
      if (video.readyState < 2 || video.videoWidth === 0) return;
      const { width, height } = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.round(width * dpr));
      const h = Math.max(1, Math.round(height * dpr));
      if (canvas.width !== w) canvas.width = w;
      if (canvas.height !== h) canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (ctx == null) return;
      // The part, in the exported picture (the clip's crop of the recording), in the recording's pixels.
      const sx = (crop.x + (clip.source.x * crop.width)) * video.videoWidth;
      const sy = (crop.y + (clip.source.y * crop.height)) * video.videoHeight;
      const sw = clip.source.width * crop.width * video.videoWidth;
      const sh = clip.source.height * crop.height * video.videoHeight;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, w, h);
    };
    draw();
    // Only on new frames: nothing to do while paused on one.
    let handle = video.requestVideoFrameCallback(function onFrame() {
      draw();
      handle = video.requestVideoFrameCallback(onFrame);
    });
    const onSeeked = () => draw();
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('loadeddata', onSeeked);
    return () => {
      video.cancelVideoFrameCallback(handle);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('loadeddata', onSeeked);
    };
  }, [clip.source, clip.box, crop, videoRef]);
  return <canvas ref={canvasRef} className={styles['canvas']} aria-hidden />;
}

/**
 * Magnify on the preview (Beta 7): each one showing at the playhead, its enlarged copy laid over the picture as the
 * export draws it. The selected one shows its part (a dashed box, above the copy so it can always be grabbed) too; both can be dragged, and resized from their
 * bottom-right corner, the copy keeping the part's shape.
 */
function MagnifyLayer({ overlayClips, selectedOverlayId, timeStore, videoRef, crop, videoWidth, videoHeight, rotation, onSelectOverlay, onUpdateOverlay }: {
  overlayClips: readonly OverlayClip[],
  selectedOverlayId: string | undefined,
  timeStore: TimeStore,
  videoRef: RefObject<HTMLVideoElement>,
  /** The clip's crop of the recording at the playhead: what the exported picture shows. */
  crop: SegmentCrop,
  videoWidth: number,
  videoHeight: number,
  rotation: number | undefined,
  onSelectOverlay?: ((overlayId: string | undefined) => void) | undefined,
  onUpdateOverlay?: ((overlayId: string, updater: (clip: OverlayClip) => OverlayClip, undo?: UndoableSetOptions) => void) | undefined,
}) {
  const { t } = useTranslation();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const [wrapperSize, setWrapperSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = wrapperRef.current;
    if (element == null) return undefined;
    const update = () => setWrapperSize({ width: element.clientWidth, height: element.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const magnifies = useMemo(() => overlayClips.filter((clip): clip is MagnifyOverlayClip => clip.type === 'magnify'), [overlayClips]);
  const visibleIds = useTimeSelector(timeStore, ({ relevantTime }) => magnifies.filter((clip) => isOverlayActiveAtTime(clip, relevantTime)).map((clip) => clip.overlayId).join('\n'));
  const visible = useMemo(() => {
    const ids = new Set(visibleIds.split('\n'));
    return magnifies.filter((clip) => ids.has(clip.overlayId));
  }, [magnifies, visibleIds]);

  // The exported picture's place in the preview, as the texts' layer finds it.
  const frame = getRotatedVideoDimensions({ width: videoWidth, height: videoHeight, rotation });
  const frameAspect = frame.width / frame.height;
  const surface = wrapperSize.width / Math.max(1, wrapperSize.height) > frameAspect
    ? { width: wrapperSize.height * frameAspect, height: wrapperSize.height }
    : { width: wrapperSize.width, height: wrapperSize.width / frameAspect };

  const editable = onUpdateOverlay != null && onSelectOverlay != null;

  const begin = (event: ReactMouseEvent, clip: MagnifyOverlayClip, gesture: Gesture) => {
    if (event.button !== 0 || !editable || surface.width <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (clip.overlayId !== selectedOverlayId) {
      onSelectOverlay(clip.overlayId);
      if (gesture.mode === 'resize') return;
    }
    const startX = event.clientX;
    const startY = event.clientY;
    const startBox = gesture.target === 'source' ? clip.source : clip.box;
    const undo = { coalesceKey: `magnify:${clip.overlayId}:${event.timeStamp}`, wholeGesture: true };
    const release = holdDragCursor(gesture.mode === 'move' ? 'move' : 'nwse-resize');
    const onMove = (e: MouseEvent) => {
      const dx = (e.clientX - startX) / surface.width;
      const dy = (e.clientY - startY) / surface.height;
      onUpdateOverlay(clip.overlayId, (current) => {
        if (current.type !== 'magnify') return current;
        if (gesture.mode === 'move') {
          const moved = clampBox({ ...startBox, x: startBox.x + dx, y: startBox.y + dy });
          return gesture.target === 'source' ? { ...current, source: moved } : { ...current, box: moved };
        }
        if (gesture.target === 'source') {
          const source = clampBox({ ...startBox, width: startBox.width + dx, height: startBox.height + dy });
          return { ...current, source, box: fitBoxToSource(current.box, source) };
        }
        return { ...current, box: fitBoxToSource({ ...startBox, width: startBox.width + dx }, current.source) };
      }, undo);
    };
    const onUp = () => {
      release();
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const place = (box: OverlayBox) => ({ left: box.x * surface.width, top: box.y * surface.height, width: box.width * surface.width, height: box.height * surface.height });

  return (
    <div ref={wrapperRef} className={styles['wrapper']}>
      <div className={styles['surface']} style={{ width: surface.width, height: surface.height }}>
        {visible.map((clip) => {
          const selected = editable && clip.overlayId === selectedOverlayId;
          return (
            <div key={clip.overlayId}>
              {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
              <div
                className={[styles['box'], editable ? styles['boxEditable'] : '', selected ? styles['boxSelected'] : ''].join(' ')}
                style={place(clip.box)}
                data-magnify-id={clip.overlayId}
                onMouseDown={(e) => begin(e, clip, { target: 'box', mode: 'move' })}
              >
                <MagnifiedCopy clip={clip} videoRef={videoRef} crop={crop} />
                {selected && (
                  <>
                    <span className={[styles['corner'], styles['tl']].join(' ')} />
                    <span className={[styles['corner'], styles['tr']].join(' ')} />
                    <span className={[styles['corner'], styles['bl']].join(' ')} />
                    {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
                    <span className={[styles['corner'], styles['br'], styles['resize']].join(' ')} onMouseDown={(e) => begin(e, clip, { target: 'box', mode: 'resize' })} />
                  </>
                )}
              </div>
              {selected && (
                // eslint-disable-next-line jsx-a11y/no-static-element-interactions
                <div className={styles['source']} style={place(clip.source)} data-magnify-source onMouseDown={(e) => begin(e, clip, { target: 'source', mode: 'move' })} title={t('The part to enlarge')}>
                  {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
                  <div className={styles['resize']} onMouseDown={(e) => begin(e, clip, { target: 'source', mode: 'resize' })} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default memo(MagnifyLayer);
