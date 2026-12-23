import type { CSSProperties } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FiCheck, FiChevronDown, FiMinus, FiPlus, FiSearch } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import type { TextOverlayStyle } from '../textOverlays';
import { defaultTextOverlayColor, getTextOverlayFontFamily } from '../textOverlays';
import ColorPicker from './ColorPicker';
import styles from './TextStyleBar.module.css';

/** Colours that read on game footage, the app's teal among them; any other from the custom picker. */
const swatches = ['#ffffff', '#000000', '#ffd60a', '#ff453a', '#ff375f', '#bf5af2', '#0a84ff', '#3bb3bd', '#30d158'];

// The PC's fonts (Chromium's Local Font Access), read once when the list first opens; Arial alone if they can't be.
let fontFamiliesPromise: Promise<string[]> | undefined;
function getFontFamilies() {
  fontFamiliesPromise ??= (async () => {
    const query = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string }[]> }).queryLocalFonts;
    if (query == null) return ['Arial'];
    const fonts = await query();
    return [...new Set(fonts.map((font) => font.family))].sort((a, b) => a.localeCompare(b));
  })().catch((err: unknown) => {
    console.warn('Could not list the fonts on this PC', err);
    fontFamiliesPromise = undefined;
    return ['Arial'];
  });
  return fontFamiliesPromise;
}

type Menu = 'font' | 'color' | 'outline';

/**
 * The selected text's look, in one small bar under it (Clipchamp's and CapCut's few quick controls): the font (every
 * one on the PC, each shown in its own face), the size, bold, italic, underline, the colour and an outline.
 */
export default function TextStyleBar({ style, sizePx, onChange, onSizeStep, onColorDrag, className, styleOverride }: {
  style: TextOverlayStyle,
  /** The text's size in the exported picture's pixels. */
  sizePx: number,
  onChange: (change: Partial<TextOverlayStyle>) => void,
  /** Smaller (-1) or larger (+1). */
  onSizeStep: (direction: -1 | 1) => void,
  /** The custom colour picker while it's dragged: one undo step. */
  onColorDrag: (change: Partial<TextOverlayStyle>) => void,
  className?: string | undefined,
  styleOverride?: CSSProperties | undefined,
}) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState<Menu>();
  // The colour picker under the swatches, once the rainbow swatch is pressed.
  const [customOpen, setCustomOpen] = useState(false);
  const [fonts, setFonts] = useState<string[]>();
  const [search, setSearch] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (menu !== 'font' || fonts != null) return;
    getFontFamilies().then(setFonts, () => setFonts(['Arial']));
  }, [fonts, menu]);

  // A click anywhere else, or Escape, closes a menu (the bar itself stays with the text).
  useEffect(() => {
    if (menu == null) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || rootRef.current?.contains(event.target) !== true) setMenu(undefined);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setMenu(undefined);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menu]);

  const shownFonts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (fonts ?? []).filter((family) => term === '' || family.toLowerCase().includes(term));
  }, [fonts, search]);

  const toggle = (next: Menu) => {
    setSearch('');
    setCustomOpen(false);
    setMenu((open) => (open === next ? undefined : next));
  };
  const color = style.color ?? defaultTextOverlayColor;
  const fontName = style.fontFamily ?? 'Arial';

  return (
    // A press inside the bar never reaches the picture (which would let go of the text) or starts moving the box.
    <div ref={rootRef} className={[styles['bar'], ...(className != null ? [className] : [])].join(' ')} style={styleOverride} data-text-style-bar="" role="toolbar" aria-label={t('Text style')} onMouseDown={(event) => event.stopPropagation()}>
      <div className={styles['menuWrap']}>
        <button type="button" className={styles['font']} onClick={() => toggle('font')} aria-haspopup="menu" aria-expanded={menu === 'font'} title={t('Font')}>
          <span className={styles['fontName']} style={{ fontFamily: getTextOverlayFontFamily(style) }}>{fontName}</span>
          <FiChevronDown aria-hidden />
        </button>
        {menu === 'font' && (
          <div className={[styles['menu'], styles['fontMenu']].join(' ')} role="menu" aria-label={t('Font')}>
            <div className={styles['search']}>
              <FiSearch aria-hidden />
              <input
                // eslint-disable-next-line jsx-a11y/no-autofocus
                autoFocus
                value={search}
                placeholder={t('Search fonts')}
                aria-label={t('Search fonts')}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (event.key === 'Escape') setMenu(undefined);
                  if (event.key === 'Enter' && shownFonts[0] != null) {
                    onChange({ fontFamily: shownFonts[0] });
                    setMenu(undefined);
                  }
                }}
              />
            </div>
            <div className={styles['fontList']}>
              {fonts == null && <div className={styles['empty']}>…</div>}
              {fonts != null && shownFonts.length === 0 && <div className={styles['empty']}>{t('No fonts found')}</div>}
              {shownFonts.map((family) => (
                <button
                  key={family}
                  type="button"
                  role="menuitemradio"
                  aria-checked={family === fontName}
                  className={styles['item']}
                  style={{ fontFamily: `"${family}"` }}
                  onClick={() => {
                    onChange({ fontFamily: family === 'Arial' ? undefined : family });
                    setMenu(undefined);
                  }}
                >
                  {family}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className={styles['size']}>
        <button type="button" className={styles['icon']} onClick={() => onSizeStep(-1)} title={t('Smaller')} aria-label={t('Smaller')}><FiMinus aria-hidden /></button>
        <output className={styles['sizeValue']} title={t('Text size')}>{Math.round(sizePx)}</output>
        <button type="button" className={styles['icon']} onClick={() => onSizeStep(1)} title={t('Larger')} aria-label={t('Larger')}><FiPlus aria-hidden /></button>
      </div>
      <span className={styles['divider']} />

      <button type="button" className={styles['toggle']} aria-pressed={style.bold === true} onClick={() => onChange({ bold: style.bold === true ? undefined : true })} title={t('Bold')} aria-label={t('Bold')}><b>B</b></button>
      <button type="button" className={styles['toggle']} aria-pressed={style.italic === true} onClick={() => onChange({ italic: style.italic === true ? undefined : true })} title={t('Italic')} aria-label={t('Italic')}><i>I</i></button>
      <button type="button" className={styles['toggle']} aria-pressed={style.underline === true} onClick={() => onChange({ underline: style.underline === true ? undefined : true })} title={t('Underline')} aria-label={t('Underline')}><u>U</u></button>
      <span className={styles['divider']} />

      <div className={styles['menuWrap']}>
        <button type="button" className={styles['swatchButton']} onClick={() => toggle('color')} aria-haspopup="menu" aria-expanded={menu === 'color'} title={t('Text colour')} aria-label={t('Text colour')}>
          <span className={styles['letter']}>A</span>
          <span className={styles['swatchLine']} style={{ background: color }} />
        </button>
        {menu === 'color' && (
          <div className={[styles['menu'], styles['swatchMenu']].join(' ')} role="menu" aria-label={t('Text colour')}>
            {swatches.map((swatch) => (
              <button key={swatch} type="button" role="menuitemradio" aria-checked={swatch === color.toLowerCase()} aria-label={swatch} className={styles['swatch']} style={{ background: swatch }} onClick={() => { onChange({ color: swatch === defaultTextOverlayColor ? undefined : swatch }); setMenu(undefined); }}>
                {swatch === color.toLowerCase() && <FiCheck aria-hidden />}
              </button>
            ))}
            <button type="button" role="menuitemradio" aria-checked={!swatches.includes(color.toLowerCase())} className={[styles['swatch'], styles['custom']].join(' ')} title={t('Custom colour')} aria-label={t('Custom colour')} aria-expanded={customOpen} onClick={() => setCustomOpen((open) => !open)} />
            {customOpen && <div className={styles['picker']}><ColorPicker value={color} onChange={(hex) => onColorDrag({ color: hex })} /></div>}
          </div>
        )}
      </div>

      <div className={styles['menuWrap']}>
        <button type="button" className={styles['swatchButton']} onClick={() => toggle('outline')} aria-haspopup="menu" aria-expanded={menu === 'outline'} title={t('Outline')} aria-label={t('Outline')}>
          <span className={[styles['letter'], styles['letterOutline']].join(' ')}>A</span>
          <span className={[styles['swatchLine'], ...(style.outline == null ? [styles['swatchLineNone']] : [])].join(' ')} style={style.outline != null ? { background: style.outline } : undefined} />
        </button>
        {menu === 'outline' && (
          <div className={[styles['menu'], styles['swatchMenu']].join(' ')} role="menu" aria-label={t('Outline')}>
            <button type="button" role="menuitemradio" aria-checked={style.outline == null} className={styles['noneRow']} onClick={() => { onChange({ outline: undefined }); setMenu(undefined); }}>
              <span className={[styles['swatch'], styles['swatchNone']].join(' ')} aria-hidden />
              {t('None')}
            </button>
            {swatches.map((swatch) => (
              <button key={swatch} type="button" role="menuitemradio" aria-checked={swatch === style.outline?.toLowerCase()} aria-label={swatch} className={styles['swatch']} style={{ background: swatch }} onClick={() => { onChange({ outline: swatch }); setMenu(undefined); }}>
                {swatch === style.outline?.toLowerCase() && <FiCheck aria-hidden />}
              </button>
            ))}
            <button type="button" role="menuitemradio" aria-checked={style.outline != null && !swatches.includes(style.outline.toLowerCase())} className={[styles['swatch'], styles['custom']].join(' ')} title={t('Custom colour')} aria-label={t('Custom colour')} aria-expanded={customOpen} onClick={() => setCustomOpen((open) => !open)} />
            {customOpen && <div className={styles['picker']}><ColorPicker value={style.outline ?? '#000000'} onChange={(hex) => onColorDrag({ outline: hex })} /></div>}
          </div>
        )}
      </div>
    </div>
  );
}
