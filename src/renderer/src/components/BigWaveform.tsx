import type { CSSProperties, MouseEventHandler, WheelEventHandler } from 'react';
import { memo, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { FaExclamationCircle } from 'react-icons/fa';

import { ffmpegExtractWindow } from '../util/constants';
import type { WaveformSlice } from '../types';
import Spinner from './Spinner';
import isDev from '../isDev';
import { useRelevantTime, type TimeStore } from '../timeStore';


function BigWaveform({ waveforms, timeStore, playing, fileDurationNonZero, zoom, seekRel, darkMode }: {
  waveforms: WaveformSlice[],
  timeStore: TimeStore,
  playing: boolean,
  fileDurationNonZero: number,
  zoom: number,
  seekRel: (a: number) => void,
  darkMode: boolean,
}) {
  const relevantTime = useRelevantTime(timeStore);
  const windowSize = ffmpegExtractWindow * 2;
  const windowStart = Math.max(0, relevantTime - windowSize);
  const windowEnd = relevantTime + windowSize;
  const filtered = useMemo(() => waveforms.filter((waveform) => waveform.from >= windowStart && waveform.to <= windowEnd), [waveforms, windowEnd, windowStart]);

  const scaleFactor = zoom;

  const mouseDownRef = useRef<{ relevantTime: number, x: number }>();
  const containerRef = useRef<HTMLDivElement>(null);

  const getRect = useCallback(() => containerRef.current!.getBoundingClientRect(), []);

  const handleMouseDown = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    const rect = (e.target as HTMLDivElement).getBoundingClientRect();
    const x = e.clientX - rect.left;

    mouseDownRef.current = { relevantTime, x };
    e.preventDefault();
  }, [relevantTime]);

  const scaleToTime = useCallback((v: number) => (((v) / getRect().width) * windowSize) / zoom, [getRect, windowSize, zoom]);

  const handleMouseMove = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    if (mouseDownRef.current == null) return;

    seekRel(-scaleToTime(e.movementX));

    e.preventDefault();
  }, [scaleToTime, seekRel]);

  const handleWheel = useCallback<WheelEventHandler<HTMLDivElement>>((e) => {
    seekRel(scaleToTime(e.deltaX));
  }, [scaleToTime, seekRel]);

  const handleMouseUp = useCallback<MouseEventHandler<HTMLDivElement>>((e) => {
    if (!mouseDownRef.current) return;
    mouseDownRef.current = undefined;
    e.preventDefault();
  }, []);


  // Where the slices are is written straight to them, every frame while playing, instead of drawing all this again.
  const smoothTimeRef = useRef<number>();
  const placeSlicesRef = useRef<(time: number) => void>();
  useLayoutEffect(() => {
    placeSlicesRef.current = (time) => filtered.forEach((waveform, i) => {
      const slice = containerRef.current?.children[i];
      if (slice instanceof HTMLElement) slice.style.left = `${(0.5 + ((waveform.from - time) / windowSize) * scaleFactor) * 100}%`;
    });
    if (!playing) smoothTimeRef.current = undefined;
    placeSlicesRef.current(smoothTimeRef.current ?? relevantTime);
  }, [filtered, playing, relevantTime, scaleFactor, windowSize]);

  useEffect(() => {
    const startTime = Date.now();

    if (playing) {
      let raf: number;
      // eslint-disable-next-line no-inner-declarations
      function render() {
        raf = window.requestAnimationFrame(() => {
          smoothTimeRef.current = relevantTime + (Date.now() - startTime) / 1000;
          placeSlicesRef.current?.(smoothTimeRef.current);
          render();
        });
      }

      render();
      return () => window.cancelAnimationFrame(raf);
    }

    return undefined;
  }, [relevantTime, playing]);

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      ref={containerRef}
      data-big-waveform
      style={{ height: '100%', width: '100%', position: 'relative', cursor: 'grab', backgroundColor: 'var(--gray-3)' }}
      onMouseDown={handleMouseDown}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onMouseMove={handleMouseMove}
      onWheel={handleWheel}
    >
      {filtered.map((waveform) => {
        const width = ((waveform.to - waveform.from) / windowSize) * scaleFactor;
        const widthPercent = `${width * 100}%`;

        const style: CSSProperties = {
          pointerEvents: 'none',
          position: 'absolute',
          height: '100%',
          width: widthPercent,
          borderLeft: waveform.from === 0 ? '1px solid var(--gray-11)' : undefined,
          borderRight: waveform.to >= fileDurationNonZero || isDev ? '1px solid var(--gray-11)' : undefined,
        };

        if (waveform.url == null || waveform.failed) {
          return (
            <div
              key={`${waveform.from}-${waveform.to}`}
              draggable={false}
              style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              {waveform.failed ? <FaExclamationCircle color="var(--red-11)" /> : <Spinner />}
            </div>
          );
        }

        return (
          <div key={`${waveform.from}-${waveform.to}`} style={style}>
            {/* Drawn in white: only the picture is turned black, not the edge lines (or the red of a failed one). */}
            <img
              src={waveform.url}
              draggable={false}
              alt=""
              style={{ display: 'block', width: '100%', height: '100%', filter: darkMode ? undefined : 'invert(1)' }}
            />
          </div>
        );
      })}

      <div style={{ pointerEvents: 'none', position: 'absolute', height: '100%', backgroundColor: 'var(--red-11)', width: 1, left: '50%', top: 0 }} />
    </div>
  );
}

export default memo(BigWaveform);
