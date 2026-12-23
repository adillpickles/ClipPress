import { describe, expect, it } from 'vitest';

import getWaveformSeek from './waveformSeek.js';

describe('getWaveformSeek', () => {
  it('seeks a little early before the input, and the rest after it', () => {
    expect(getWaveformSeek({ start: 780, formatName: 'mov,mp4,m4a,3gp,3g2,mj2' })).toEqual({ inputSeek: 775, outputSeek: 5 });
    expect(getWaveformSeek({ start: 60, formatName: 'matroska,webm' })).toEqual({ inputSeek: 55, outputSeek: 5 });
  });

  it('never seeks before the start of the recording', () => {
    expect(getWaveformSeek({ start: 0, formatName: 'mpegts' })).toEqual({ inputSeek: 0, outputSeek: 0 });
    expect(getWaveformSeek({ start: 3, formatName: 'mpegts' })).toEqual({ inputSeek: 0, outputSeek: 3 });
  });

  it('reads from the start where a seek isn\'t exact, or the format isn\'t known', () => {
    expect(getWaveformSeek({ start: 780, formatName: 'avi' })).toEqual({ inputSeek: 0, outputSeek: 780 });
    expect(getWaveformSeek({ start: 780, formatName: undefined })).toEqual({ inputSeek: 0, outputSeek: 780 });
  });
});
