import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import useTranslation from '../hooks/useTranslation';

import styles from './ColorPicker.module.css';

interface Hsv { h: number, s: number, v: number }

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function hexToHsv(hex: string): Hsv | undefined {
  const match = /^#?([\da-f]{6})$/i.exec(hex.trim());
  if (match == null) return undefined;
  const int = Number.parseInt(match[1]!, 16);
  const r = ((int >> 16) & 255) / 255; // eslint-disable-line no-bitwise
  const g = ((int >> 8) & 255) / 255; // eslint-disable-line no-bitwise
  const b = (int & 255) / 255; // eslint-disable-line no-bitwise
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta > 0) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = ((b - r) / delta) + 2;
    else h = ((r - g) / delta) + 4;
  }
  return { h: ((h * 60) + 360) % 360, s: max === 0 ? 0 : delta / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv) {
  const channel = (n: number) => {
    const k = (n + (h / 60)) % 6;
    return Math.round((v - (v * s * Math.max(0, Math.min(k, 4 - k, 1)))) * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

/**
 * Any colour, in the app's own look (not Windows' colour box): a square for how strong and how bright, a strip for the
 * hue, and the colour's code to type or paste. Reports every change as it's dragged.
 */
export default function ColorPicker({ value, onChange }: {
  /** `#rrggbb`. */
  value: string,
  onChange: (hex: string) => void,
}) {
  const { t } = useTranslation();
  // Kept here too: black and greys have no hue of their own, and the strip mustn't jump back to red on them.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(value) ?? { h: 0, s: 0, v: 1 });
  const [text, setText] = useState(value);
  // Changed from outside (a swatch, an undo): follow it. Its own changes come back as the same colour.
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    if (value.toLowerCase() !== hsvToHex(hsv)) {
      setHsv(hexToHsv(value) ?? { h: 0, s: 0, v: 1 });
      setText(value);
    }
  }

  // The colour last reported or given: a drag's handlers live through many renders, so they can't go by `value`.
  const reportedRef = useRef(value.toLowerCase());
  useEffect(() => {
    reportedRef.current = value.toLowerCase();
  }, [value]);
  const report = (hex: string) => {
    if (hex === reportedRef.current) return;
    reportedRef.current = hex;
    onChange(hex);
  };

  const change = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex);
    report(hex);
  };

  // Follows the pointer from the press until it's let go, also outside the square or the strip.
  const track = (pick: (x: number, y: number) => Hsv) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const element = event.currentTarget;
    element.focus();
    element.setPointerCapture(event.pointerId);
    const at = (e: { clientX: number, clientY: number }) => {
      const rect = element.getBoundingClientRect();
      change(pick(clamp01((e.clientX - rect.left) / rect.width), clamp01((e.clientY - rect.top) / rect.height)));
    };
    at(event);
    const onMove = (e: PointerEvent) => at(e);
    const onUp = () => {
      element.removeEventListener('pointermove', onMove);
      element.removeEventListener('pointerup', onUp);
      element.removeEventListener('pointercancel', onUp);
    };
    element.addEventListener('pointermove', onMove);
    element.addEventListener('pointerup', onUp);
    element.addEventListener('pointercancel', onUp);
  };

  const onArrows = (step: (dx: number, dy: number) => Hsv) => (event: ReactKeyboardEvent) => {
    const moves: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const move = moves[event.key];
    if (move == null) return;
    event.preventDefault();
    event.stopPropagation();
    change(step(move[0], move[1]));
  };

  return (
    <div className={styles['picker']}>
      <div
        className={styles['square']}
        style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
        role="slider"
        tabIndex={0}
        aria-label={t('Strength and brightness')}
        aria-valuenow={Math.round(hsv.v * 100)}
        aria-valuetext={`${Math.round(hsv.s * 100)}%, ${Math.round(hsv.v * 100)}%`}
        onPointerDown={track((x, y) => ({ ...hsv, s: x, v: 1 - y }))}
        onKeyDown={onArrows((dx, dy) => ({ ...hsv, s: clamp01(hsv.s + (dx * 0.02)), v: clamp01(hsv.v - (dy * 0.02)) }))}
      >
        <span className={styles['dot']} style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: hsvToHex(hsv) }} />
      </div>
      <div
        className={styles['hue']}
        role="slider"
        tabIndex={0}
        aria-label={t('Hue')}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        onPointerDown={track((x) => ({ ...hsv, h: Math.min(359.9, x * 360) }))}
        onKeyDown={onArrows((dx, dy) => ({ ...hsv, h: Math.min(359.9, Math.max(0, hsv.h + ((dx - dy) * 3))) }))}
      >
        <span className={styles['dot']} style={{ left: `${(hsv.h / 360) * 100}%`, top: '50%', background: `hsl(${hsv.h} 100% 50%)` }} />
      </div>
      <input
        className={styles['code']}
        value={text}
        spellCheck={false}
        maxLength={7}
        aria-label={t('Colour code')}
        onChange={(event) => {
          setText(event.target.value);
          const typed = hexToHsv(event.target.value);
          if (typed == null) return;
          setHsv(typed);
          report(hsvToHex(typed));
        }}
        onBlur={() => setText(hsvToHex(hsv))}
        onKeyDown={(event) => {
          // Typing here is typing: not the editor's shortcuts. Escape still closes the menu.
          if (event.key !== 'Escape') event.stopPropagation();
        }}
      />
    </div>
  );
}
