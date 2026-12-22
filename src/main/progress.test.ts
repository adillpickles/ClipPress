// eslint-disable-next-line import/no-extraneous-dependencies
import { describe, expect, test } from 'vitest';
import { createProgressFilter, parseFfmpegProgressLine } from './progress';

describe('parseFfmpegProgressLine', () => {
  test('parse video', () => {
    const str = 'frame= 2285 fps=135 q=4.0 Lsize=N/A time=00:01:31.36 bitrate=N/A speed=5.38x    ';
    expect(parseFfmpegProgressLine({ line: str, duration: 60 + 31.36 })).toBe(1);
  });
  test('parse video with elapsed', () => {
    const str = 'frame=    4 fps=0.3 q=-0.0 size=N/A time=00:01:02.12 bitrate=N/A speed=4.93x elapsed=0:00:12.59';
    expect(parseFfmpegProgressLine({ line: str, duration: 100 })).toBe(0.6212);
  });
  test('parse audio 0', () => {
    const str = 'size=       0kB time=00:00:00.00 bitrate=N/A speed=N/A    ';
    expect(parseFfmpegProgressLine({ line: str, duration: 1 })).toBe(0);
  });
  test('parse audio 32.02', () => {
    const str = 'size=     501kB time=00:00:32.02 bitrate= 128.2kbits/s speed=2.29e+03x    ';
    expect(parseFfmpegProgressLine({ line: str, duration: 32.02 })).toBe(1);
  });
  test('ignore N/A time', () => {
    const str = 'frame=   19 fps=0.0 q=0.0 size=N/A time=N/A bitrate=N/A speed=N/A    ';
    expect(parseFfmpegProgressLine({ line: str, duration: 100 })).toBeUndefined();
  });
  test.each(['5', '50', '500', '500000'])('parses fractional seconds with %s digits', (fraction) => {
    expect(parseFfmpegProgressLine({ line: `size=0kB time=00:00:01.${fraction} bitrate=N/A `, duration: 3 })).toBe(0.5);
  });
});

describe('createProgressFilter', () => {
  const send = (reports: number[]) => reports.filter(createProgressFilter());

  test('sends every report that moves the bar, and the end', () => {
    expect(send([0.01, 0.02, 0.0202, 0.5, 0.99999, 1])).toEqual([0.01, 0.02, 0.0202, 0.5, 0.99999, 1]);
  });
  test('leaves out what changes nothing', () => {
    expect(send([0, 0, 0.01, 0.01, 0.01003, 1, 1])).toEqual([0.01, 1]);
  });
  test('never falls behind by more than it leaves out at once', () => {
    let shown = 0;
    const isVisible = createProgressFilter();
    for (let i = 1; i <= 100000; i += 1) {
      const progress = i / 100000;
      if (isVisible(progress)) shown = progress;
      expect(Math.abs(progress - shown)).toBeLessThan(0.0001);
    }
  });
  test('sends a step back', () => {
    expect(send([0.5, 0.2])).toEqual([0.5, 0.2]);
  });
});
