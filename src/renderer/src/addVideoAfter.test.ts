import { describe, expect, it } from 'vitest';

import type { FFprobeStream } from '../../common/ffprobe';
import { getJoinedName, getJoinedStreams } from './addVideoAfter';

const video = (extra: Partial<FFprobeStream> = {}) => ({ index: 0, codec_type: 'video', codec_name: 'av1', width: 1440, height: 1080, pix_fmt: 'yuv420p', profile: 'Main', level: 13, r_frame_rate: '30/1', time_base: '1/90000', ...extra }) as FFprobeStream;
const audio = (extra: Partial<FFprobeStream> = {}) => ({ index: 1, codec_type: 'audio', codec_name: 'aac', sample_fmt: 'fltp', sample_rate: '48000', channels: 2, profile: 'LC', time_base: '1/48000', ...extra }) as FFprobeStream;

const canAddVideoAfter = (...args: Parameters<typeof getJoinedStreams>) => getJoinedStreams(...args) != null;

describe('getJoinedStreams', () => {
  it('takes a video recorded the same way', () => {
    expect(canAddVideoAfter([video(), audio()], [video(), audio()])).toBe(true);
  });

  it('refuses another size, frame rate or codec', () => {
    expect(canAddVideoAfter([video(), audio()], [video({ width: 1920 }), audio()])).toBe(false);
    expect(canAddVideoAfter([video(), audio()], [video({ r_frame_rate: '60/1' }), audio()])).toBe(false);
    expect(canAddVideoAfter([video(), audio()], [video({ codec_name: 'hevc' }), audio()])).toBe(false);
    expect(canAddVideoAfter([video(), audio()], [video(), audio({ sample_rate: '44100' })])).toBe(false);
  });

  it('refuses a different set of tracks', () => {
    // A game track and a microphone track against one track.
    expect(canAddVideoAfter([video(), audio(), audio({ index: 2 })], [video(), audio()])).toBe(false);
    expect(canAddVideoAfter([video(), audio()], [audio()])).toBe(false);
    expect(canAddVideoAfter([audio()], [audio()])).toBe(false);
  });

  it('counts every track, cover art and data too (the join takes them all)', () => {
    const cover = video({ index: 2, codec_name: 'mjpeg', disposition: { attached_pic: 1 } as FFprobeStream['disposition'] });
    expect(canAddVideoAfter([video(), audio(), cover], [video(), audio()])).toBe(false);
    expect(canAddVideoAfter([video(), audio(), cover], [video(), audio(), cover])).toBe(true);
    const data = { index: 2, codec_type: 'data', codec_name: 'bin_data' } as FFprobeStream;
    expect(canAddVideoAfter([video(), audio(), data], [video(), audio()])).toBe(false);
    expect(canAddVideoAfter([cover, audio()], [cover, audio()])).toBe(false);
  });

  it('joins an iPhone video and one without its spatial audio on what both have', () => {
    const spatial = { index: 2, codec_type: 'audio', codec_name: 'apple_apac', undecodable: true } as FFprobeStream;
    const data = { index: 3, codec_type: 'data', codec_tag_string: 'mebx' } as FFprobeStream;
    const iphone = [video(), audio(), spatial, data];
    const ordinary = [video(), audio()];
    expect(getJoinedStreams(iphone, iphone)).toEqual(iphone);
    expect(getJoinedStreams(iphone, ordinary)).toEqual(ordinary);
    expect(getJoinedStreams(ordinary, iphone)).toEqual(ordinary);
    expect(getJoinedStreams(iphone, [video({ width: 1920 }), audio()])).toBeUndefined();
    // Its only sound: the other video's has nothing to go after.
    expect(getJoinedStreams([video(), { ...spatial, index: 1 }], ordinary)).toBeUndefined();
  });
});

describe('getJoinedName', () => {
  it('names both', () => {
    expect(getJoinedName('Valorant 2026.10.19 - 21.51.16', 'Valorant 2026.10.19 - 22.03.44')).toBe('Valorant 2026.10.19 - 21.51.16 + Valorant 2026.10.19 - 22.03.44');
  });

  it('stays short', () => {
    const name = getJoinedName('a'.repeat(90), 'b'.repeat(40));
    expect(name.length).toBeLessThanOrEqual(100);
    expect(name.endsWith(' + 1')).toBe(true);
  });
});
