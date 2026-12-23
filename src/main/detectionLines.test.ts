import { describe, expect, it } from 'vitest';

import { parseBlackScene, parseSilence } from './detectionLines';

describe('parseBlackScene', () => {
  it('reads the lines of older and newer versions of FFmpeg', () => {
    expect(parseBlackScene('[blackdetect @ 0x55d0c8a0b2c0] black_start:0 black_end:3 black_duration:3')).toEqual({ start: 0, end: 3 });
    expect(parseBlackScene('[Parsed_blackdetect_0 @ 0000022b51a9b240] black_start:5 black_end:6.96 black_duration:1.96')).toEqual({ start: 5, end: 6.96 });
  });

  it('leaves other lines alone', () => {
    expect(parseBlackScene('[Parsed_silencedetect_0 @ 0000022d750c0e40] silence_end: 10 | silence_duration: 10')).toBeUndefined();
    expect(parseBlackScene('frame=  100 fps= 25 q=-0.0 size=N/A time=00:00:04.00 bitrate=N/A speed=8x')).toBeUndefined();
    expect(parseBlackScene('[Parsed_blackdetect_0 @ 0000022b51a9b240] black_start:3 black_end:3 black_duration:0')).toBeUndefined();
  });
});

describe('parseSilence', () => {
  it('reads the lines of older and newer versions of FFmpeg', () => {
    expect(parseSilence('[silencedetect @ 0x55d0c8a0b2c0] silence_end: 10 | silence_duration: 4')).toEqual({ start: 6, end: 10 });
    expect(parseSilence('[Parsed_silencedetect_0 @ 0000022d750c0e40] silence_end: 12.5 | silence_duration: 2.5')).toEqual({ start: 10, end: 12.5 });
  });

  it('keeps a silence from the very start whose rounded length is a hair longer than its end', () => {
    expect(parseSilence('[Parsed_silencedetect_0 @ 0000022d750c0e40] silence_end: 123.456 | silence_duration: 123.457')).toEqual({ start: 0, end: 123.456 });
  });

  it('leaves other lines alone', () => {
    expect(parseSilence('[Parsed_silencedetect_0 @ 0000022d750c0e40] silence_start: 0')).toBeUndefined();
  });
});
