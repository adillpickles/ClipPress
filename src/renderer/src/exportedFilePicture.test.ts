import { describe, expect, it } from 'vitest';

import { getLastJpeg, hasNoPicture, parseExportedDuration } from './exportedFilePicture';

describe('getLastJpeg', () => {
  const first = [0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 0xFF, 0x00, 3, 0xFF, 0xD9];
  const second = [0xFF, 0xD8, 0xFF, 0xE0, 9, 0xFF, 0xD9];

  it('gives the only one', () => {
    expect([...getLastJpeg(new Uint8Array(first))]).toEqual(first);
  });

  it('gives the last of two', () => {
    expect([...getLastJpeg(new Uint8Array([...first, ...second]))]).toEqual(second);
  });
});

describe('parseExportedDuration', () => {
  const log = (duration: string) => `Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'C:\\Clips\\Clip 1.mp4':\r\n  Metadata:\r\n    encoder         : Lavf62\r\n  Duration: ${duration}, start: 0.000000, bitrate: 11 kb/s\r\n`;

  it('reads the length', () => {
    expect(parseExportedDuration(log('00:00:05.62'))).toBeCloseTo(5.62);
    expect(parseExportedDuration(log('01:02:03.45'))).toBeCloseTo(3723.45);
  });

  it('leaves one that may be rounded up into the next tenth to ffprobe', () => {
    expect(parseExportedDuration(log('00:00:05.60'))).toBeUndefined();
    expect(parseExportedDuration(log('00:01:00.00'))).toBeUndefined();
  });

  it('leaves one shown in hundredths, or not said, to ffprobe', () => {
    expect(parseExportedDuration(log('00:00:00.05'))).toBeUndefined();
    expect(parseExportedDuration(log('N/A'))).toBeUndefined();
    expect(parseExportedDuration('')).toBeUndefined();
  });
});

describe('hasNoPicture', () => {
  const sound = '  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo\n';

  it('is so for a file with sound only', () => {
    expect(hasNoPicture(sound)).toBe(true);
  });

  it('is not so with a picture, or when nothing is known', () => {
    expect(hasNoPicture(`  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1920x1080\n${sound.replace('#0:0', '#0:1')}`)).toBe(false);
    expect(hasNoPicture('')).toBe(false);
  });
});
