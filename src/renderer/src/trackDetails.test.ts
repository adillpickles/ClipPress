import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { FileStream } from './ffmpeg';
import type getTrackDetailsType from './trackDetails';

// ./ffmpeg reaches Electron through `window.require` as it loads; only its frame rate helper is used here.
let getTrackDetails: typeof getTrackDetailsType;
beforeAll(async () => {
  const electronStub: object = new Proxy(() => electronStub, { get: (_target, key) => (key === 'then' ? undefined : electronStub) });
  vi.stubGlobal('window', { require: () => electronStub, process: {}, startupInfo: {} });
  ({ default: getTrackDetails } = await import('./trackDetails'));
});

const options = {
  language: undefined,
  fileDuration: 12,
  formatDuration: (seconds: number) => `${seconds}s`,
  formatFrames: (count: number) => `${count} frames`,
};
const makeStream = (stream: Partial<FileStream>) => ({ codec_tag: '0x0000', ...stream }) as FileStream;

describe('getTrackDetails', () => {
  it('describes a video track', () => {
    const stream = makeStream({ codec_type: 'video', codec_name: 'h264', codec_tag: '0x31637661', codec_tag_string: 'avc1', width: 1280, height: 720, avg_frame_rate: '60/1', r_frame_rate: '60/1', duration: '10.5', nb_frames: '630', bit_rate: '8000000' });
    expect(getTrackDetails(stream, options)).toEqual(['h264 (avc1)', '1280×720', '60 fps', '10.5s', '630 frames', '8 Mbit']);
  });

  it('describes a sound track, with its language and no frame rate', () => {
    const stream = makeStream({ codec_type: 'audio', codec_name: 'aac', channels: 2, channel_layout: 'stereo', sample_rate: '48000', bit_rate: '191500' });
    expect(getTrackDetails(stream, { ...options, language: 'eng' })).toEqual(['aac', 'eng', 'stereo', '12s', '192 kbps']);
  });

  it('counts the channels when their layout is unknown', () => {
    expect(getTrackDetails(makeStream({ codec_type: 'audio', codec_name: 'pcm_s16le', channels: 6 }), options)).toContain('6c');
  });

  it('leaves out what is not known', () => {
    expect(getTrackDetails(makeStream({ codec_type: 'data' }), { ...options, fileDuration: undefined })).toEqual(['?']);
  });
});
