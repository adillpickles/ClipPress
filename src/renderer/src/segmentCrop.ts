export interface SegmentCrop {
  x: number,
  y: number,
  width: number,
  height: number,
}

export type CropCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
/** Up to 1600%: enough for one camera at the top of a video-call recording (Beta 6.1; it was 400%). */
export const minCropSize = 1 / 16;
const maxCropZoom = 1 / minCropSize;
export const fullFrameCrop: SegmentCrop = { x: 0, y: 0, width: 1, height: 1 };
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
const sameRatio = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * The shape of the whole export (Beta 7): the recording's own, or one made for phones and feeds. A crop's sides are
 * fractions of the recording's, so the recording's own shape is equal fractions (a ratio of 1), and another shape is
 * the fractions in another ratio (`getCropShapeRatio`). Every clip's crop has the export's ratio.
 */
export const cropShapes = ['original', '9:16', '1:1', '4:5', '16:9'] as const;
export type CropShape = typeof cropShapes[number];

const shapeAspects: Record<Exclude<CropShape, 'original'>, number> = { '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 };

/** The width over height of the exported picture. */
export function getCropShapeAspect(shape: CropShape, sourceWidth: number, sourceHeight: number) {
  return shape === 'original' ? sourceWidth / sourceHeight : shapeAspects[shape];
}

/** The crop's width over its height, in fractions of the recording: 1 for the recording's own shape. */
export function getCropShapeRatio(shape: CropShape, sourceWidth: number, sourceHeight: number) {
  if (shape === 'original' || sourceWidth <= 0 || sourceHeight <= 0) return 1;
  return getCropShapeAspect(shape, sourceWidth, sourceHeight) / (sourceWidth / sourceHeight);
}

/** Shapes worth offering for this recording: Wide only when it isn't wide already. */
export function getCropShapeOptions(sourceWidth: number, sourceHeight: number) {
  const wide = sourceHeight > 0 && Math.abs(sourceWidth / sourceHeight - 16 / 9) < 0.02;
  return cropShapes.filter((shape) => !(shape === '16:9' && wide));
}

const getCropRatio = (crop: SegmentCrop) => crop.width / crop.height;

/** The tallest a crop of this ratio can be: the whole height, unless it's wider than the recording. */
const getMaxCropHeight = (ratio: number) => Math.min(1, 1 / ratio);
/** Neither side smaller than a sixteenth of the recording's. */
const getMinCropHeight = (ratio: number) => Math.max(minCropSize, minCropSize / ratio);

/** Keeps a crop inside the recording, at its own ratio (equal sides keep the recording's shape). */
export function clampSegmentCrop(crop: SegmentCrop): SegmentCrop {
  const ratio = getCropRatio(crop);
  const height = clamp(crop.height, getMinCropHeight(ratio), getMaxCropHeight(ratio));
  const width = sameRatio(ratio, 1) ? height : height * ratio;
  return { x: clamp(crop.x, 0, 1 - width), y: clamp(crop.y, 0, 1 - height), width, height };
}

/**
 * A clip's crop for a shape: as it is when it already has that ratio, else the same zoom and middle in the new shape,
 * and the largest crop in the middle for a clip without one.
 */
export function fitCropToRatio(crop: SegmentCrop | undefined, ratio: number): SegmentCrop {
  if (crop != null && sameRatio(getCropRatio(crop), ratio)) return clampSegmentCrop(crop);
  const maxHeight = getMaxCropHeight(ratio);
  const zoom = crop != null ? getMaxCropHeight(getCropRatio(crop)) / crop.height : 1;
  const height = clamp(maxHeight / zoom, getMinCropHeight(ratio), maxHeight);
  const width = sameRatio(ratio, 1) ? height : height * ratio;
  const middleX = crop != null ? crop.x + crop.width / 2 : 0.5;
  const middleY = crop != null ? crop.y + crop.height / 2 : 0.5;
  return clampSegmentCrop({ x: middleX - width / 2, y: middleY - height / 2, width, height });
}

export function getSegmentCrop(segment: { crop?: SegmentCrop | undefined }) {
  return segment.crop != null ? clampSegmentCrop(segment.crop) : fullFrameCrop;
}

export function isSameSegmentCrop(a: SegmentCrop, b: SegmentCrop) {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function hasSegmentCrop(segment: { crop?: SegmentCrop | undefined }) {
  const crop = getSegmentCrop(segment);
  return crop.width < 1 - 1e-9 || crop.height < 1 - 1e-9;
}

/** How far the crop is zoomed in: 1 at the largest crop of its shape. */
export function getCropZoom(crop: SegmentCrop) {
  return getMaxCropHeight(getCropRatio(crop)) / crop.height;
}

/** The largest crop of the same shape, in the middle: what Reset goes back to. */
export function getFullCrop(crop: SegmentCrop) {
  return fitCropToRatio(undefined, getCropRatio(crop));
}

export function moveSegmentCrop(crop: SegmentCrop, deltaX: number, deltaY: number) {
  return clampSegmentCrop({ ...crop, x: crop.x + deltaX, y: crop.y + deltaY });
}

export function zoomSegmentCrop(crop: SegmentCrop, zoom: number) {
  const ratio = getCropRatio(crop);
  const height = getMaxCropHeight(ratio) / clamp(zoom, 1, maxCropZoom);
  const width = sameRatio(ratio, 1) ? height : height * ratio;
  return clampSegmentCrop({ x: crop.x + (crop.width - width) / 2, y: crop.y + (crop.height - height) / 2, width, height });
}

/** The zoom − / + buttons step through round numbers, a little further each time. */
const cropZoomStops = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, maxCropZoom];

export function stepCropZoom(zoom: number, direction: 1 | -1) {
  if (direction > 0) return cropZoomStops.find((stop) => stop > zoom + 0.001) ?? maxCropZoom;
  return cropZoomStops.findLast((stop) => stop < zoom - 0.001) ?? 1;
}

/** The zoom slider is logarithmic, so 100–400% keeps half of it however far it goes. */
export const cropZoomSliderSteps = 1000;
export const cropZoomToSlider = (zoom: number) => Math.round((Math.log(clamp(zoom, 1, maxCropZoom)) / Math.log(maxCropZoom)) * cropZoomSliderSteps);
export const sliderToCropZoom = (value: number) => maxCropZoom ** (clamp(value, 0, cropZoomSliderSteps) / cropZoomSliderSteps);

/** A corner drag: the opposite corner stays, and the crop keeps its shape. */
export function resizeSegmentCrop(crop: SegmentCrop, corner: CropCorner, deltaX: number, deltaY: number) {
  const ratio = getCropRatio(crop);
  const right = corner.endsWith('right');
  const bottom = corner.startsWith('bottom');
  const anchorX = right ? crop.x : crop.x + crop.width;
  const anchorY = bottom ? crop.y : crop.y + crop.height;
  const maxHeight = Math.min(bottom ? 1 - anchorY : anchorY, (right ? 1 - anchorX : anchorX) / ratio);
  // Both directions count, the sideways one in the height's terms.
  const height = clamp(crop.height + ((right ? deltaX : -deltaX) / ratio + (bottom ? deltaY : -deltaY)) / 2, Math.min(getMinCropHeight(ratio), maxHeight), maxHeight);
  const width = sameRatio(ratio, 1) ? height : height * ratio;
  return { x: right ? anchorX : anchorX - width, y: bottom ? anchorY : anchorY - height, width, height };
}

const even = (value: number) => Math.max(2, Math.floor(value / 2) * 2);

/** Preview and FFmpeg share even pixel boundaries required by H.264's chroma grid. */
export function getSegmentCropPixels(crop: SegmentCrop, videoWidth: number, videoHeight: number) {
  const frameWidth = even(videoWidth);
  const frameHeight = even(videoHeight);
  const width = even(frameWidth * crop.width);
  const height = even(frameHeight * crop.height);
  const x = Math.min(frameWidth - width, Math.max(0, Math.round((frameWidth * crop.x) / 2) * 2));
  const y = Math.min(frameHeight - height, Math.max(0, Math.round((frameHeight * crop.y) / 2) * 2));
  return { x, y, width, height, frameWidth, frameHeight };
}

/**
 * The exported picture's size for crops of this ratio: the recording's own pixels for its own shape, else the shape
 * at the recording's full height (or width, for a wider one). Never larger than the recording.
 */
export function getCropOutputSize(ratio: number, videoWidth: number, videoHeight: number) {
  const frameWidth = even(videoWidth);
  const frameHeight = even(videoHeight);
  if (sameRatio(ratio, 1)) return { width: frameWidth, height: frameHeight };
  // Every clip of an export must come out the same size, or they can't be joined: a clip's ratio is its width over
  // its height, which differs from the next clip's in the last decimal (810 px could become 809.9999999, then 808).
  const whole = (pixels: number) => even(Math.round(pixels * 1e4) / 1e4);
  if (ratio < 1) return { width: whole(frameWidth * ratio), height: frameHeight };
  return { width: frameWidth, height: whole(frameHeight / ratio) };
}

/** The ratio every clip of an export is cropped to (they share the export's shape): 1 when none is. */
export function getSegmentsCropRatio(segments: readonly object[]) {
  const cropped = segments.find((segment): segment is { crop: SegmentCrop } => 'crop' in segment && segment.crop != null);
  return cropped != null ? getCropRatio(clampSegmentCrop(cropped.crop)) : 1;
}

export function getSegmentCropFilter(segment: { crop?: SegmentCrop | undefined }, videoWidth: number, videoHeight: number) {
  if (!hasSegmentCrop(segment)) return undefined;
  const crop = getSegmentCrop(segment);
  const { x, y, width, height } = getSegmentCropPixels(crop, videoWidth, videoHeight);
  const output = getCropOutputSize(getCropRatio(crop), videoWidth, videoHeight);
  return `crop=${width}:${height}:${x}:${y},scale=${output.width}:${output.height},setsar=1`;
}
