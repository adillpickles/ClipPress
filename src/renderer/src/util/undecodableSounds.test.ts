import { describe, expect, test, vi } from 'vitest';

import { hasUncheckedSound, markUndecodableSounds } from './undecodableSounds';
import type { FFprobeStream } from '../../../common/ffprobe';

const stream = (index: number, extra: Partial<FFprobeStream>) => ({ index, ...extra }) as FFprobeStream;
const video = stream(0, { codec_type: 'video', codec_name: 'h264' });
const aac = stream(1, { codec_type: 'audio', codec_name: 'aac', sample_fmt: 'fltp' });
const spatial = stream(2, { codec_type: 'audio', codec_name: 'apple_apac' });
const data = stream(3, { codec_type: 'data' });

// As ffprobe prints it for an iPhone recording.
const stderr = [
  '  Stream #0:2[0x3](und): Audio: apple_apac (apac / 0x63617061), 48000 Hz, 4 channels, 387 kb/s',
  'Unsupported codec with id 86125 for input stream 2',
  'Unsupported codec with id 0 for input stream 3',
].join('\r\n');

describe('markUndecodableSounds', () => {
  test('marks the sound ffprobe has no decoder for, and nothing else', () => {
    expect(markUndecodableSounds([video, aac, spatial, data], () => stderr)).toEqual([video, aac, { ...spatial, undecodable: true }, data]);
  });

  test('a sound without a sample format that has a decoder is said to be fine', () => {
    expect(markUndecodableSounds([video, spatial], () => '')[1]).toEqual({ ...spatial, undecodable: false });
    // Track 12 isn't track 1.
    expect(markUndecodableSounds([video, { ...spatial, index: 1 }], () => 'Unsupported codec with id 5 for input stream 12')[1]?.undecodable).toBe(false);
  });

  test("an ordinary recording isn't looked at any further", () => {
    const getStderr = vi.fn(() => stderr);
    const streams = [video, aac, data];
    expect(markUndecodableSounds(streams, getStderr)).toBe(streams);
    expect(getStderr).not.toHaveBeenCalled();
  });

  test('a probe saved earlier is made again only when it has such a sound', () => {
    expect(hasUncheckedSound([video, aac, data])).toBe(false);
    expect(hasUncheckedSound([video, aac, spatial])).toBe(true);
    expect(hasUncheckedSound(markUndecodableSounds([video, aac, spatial], () => stderr))).toBe(false);
    expect(hasUncheckedSound(markUndecodableSounds([video, aac, spatial], () => ''))).toBe(false);
  });
});
