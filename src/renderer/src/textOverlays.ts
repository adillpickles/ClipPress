import type { OverlayBox, OverlayClip, TextOverlayClip } from './types';
import type { FFprobeStream } from '../../common/ffprobe';

const defaultTextOverlayDuration = 3;
export const minTextOverlayDuration = 0.1;
export const defaultTextOverlayText = 'Sample Text';
export const defaultTextOverlayFontFamily = 'Arial, sans-serif';
/** Font sizes are fractions of the (rotated) video height so they survive resolution changes. */
export const defaultTextOverlayFontSize = 0.055;
export const minTextOverlayFontSize = 0.015;
export const maxTextOverlayFontSize = 0.3;
export const minTextOverlayWidth = 0.05;
export const textOverlayLineHeight = 1.15;
// Before font size was stored, the preview derived it from the box height.
const legacyFontSizePerBoxHeight = 0.28;

const defaultOverlayBox: OverlayBox = {
  x: 0.2,
  y: 0.12,
  width: 0.6,
  height: 0.18,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function clampOverlayNumber(value: number) {
  if (!Number.isFinite(value)) return 0;
  return clamp(value, 0, 1);
}

export function clampOverlayBox(box: OverlayBox): OverlayBox {
  const width = clamp(box.width, 0.05, 1);
  // The height comes from the text (fitTextOverlayBox); a small text can be lower than a line of the default size.
  const height = clamp(box.height, 0.01, 1);
  const x = clamp(box.x, 0, 1 - width);
  const y = clamp(box.y, 0, 1 - height);
  return { x, y, width, height };
}

export function normalizeRotation(rotation: number | undefined) {
  if (rotation == null || !Number.isFinite(rotation)) return 0;
  const normalizedRotation = Math.round(rotation / 90) * 90;
  const normalized = (((normalizedRotation % 360) + 360) % 360);
  if (normalized === 90 || normalized === 180 || normalized === 270) return normalized;
  return 0;
}

/** FFprobe display matrices use counterclockwise degrees; the editor uses clockwise. */
export function getVideoStreamRotation(stream: Pick<FFprobeStream, 'tags' | 'side_data_list'> | undefined) {
  const matrixRotation = stream?.side_data_list?.find((data) => data.side_data_type === 'Display Matrix')?.rotation;
  if (matrixRotation != null && Number.isFinite(matrixRotation)) return normalizeRotation(-matrixRotation);
  const tagRotation = stream?.tags?.rotate != null ? Number(stream.tags.rotate) : undefined;
  return tagRotation != null && Number.isFinite(tagRotation) ? normalizeRotation(tagRotation) : undefined;
}

export function getRotatedVideoDimensions({
  width,
  height,
  rotation,
}: {
  width: number,
  height: number,
  rotation: number | undefined,
}) {
  const normalizedRotation = normalizeRotation(rotation);
  if (normalizedRotation === 90 || normalizedRotation === 270) {
    return { width: height, height: width };
  }
  return { width, height };
}

export function createDefaultTextOverlayClip({
  currentTime,
  fileDuration,
  overlayId,
  existingClips = [],
}: {
  currentTime: number,
  fileDuration: number | undefined,
  overlayId: string,
  /** The texts already there: the new one goes where it doesn't cover any of them, when there's room. */
  existingClips?: readonly Pick<OverlayClip, 'start' | 'end'>[] | undefined,
}): TextOverlayClip {
  const safeCurrentTime = Math.max(0, currentTime);
  const safeDuration = fileDuration != null && Number.isFinite(fileDuration) && fileDuration > 0 ? fileDuration : undefined;
  const maxStart = safeDuration != null ? Math.max(0, safeDuration - minTextOverlayDuration) : safeCurrentTime;
  let start = clamp(safeCurrentTime, 0, maxStart);

  // Adding a text with the playhead on another one would put the two on top of each other: start the new one
  // where the texts in its way end instead, if that still leaves room before the end of the file.
  const blockingEnd = (time: number) => existingClips.find((clip) => clip.start < time + minTextOverlayDuration && clip.end > time)?.end;
  let freeStart = start;
  for (let end = blockingEnd(freeStart); end != null; end = blockingEnd(freeStart)) freeStart = end;
  if (Number.isFinite(freeStart) && (safeDuration == null || freeStart + minTextOverlayDuration <= safeDuration)) start = freeStart;

  // ...and stop it where the next text starts.
  const nextStart = Math.min(...existingClips.filter((clip) => clip.start > start).map((clip) => clip.start));
  const preferredEnd = Math.max(start + minTextOverlayDuration, Math.min(start + defaultTextOverlayDuration, nextStart));
  let end = safeDuration != null
    ? Math.max(start + minTextOverlayDuration, Math.min(preferredEnd, safeDuration))
    : preferredEnd;
  // For very short media (< min duration), we cannot satisfy min duration without exceeding file length.
  // Clamp to file duration instead.
  if (safeDuration != null && end > safeDuration) end = safeDuration;

  return {
    overlayId,
    type: 'text',
    start,
    end,
    text: defaultTextOverlayText,
    fontSize: defaultTextOverlayFontSize,
    box: { ...defaultOverlayBox, height: defaultTextOverlayFontSize * (textOverlayLineHeight + 0.4) },
  };
}

export function isOverlayActiveAtTime(overlayClip: OverlayClip, time: number) {
  return time >= overlayClip.start && time <= overlayClip.end;
}

export interface TextLaneRow {
  /** 0 is the top row. */
  row: number,
  /** How many rows the texts it overlaps (directly or through others) are split into; 1 when it overlaps none. */
  rows: number,
}

type TextLaneClip = Pick<OverlayClip, 'overlayId' | 'start' | 'end'>;

/** The text lane keeps its height, so more rows than this would be too thin to read, grab or delete. */
const maxTextLaneRows = 2;

/**
 * Rows inside the one text lane, so texts that overlap in time sit one above the other instead of on top of
 * each other. Each text takes the lowest row that is free for its whole time, in list order. A text that
 * overlaps nothing gets the whole lane (rows: 1). There are at most two rows: with both taken, a text goes in
 * the one where it shares the least time, on top of the text there (the timeline keeps the selected one on top).
 *
 * While a text is dragged (`drag`), the others keep the rows they had when the drag began and the dragged
 * text takes the lowest row free of them, so nothing jumps between rows under the cursor.
 */
export function getTextLaneRows(clips: readonly TextLaneClip[], drag?: { overlayId: string, rows: ReadonlyMap<string, TextLaneRow> } | undefined) {
  const overlaps = (a: TextLaneClip, b: TextLaneClip) => a.start < b.end && b.start < a.end;

  const placed: { clip: TextLaneClip, row: number }[] = [];
  const place = (clip: TextLaneClip, keptRow: number | undefined) => {
    let row = keptRow;
    if (row == null) {
      // The time it shares with the texts already in each row: 0 where the row is free.
      const shared = Array.from({ length: maxTextLaneRows }, () => 0);
      placed.forEach((other) => {
        if (overlaps(other.clip, clip)) shared[other.row] = (shared[other.row] ?? 0) + Math.min(other.clip.end, clip.end) - Math.max(other.clip.start, clip.start);
      });
      row = shared.indexOf(Math.min(...shared));
    }
    placed.push({ clip, row });
  };
  clips.forEach((clip) => {
    if (clip.overlayId !== drag?.overlayId) place(clip, drag?.rows.get(clip.overlayId)?.row);
  });
  const dragged = drag != null ? clips.find((clip) => clip.overlayId === drag.overlayId) : undefined;
  if (dragged != null) place(dragged, undefined);

  // Groups of texts linked by overlaps (in time order, a group ends where the next text starts after all of it):
  // every text in a group gets the group's row count, so the rows line up.
  const result = new Map<string, TextLaneRow>();
  const byStart = [...placed].sort((a, b) => a.clip.start - b.clip.start);
  let group: typeof placed = [];
  let groupEnd = Number.NEGATIVE_INFINITY;
  const closeGroup = () => {
    const rows = Math.max(0, ...group.map(({ row }) => row)) + 1;
    group.forEach(({ clip, row }) => result.set(clip.overlayId, { row, rows }));
  };
  for (const item of byStart) {
    if (group.length > 0 && item.clip.start >= groupEnd) {
      closeGroup();
      group = [];
      groupEnd = Number.NEGATIVE_INFINITY;
    }
    group.push(item);
    groupEnd = Math.max(groupEnd, item.clip.end);
  }
  if (group.length > 0) closeGroup();
  return result;
}

/** Whole characters as seen (an emoji, a letter with its accent), however many code units each takes. */
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Where a browser may break a line inside a word: after a hyphen with a letter or digit before it and a letter after. */
const hyphenBreak = /(?<=[\p{L}\p{N}]-)(?=\p{L})/u;

function wrapTextLinesAt({
  ctx,
  text,
  maxWidth,
}: {
  ctx: Pick<CanvasRenderingContext2D, 'measureText'>,
  text: string,
  maxWidth: number,
}) {
  const fits = (line: string) => ctx.measureText(line).width <= maxWidth;
  // Each line with where it starts in the text (a space at a wrap belongs to no line).
  const lines: { text: string, start: number }[] = [];

  // Wrapped the way the text box shows it while typing (white-space: pre-wrap): spaces stay as typed, except at a
  // line break, where they hang at the end of the line instead of starting the next one.
  let paragraphStart = 0;
  for (const paragraph of text.split('\n')) {
    let line = '';
    let lineStart = paragraphStart;
    for (const match of paragraph.matchAll(/(\s*)(\S+)/g)) {
      const spaces = match[1] ?? '';
      const word = match[2] ?? '';
      // A line can also break after a hyphen between letters ("one-tap"), as the text box breaks it.
      let start = paragraphStart + match.index + spaces.length;
      let before = spaces;
      for (const part of word.split(hyphenBreak)) {
        if (fits(line + before + part)) {
          line += before + part;
        } else {
          if (line.length > 0 || before.length > 0) lines.push({ text: line, start: lineStart });
          line = '';
          lineStart = start;
          // Split a word wider than the box across lines instead of letting it overflow, between whole characters.
          let charStart = start;
          for (const { segment: char } of graphemes.segment(part)) {
            if (line.length > 0 && !fits(line + char)) {
              lines.push({ text: line, start: lineStart });
              line = '';
              lineStart = charStart;
            }
            line += char;
            charStart += char.length;
          }
        }
        start += part.length;
        before = '';
      }
    }
    lines.push({ text: line, start: lineStart });
    paragraphStart += paragraph.length + 1;
  }

  return lines.length > 0 ? lines : [{ text: '', start: 0 }];
}

function wrapTextLines({
  ctx,
  text,
  maxWidth,
}: {
  ctx: Pick<CanvasRenderingContext2D, 'measureText'>,
  text: string,
  maxWidth: number,
}) {
  return wrapTextLinesAt({ ctx, text, maxWidth }).map((line) => line.text);
}

export function getOverlayFontSize(overlayClip: Pick<TextOverlayClip, 'fontSize' | 'box'>) {
  const fontSize = overlayClip.fontSize ?? overlayClip.box.height * legacyFontSizePerBoxHeight;
  return clamp(Number.isFinite(fontSize) ? fontSize : defaultTextOverlayFontSize, minTextOverlayFontSize, maxTextOverlayFontSize);
}

/** A text's look: unset fields are the original white Arial with a soft shadow. */
export type TextOverlayStyle = Pick<TextOverlayClip, 'fontFamily' | 'bold' | 'italic' | 'underline' | 'color' | 'outline'>;

export const defaultTextOverlayColor = '#ffffff';

/** The text's font, then Arial where the PC doesn't have it (a project opened on another PC). */
export function getTextOverlayFontFamily(style: TextOverlayStyle) {
  const family = style.fontFamily?.replaceAll(/["\\]/g, '').trim();
  return family != null && family !== '' ? `"${family}", ${defaultTextOverlayFontFamily}` : defaultTextOverlayFontFamily;
}

/** The CSS / canvas font, one string for the layout, the preview and the exported picture. */
export function getTextOverlayFont(style: TextOverlayStyle, fontSizePx: number) {
  return `${style.italic === true ? 'italic ' : ''}${style.bold === true ? 'bold ' : ''}${fontSizePx}px ${getTextOverlayFontFamily(style)}`;
}

/** The outline's full width (half of it outside the letters): readable on busy game footage without swallowing them. */
export const getTextOverlayOutlineWidth = (fontSizePx: number) => Math.max(1, fontSizePx * 0.1);
/** The underline: under the baseline, as thick as a stroke of the letters. */
export const getTextOverlayUnderline = (fontSizePx: number) => ({ offset: fontSizePx * 0.1, thickness: Math.max(1, fontSizePx * 0.06) });

type MeasureContext = Pick<CanvasRenderingContext2D, 'font' | 'measureText'>;

let sharedMeasureContext: CanvasRenderingContext2D | undefined;
function getMeasureContext() {
  sharedMeasureContext ??= document.createElement('canvas').getContext('2d') ?? undefined;
  if (sharedMeasureContext == null) throw new Error('Failed to create text measuring canvas');
  return sharedMeasureContext;
}

type BaselineContext = Pick<CanvasRenderingContext2D, 'font' | 'measureText' | 'textBaseline'>;

/**
 * How far below a line's top its letters stand: where the browser puts the baseline in the preview (the font's ascent,
 * below half of the line's extra height). The exported picture draws each line there too, so it matches the preview
 * whatever the font (drawing from the em box's top, as before Beta 7, sat a little higher, most visibly in some fonts).
 */
export function getTextOverlayBaselineFromTop(style: TextOverlayStyle, fontSizePx: number, givenContext?: BaselineContext) {
  const ctx = givenContext ?? getMeasureContext();
  ctx.font = getTextOverlayFont(style, fontSizePx);
  const { textBaseline: previousBaseline } = ctx;
  ctx.textBaseline = 'alphabetic';
  const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ctx.measureText('Hg');
  ctx.textBaseline = previousBaseline;
  return ((fontSizePx * textOverlayLineHeight) - (ascent + descent)) / 2 + ascent;
}

/** Where a text's underlines go (video pixels from its box's top left): one geometry for the preview and the export. */
export function getTextOverlayUnderlineRects({ lines, fontSizePx, style, paddingX, paddingY, lineHeightPx, ctx: givenContext }: {
  lines: string[],
  fontSizePx: number,
  style: TextOverlayStyle,
  paddingX: number,
  paddingY: number,
  lineHeightPx: number,
  ctx?: BaselineContext | undefined,
}) {
  const ctx = givenContext ?? getMeasureContext();
  const baselineFromTop = getTextOverlayBaselineFromTop(style, fontSizePx, ctx);
  const { offset, thickness } = getTextOverlayUnderline(fontSizePx);
  return lines.flatMap((line, index) => {
    const { width } = ctx.measureText(line);
    return width > 0 ? [{ x: paddingX, y: paddingY + (index * lineHeightPx) + baselineFromTop + offset, width, height: thickness }] : [];
  });
}

/**
 * Wraps text to the box width at a fixed font size. The box grows to fit every line, so the
 * editor preview and the exported image share one layout (all values in video pixels).
 */
export function layoutTextOverlay({ text, widthPx, fontSizePx, style = {}, ctx: measureContext }: {
  text: string,
  widthPx: number,
  fontSizePx: number,
  style?: TextOverlayStyle | undefined,
  ctx?: MeasureContext | undefined,
}) {
  const paddingX = fontSizePx * 0.35;
  const paddingY = fontSizePx * 0.2;
  const ctx = measureContext ?? getMeasureContext();
  ctx.font = getTextOverlayFont(style, fontSizePx);
  const lines = wrapTextLines({ ctx, text, maxWidth: Math.max(1, widthPx - (paddingX * 2)) });
  const lineHeightPx = fontSizePx * textOverlayLineHeight;
  return { lines, lineHeightPx, paddingX, paddingY, heightPx: (lines.length * lineHeightPx) + (paddingY * 2) };
}

/**
 * `layoutTextOverlay` keeping each text's last layout (by `id`), for the preview: moving one text doesn't measure the
 * words of all of them again. Measured again when its words, size, width or font change; its colours don't matter.
 */
export function createTextOverlayLayouts() {
  const kept = new Map<string, { key: string, layout: ReturnType<typeof layoutTextOverlay> }>();
  return (id: string, options: Parameters<typeof layoutTextOverlay>[0]) => {
    const { text, widthPx, fontSizePx, style = {} } = options;
    const key = [widthPx, fontSizePx, getTextOverlayFont(style, fontSizePx), text].join('\n');
    const last = kept.get(id);
    if (last?.key === key) return last.layout;
    const layout = layoutTextOverlay(options);
    kept.set(id, { key, layout });
    return layout;
  };
}

/**
 * Where in the text a point of its box falls (video pixels from the box's top left), from the same layout the box and
 * the export use: the line under it, then the letter boundary nearest it. For a click that starts typing: the
 * browser's own answer for a text box counts within the clicked line only.
 */
export function getTextOverlayOffsetAt({ text, widthPx, fontSizePx, x, y, style = {}, ctx: measureContext }: {
  text: string,
  widthPx: number,
  fontSizePx: number,
  x: number,
  y: number,
  style?: TextOverlayStyle | undefined,
  ctx?: MeasureContext | undefined,
}) {
  const paddingX = fontSizePx * 0.35;
  const paddingY = fontSizePx * 0.2;
  const ctx = measureContext ?? getMeasureContext();
  ctx.font = getTextOverlayFont(style, fontSizePx);
  const lines = wrapTextLinesAt({ ctx, text, maxWidth: Math.max(1, widthPx - (paddingX * 2)) });
  const lineHeightPx = fontSizePx * textOverlayLineHeight;
  const line = lines[clamp(Math.floor((y - paddingY) / lineHeightPx), 0, lines.length - 1)]!;
  // Between whole characters as seen (an emoji, a letter with its accent), never inside one.
  const boundaries = [0, ...[...graphemes.segment(line.text)].map(({ index, segment }) => index + segment.length)];
  let best = 0;
  let bestDistance = Infinity;
  for (const index of boundaries) {
    const distance = Math.abs(ctx.measureText(line.text.slice(0, index)).width - (x - paddingX));
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return line.start + best;
}

/** Box height (fraction of video height) that fits the clip's text; also pins the font size. */
export function fitTextOverlayBox(overlayClip: TextOverlayClip, videoWidth: number, videoHeight: number, ctx?: MeasureContext): TextOverlayClip {
  const fontSize = getOverlayFontSize(overlayClip);
  const { heightPx } = layoutTextOverlay({ text: overlayClip.text, widthPx: overlayClip.box.width * videoWidth, fontSizePx: fontSize * videoHeight, style: overlayClip, ctx });
  return { ...overlayClip, fontSize, box: { ...overlayClip.box, height: Math.min(1, heightPx / videoHeight) } };
}

export async function renderTextOverlayPng({
  text,
  width,
  fontSize,
  style = {},
}: {
  text: string,
  width: number,
  fontSize: number,
  style?: TextOverlayStyle | undefined,
}) {
  const { lines, lineHeightPx, paddingX, paddingY, heightPx } = layoutTextOverlay({ text, widthPx: width, fontSizePx: fontSize, style });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(8, Math.round(width));
  canvas.height = Math.max(8, Math.ceil(heightPx));

  const ctx = canvas.getContext('2d');
  if (ctx == null) throw new Error('Failed to create text overlay canvas');

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = getTextOverlayFont(style, fontSize);
  ctx.textAlign = 'left';
  const baselineFromTop = getTextOverlayBaselineFromTop(style, fontSize, ctx);
  ctx.textBaseline = 'alphabetic';
  const baselineOf = (index: number) => paddingY + (index * lineHeightPx) + baselineFromTop;
  const setShadow = (on: boolean) => {
    ctx.shadowColor = on ? 'rgba(0, 0, 0, 0.9)' : 'transparent';
    ctx.shadowBlur = on ? Math.max(2, fontSize * 0.12) : 0;
    ctx.shadowOffsetX = on ? Math.max(1, fontSize * 0.04) : 0;
    ctx.shadowOffsetY = on ? Math.max(1, fontSize * 0.04) : 0;
  };
  // The soft shadow goes under whatever is drawn first: the outline when there is one, else the letters.
  setShadow(true);
  if (style.outline != null) {
    ctx.strokeStyle = style.outline;
    ctx.lineWidth = getTextOverlayOutlineWidth(fontSize);
    ctx.lineJoin = 'round';
    lines.forEach((line, index) => ctx.strokeText(line, paddingX, baselineOf(index)));
    setShadow(false);
  }
  ctx.fillStyle = style.color ?? 'rgba(255, 255, 255, 0.98)';
  lines.forEach((line, index) => ctx.fillText(line, paddingX, baselineOf(index)));
  if (style.underline === true) {
    getTextOverlayUnderlineRects({ lines, fontSizePx: fontSize, style, paddingX, paddingY, lineHeightPx, ctx })
      .forEach((rect) => ctx.fillRect(rect.x, rect.y, rect.width, rect.height));
  }

  // Encoded off the main thread (toDataURL blocked it, then went through base64 and back).
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (blob == null) throw new Error('Failed to encode text overlay image');
  return new Uint8Array(await blob.arrayBuffer());
}

export function sanitizeOverlayClip(overlayClip: OverlayClip, fileDuration?: number): OverlayClip {
  const safeDuration = fileDuration != null && Number.isFinite(fileDuration) && fileDuration > 0 ? fileDuration : undefined;
  const clampedStart = Math.max(0, Math.min(overlayClip.start, safeDuration != null ? Math.max(0, safeDuration - minTextOverlayDuration) : overlayClip.start));
  const maxEnd = safeDuration != null ? safeDuration : Number.POSITIVE_INFINITY;
  const desiredEnd = Math.max(clampedStart + minTextOverlayDuration, overlayClip.end);
  const clampedEnd = Math.min(desiredEnd, maxEnd);
  const clampBox = (box: OverlayBox) => clampOverlayBox({
    x: clampOverlayNumber(box.x),
    y: clampOverlayNumber(box.y),
    width: clampOverlayNumber(box.width),
    height: clampOverlayNumber(box.height),
  });
  if (overlayClip.type === 'magnify') return { ...overlayClip, start: clampedStart, end: clampedEnd, source: clampBox(overlayClip.source), box: clampBox(overlayClip.box) };
  return {
    ...overlayClip,
    start: clampedStart,
    end: clampedEnd,
    text: overlayClip.text,
    ...(overlayClip.fontSize != null ? { fontSize: getOverlayFontSize(overlayClip) } : {}),
    box: clampOverlayBox({
      x: clampOverlayNumber(overlayClip.box.x),
      y: clampOverlayNumber(overlayClip.box.y),
      width: clampOverlayNumber(overlayClip.box.width),
      height: clampOverlayNumber(overlayClip.box.height),
    }),
  };
}
