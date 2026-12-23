import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';

import getSegmentCardDetails from './segmentCardDetails';
import type { SegmentBase } from './types';

const t = ((key: string, values: Record<string, unknown> = {}) => key.replaceAll(/{{(\w+)}}/g, (_, name: string) => String(values[name]))) as unknown as TFunction;

const details = (seg: Partial<SegmentBase>, options: { simpleMode?: boolean, duration?: number | undefined, frameCount?: number | undefined, sizeStr?: string | undefined } = {}) => getSegmentCardDetails({
  seg: { start: 48, end: 56.85, ...seg },
  simpleMode: false,
  timeStr: 'the times',
  duration: 8.85,
  frameCount: 531,
  sizeStr: '1.2 MB',
  formatTimecode: ({ seconds }) => `0:0${seconds.toFixed(3)}`,
  t,
  ...options,
});

describe('advanced mode', () => {
  it('has the length, frames and size, and the times only under a name', () => {
    expect(details({})).toEqual(['0:08.850 · 531 frames · ~1.2 MB']);
    expect(details({ name: 'Clutch' })).toEqual(['the times', '0:08.850 · 531 frames · ~1.2 MB']);
  });

  it('says what is changed on the segment', () => {
    expect(details({ speed: 0.5, crop: { x: 0, y: 0, width: 0.5, height: 0.5 }, audioGainDb: -6 }).at(-1)).toBe('Speed 50% · Cropped · Volume 50%');
    expect(details({ audioMuted: true, audioGainDb: -6 }).at(-1)).toBe('Muted');
    expect(details({ speed: 1, audioGainDb: 0, audioMuted: false })).toHaveLength(1);
  });

  it('leaves out what is not known, and everything for an unnamed marker', () => {
    expect(details({}, { sizeStr: undefined, frameCount: undefined })).toEqual(['0:08.850 · ? frames']);
    expect(details({ end: undefined }, { duration: undefined })).toEqual([]);
  });
});

describe('the simple editor', () => {
  it('has one line: times under a name, length, speed and crop', () => {
    expect(details({ name: 'Clutch', speed: 0.5, crop: { x: 0, y: 0, width: 0.5, height: 0.5 }, audioGainDb: -6 }, { simpleMode: true, duration: 25 })).toEqual(['the times · 25.0 s · 50% · Cropped']);
    expect(details({}, { simpleMode: true, duration: 25 })).toEqual(['25.0 s']);
  });
});
