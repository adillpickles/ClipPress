import { describe, expect, it } from 'vitest';

import { cropZoomSliderSteps, cropZoomToSlider, fitCropToRatio, fullFrameCrop, getCropOutputSize, getCropShapeOptions, getCropShapeRatio, getCropZoom, getFullCrop, getSegmentCropFilter, getSegmentCropPixels, getSegmentsCropRatio, hasSegmentCrop, moveSegmentCrop, resizeSegmentCrop, sliderToCropZoom, stepCropZoom, zoomSegmentCrop } from './segmentCrop';
import { createSegment, mapSaveableSegments } from './segments';
import { llcProjectV3Schema } from './types';

describe('segment crop', () => {
  it('zooms around the current frame center and clamps movement inside the source', () => {
    const crop = zoomSegmentCrop(fullFrameCrop, 2);
    expect(crop).toEqual({ x: 0.25, y: 0.25, width: 0.5, height: 0.5 });
    expect(moveSegmentCrop(crop, 10, -10)).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
    expect(zoomSegmentCrop(crop, 1)).toEqual(fullFrameCrop);
  });

  it('anchors the opposite corner and preserves aspect ratio at the edges', () => {
    expect(resizeSegmentCrop(fullFrameCrop, 'bottom-right', -0.5, -0.5)).toEqual({ x: 0, y: 0, width: 0.5, height: 0.5 });
    expect(resizeSegmentCrop(fullFrameCrop, 'top-left', 0.5, 0.5)).toEqual({ x: 0.5, y: 0.5, width: 0.5, height: 0.5 });
    // Down to the smallest crop, a sixteenth of the frame (1600%).
    expect(resizeSegmentCrop(fullFrameCrop, 'top-right', -10, 10)).toEqual({ x: 0, y: 0.9375, width: 0.0625, height: 0.0625 });
    expect(resizeSegmentCrop(fullFrameCrop, 'bottom-left', 10, -10)).toEqual({ x: 0.9375, y: 0, width: 0.0625, height: 0.0625 });
  });

  it('uses the same pixel bounds in preview and export and keeps a consistent output frame', () => {
    const crop = zoomSegmentCrop(fullFrameCrop, 2);
    expect(getSegmentCropPixels(crop, 320, 180)).toEqual({ x: 80, y: 46, width: 160, height: 90, frameWidth: 320, frameHeight: 180 });
    expect(getSegmentCropFilter({ crop }, 320, 180)).toBe('crop=160:90:80:46,scale=320:180,setsar=1');
    const odd = getSegmentCropPixels(crop, 321, 181);
    expect(odd.frameWidth).toBe(320);
    expect(odd.frameHeight).toBe(180);
    expect(getSegmentCropFilter({}, 320, 180)).toBeUndefined();
    expect(hasSegmentCrop({ crop: fullFrameCrop })).toBe(false);
  });

  it('persists a crop with its segment while accepting old projects', () => {
    const crop = zoomSegmentCrop(fullFrameCrop, 2);
    const segment = { ...createSegment({ start: 0, end: 4, crop, speed: 2 }), segColorIndex: 0 };
    const project = llcProjectV3Schema.parse({ version: 3, cutSegments: mapSaveableSegments([segment]) });
    expect(createSegment(project.cutSegments[0]).crop).toEqual(crop);
    expect(llcProjectV3Schema.parse({ version: 3, cutSegments: [{ start: 0, end: 4, name: '' }] }).cutSegments[0]?.crop).toBeUndefined();
    // A crop in another shape (Beta 7) is fine; one that leaves the picture, or has no size, isn't.
    expect(llcProjectV3Schema.parse({ version: 3, cutSegments: [{ start: 0, end: 4, name: '', crop: { x: 0.3, y: 0, width: 0.32, height: 1 } }] }).cutSegments[0]?.crop?.width).toBe(0.32);
    for (const invalid of [{ ...crop, x: 1 }, { ...crop, width: 0 }, { ...crop, y: 0.75 }]) {
      expect(() => llcProjectV3Schema.parse({ version: 3, cutSegments: [{ start: 0, end: 4, name: '', crop: invalid }] })).toThrow();
    }
  });
});

describe('zooming up to 1600%', () => {
  it('zooms in as far as a sixteenth of the frame', () => {
    expect(zoomSegmentCrop(fullFrameCrop, 16).width).toBeCloseTo(1 / 16);
    expect(zoomSegmentCrop(fullFrameCrop, 40).width).toBeCloseTo(1 / 16);
  });

  it('steps the buttons through round zooms', () => {
    expect(stepCropZoom(1, 1)).toBe(1.25);
    expect(stepCropZoom(4, 1)).toBe(5);
    expect(stepCropZoom(4.3, -1)).toBe(4);
    expect(stepCropZoom(12, 1)).toBe(16);
    expect(stepCropZoom(16, 1)).toBe(16);
    expect(stepCropZoom(1.1, -1)).toBe(1);
  });

  it('keeps 100–400% on half of the slider', () => {
    expect(cropZoomToSlider(1)).toBe(0);
    expect(cropZoomToSlider(4)).toBe(cropZoomSliderSteps / 2);
    expect(cropZoomToSlider(16)).toBe(cropZoomSliderSteps);
    expect(sliderToCropZoom(cropZoomToSlider(2.5))).toBeCloseTo(2.5, 2);
  });
});

describe('crop shapes', () => {
  // A 1920 × 1080 recording: 9:16 is a crop 0.316 of its width at full height.
  const vertical = getCropShapeRatio('9:16', 1920, 1080);

  it('works out each shape as fractions of the recording', () => {
    expect(getCropShapeRatio('original', 1920, 1080)).toBe(1);
    expect(vertical).toBeCloseTo((9 / 16) / (16 / 9));
    expect(getCropShapeRatio('1:1', 1920, 1080)).toBeCloseTo(9 / 16);
    // Wide on a 4:3 recording is wider than it: full width, less height.
    expect(getCropShapeRatio('16:9', 1440, 1080)).toBeCloseTo(4 / 3);
  });

  it('offers Wide only when the recording is not wide already', () => {
    expect(getCropShapeOptions(1920, 1080)).not.toContain('16:9');
    expect(getCropShapeOptions(1440, 1080)).toContain('16:9');
  });

  it('gives a clip without a crop the largest one in the middle, and keeps a clip zoom and middle in a new shape', () => {
    const full = fitCropToRatio(undefined, vertical);
    expect(full.height).toBe(1);
    expect(full.width).toBeCloseTo(vertical);
    expect(full.x + full.width / 2).toBeCloseTo(0.5);
    // Zoomed 2× on the left: the vertical crop is half as tall, still on the left.
    const zoomed = fitCropToRatio({ x: 0, y: 0.25, width: 0.5, height: 0.5 }, vertical);
    expect(getCropZoom(zoomed)).toBeCloseTo(2);
    expect(zoomed.x + zoomed.width / 2).toBeCloseTo(0.25);
    // Back to the recording's shape: square fractions again, the same zoom.
    const back = fitCropToRatio(zoomed, 1);
    expect(back.width).toBeCloseTo(back.height);
    expect(getCropZoom(back)).toBeCloseTo(2);
  });

  it('keeps the shape when zooming, resizing and resetting', () => {
    const full = fitCropToRatio(undefined, vertical);
    const zoomed = zoomSegmentCrop(full, 4);
    expect(zoomed.width / zoomed.height).toBeCloseTo(vertical);
    expect(getCropZoom(zoomed)).toBeCloseTo(4);
    const resized = resizeSegmentCrop(zoomed, 'bottom-right', 0.05, 0.1);
    expect(resized.width / resized.height).toBeCloseTo(vertical);
    expect(resized.x).toBeCloseTo(zoomed.x);
    expect(resized.y).toBeCloseTo(zoomed.y);
    expect(getFullCrop(resized)).toEqual(full);
    expect(moveSegmentCrop(full, 1, 0).x + full.width).toBeCloseTo(1);
  });

  it('exports the shape at the recording own pixels, never scaled up', () => {
    expect(getCropOutputSize(1, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(getCropOutputSize(vertical, 1920, 1080)).toEqual({ width: 606, height: 1080 });
    expect(getCropOutputSize(getCropShapeRatio('16:9', 1440, 1080), 1440, 1080)).toEqual({ width: 1440, height: 810 });
    // Every zoom of a shape comes out the same size, so the clips of an export can be joined (2560 x 1440 gave 810 and 808).
    const shape = fitCropToRatio(undefined, getCropShapeRatio('9:16', 2560, 1440));
    for (const zoom of [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12]) {
      expect(getSegmentCropFilter({ crop: zoomSegmentCrop(shape, zoom) }, 2560, 1440)).toMatch(/scale=810:1440,setsar=1$/);
    }
    const crop = fitCropToRatio(undefined, vertical);
    expect(getSegmentCropFilter({ crop }, 1920, 1080)).toBe('crop=606:1080:656:0,scale=606:1080,setsar=1');
    expect(getSegmentsCropRatio([{}, { crop }])).toBeCloseTo(vertical);
    expect(getSegmentsCropRatio([{}])).toBe(1);
  });
});
