import { test, expect } from 'vitest';

import { getEffectiveAvoidNegativeTs, getKeyframeCutSeekCompensation, getMapStreamsArgs, getReadableSounds, getStreamIdsToCopy, isSpareSound } from './streams';
import type { FFprobeStreamDisposition } from '../../../common/ffprobe';
import type { LiteFFprobeStream } from '../types';


const makeDisposition = (override?: Partial<FFprobeStreamDisposition>): FFprobeStreamDisposition => ({
  default: 0,
  dub: 0,
  original: 0,
  comment: 0,
  lyrics: 0,
  karaoke: 0,
  forced: 0,
  hearing_impaired: 0,
  visual_impaired: 0,
  clean_effects: 0,
  attached_pic: 0,
  timed_thumbnails: 0,
  captions: 0,
  descriptions: 0,
  metadata: 0,
  dependent: 0,
  still_image: 0,
  ...override,
});

const streams1: LiteFFprobeStream[] = [
  { index: 0, codec_type: 'video', codec_tag: '0x0000', codec_name: 'mjpeg', time_base: '', disposition: makeDisposition({ attached_pic: 1 }) },
  { index: 1, codec_type: 'audio', codec_tag: '0x6134706d', codec_name: 'aac', time_base: '', disposition: makeDisposition() },
  { index: 2, codec_type: 'video', codec_tag: '0x31637661', codec_name: 'h264', time_base: '', disposition: makeDisposition() },
  { index: 3, codec_type: 'video', codec_tag: '0x0000', codec_name: 'hevc', time_base: '', disposition: makeDisposition() },
  { index: 4, codec_type: 'audio', codec_tag: '0x6134706d', codec_name: 'aac', time_base: '', disposition: makeDisposition() },
  { index: 5, codec_type: 'attachment', codec_tag: '0x0000', codec_name: 'ttf', time_base: '', disposition: makeDisposition() },
  { index: 6, codec_type: 'data', codec_tag: '0x64636d74', codec_name: '', time_base: '', disposition: makeDisposition() },
  { index: 7, codec_type: 'subtitle', codec_tag: '0x0000', codec_name: 'subrip', time_base: '', disposition: makeDisposition() },
];

const path = '/path/to/file';

const allFilesMeta = { [path]: { streams: streams1 } };

// Some files haven't got a valid video codec tag set, so change it to hvc1 (default by ffmpeg is hev1 which doesn't work in QuickTime)
// https://github.com/mifi/lossless-cut/issues/1032
// https://stackoverflow.com/questions/63468587/what-hevc-codec-tag-to-use-with-fmp4-hvc1-or-hev1
// https://stackoverflow.com/questions/32152090/encode-h265-to-hvc1-codec
test('getMapStreamsArgs', () => {
  const outFormat = 'mp4';

  expect(getMapStreamsArgs({
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: streams1.map((stream) => stream.index) }],
    outFormat,
  })).toEqual([
    '-map', '0:0', '-c:0', 'copy',
    '-map', '0:1', '-c:1', 'copy',
    '-map', '0:2', '-c:2', 'copy',
    '-map', '0:3', '-c:3', 'copy', '-tag:3', 'hvc1',
    '-map', '0:4', '-c:4', 'copy',
    '-map', '0:5', '-c:5', 'copy',
    '-map', '0:6', '-c:6', 'copy',
    '-map', '0:7', '-c:7', 'mov_text',
  ]);
});

test('getMapStreamsArgs, HEVC keeps its own tag outside MP4 and MOV', () => {
  expect(getMapStreamsArgs({
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [3] }],
    outFormat: 'matroska',
  })).toEqual(['-map', '0:3', '-c:0', 'copy']);
});

test('getMapStreamsArgs, subtitles to matroska', () => {
  const outFormat = 'matroska';

  const streams: LiteFFprobeStream[] = [
    { index: 0, codec_type: 'subtitle', codec_tag: '0x67337874', codec_name: 'mov_text', time_base: '', disposition: makeDisposition() },
  ];

  expect(getMapStreamsArgs({
    allFilesMeta: { [path]: { streams } },
    copyFileStreams: [{ path, streamIds: streams.map((stream) => stream.index) }],
    outFormat,
  })).toEqual([
    '-map', '0:0', '-c:0', 'srt',
  ]);
});

test('getMapStreamsArgs, disposition', () => {
  const outFormat = 'mp4';

  expect(getMapStreamsArgs({
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [0] }],
    outFormat,
    manuallyCopyDisposition: true,
  })).toEqual([
    '-map', '0:0',
    '-c:0', 'copy',
    '-disposition:0', 'attached_pic',
  ]);
});

test('getMapStreamsArgs, smart cut', () => {
  const outFormat = 'mp4';

  expect(getMapStreamsArgs({
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [1, 2, 4, 5, 6, 7] }], // only 1 video stream and the rest
    outFormat,
    manuallyCopyDisposition: true,
    getVideoArgs: ({ streamIndex, outputIndex }) => {
      if (streamIndex === 2) {
        return [
          `-c:${outputIndex}`, 'h264',
          `-b:${outputIndex}`, '123456789',
        ];
      }
      return undefined;
    },
  })).toEqual([
    '-map', '0:1',
    '-c:0', 'copy',
    '-map', '0:2',
    '-c:1', 'h264',
    '-b:1', '123456789',
    '-map', '0:4',
    '-c:2', 'copy',
    '-map', '0:5',
    '-c:3', 'copy',
    '-map', '0:6',
    '-c:4', 'copy',
    '-map', '0:7',
    '-c:5', 'mov_text',
  ]);
});

test('getStreamIdsToCopy, includeAllStreams false', () => {
  const { streamIdsToCopy, excludedStreamIds } = getStreamIdsToCopy({ streams: streams1, includeAllStreams: false });
  expect(streamIdsToCopy).toEqual([2, 1, 7]);
  expect(excludedStreamIds).toEqual([0, 3, 4, 5, 6]);
});

test('srt output', () => {
  expect(getMapStreamsArgs({
    allFilesMeta: { [path]: { streams: [{ index: 0, codec_type: 'subtitle', codec_tag: '0x67337874', codec_name: 'mov_text', time_base: '', disposition: makeDisposition() }] } },
    copyFileStreams: [{ path, streamIds: [0] }],
    outFormat: 'srt',
  })).toEqual([
    '-map', '0:0', '-c:0', 'srt',
  ]);
});

test('webvtt output', () => {
  expect(getMapStreamsArgs({
    allFilesMeta: { [path]: { streams: [{ index: 0, codec_type: 'subtitle', codec_tag: '0x67337874', codec_name: 'mov_text', time_base: '', disposition: makeDisposition() }] } },
    copyFileStreams: [{ path, streamIds: [0] }],
    outFormat: 'webvtt',
  })).toEqual([
    '-map', '0:0', '-c:0', 'webvtt',
  ]);
});

test('ass output', () => {
  expect(getMapStreamsArgs({
    allFilesMeta: { [path]: { streams: [{ index: 0, codec_type: 'subtitle', codec_tag: '0x67337874', codec_name: 'mov_text', time_base: '', disposition: makeDisposition() }] } },
    copyFileStreams: [{ path, streamIds: [0] }],
    outFormat: 'ass',
  })).toEqual([
    '-map', '0:0', '-c:0', 'ass',
  ]);
});

test('getKeyframeCutSeekCompensation', () => {
  const bFrames = [{ has_b_frames: 2 }, {}];
  const compensation = 3 / 23 + 0.001;

  expect(getKeyframeCutSeekCompensation({ formatName: 'matroska,webm', streams: bFrames, cutFrom: 6 })).toBe(compensation);
  // no B-frames
  expect(getKeyframeCutSeekCompensation({ formatName: 'matroska,webm', streams: [{ has_b_frames: 0 }, {}], cutFrom: 6 })).toBe(0);
  // formats with AVFMT_SEEK_TO_PTS, or not handled
  expect(getKeyframeCutSeekCompensation({ formatName: 'mov,mp4,m4a,3gp,3g2,mj2', streams: bFrames, cutFrom: 6 })).toBe(0);
  expect(getKeyframeCutSeekCompensation({ formatName: undefined, streams: bFrames, cutFrom: 6 })).toBe(0);
  // MPEG-TS seeks differently: the compensation would start its cut one keyframe late
  expect(getKeyframeCutSeekCompensation({ formatName: 'mpegts', streams: bFrames, cutFrom: 6 })).toBe(0);
  // not cutting start
  expect(getKeyframeCutSeekCompensation({ formatName: 'matroska,webm', streams: bFrames, cutFrom: 0 })).toBe(0);
});

// stream 0 of `streams1` is an attached_pic (cover art) mjpeg stream
// https://github.com/mifi/lossless-cut/issues/3009
test('getEffectiveAvoidNegativeTs, downgrades to auto when copying cover art', () => {
  expect(getEffectiveAvoidNegativeTs({
    avoidNegativeTs: 'make_zero',
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [0, 1] }],
  })).toBe('auto');

  expect(getEffectiveAvoidNegativeTs({
    avoidNegativeTs: 'make_non_negative',
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [0, 1] }],
  })).toBe('auto');
});

test('getEffectiveAvoidNegativeTs, passes through when not copying cover art', () => {
  expect(getEffectiveAvoidNegativeTs({
    avoidNegativeTs: 'make_zero',
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [1, 2] }],
  })).toBe('make_zero');

  expect(getEffectiveAvoidNegativeTs({
    avoidNegativeTs: 'make_non_negative',
    allFilesMeta,
    copyFileStreams: [{ path, streamIds: [1, 2] }],
  })).toBe('make_non_negative');
});

test('getEffectiveAvoidNegativeTs, leaves other values alone', () => {
  const copyFileStreams = [{ path, streamIds: [0, 1] }];

  expect(getEffectiveAvoidNegativeTs({ avoidNegativeTs: 'auto', allFilesMeta, copyFileStreams })).toBe('auto');
  expect(getEffectiveAvoidNegativeTs({ avoidNegativeTs: 'disabled', allFilesMeta, copyFileStreams })).toBe('disabled');
  expect(getEffectiveAvoidNegativeTs({ avoidNegativeTs: undefined, allFilesMeta, copyFileStreams })).toBe(undefined);
});

test('a sound FFmpeg can\'t decode is spare beside one it can, and otherwise the one there is', () => {
  const video = { ...streams1[2]!, index: 0 };
  const spatial = { ...streams1[1]!, index: 1, codec_name: 'apple_apac', undecodable: true };
  const aac = { ...streams1[1]!, index: 2 };
  expect(getReadableSounds([video, spatial, aac])).toEqual([aac]);
  expect(isSpareSound(spatial, [video, spatial, aac])).toBe(true);
  expect(isSpareSound(aac, [video, spatial, aac])).toBe(false);
  expect(isSpareSound(spatial, [video, spatial])).toBe(false);
  // Joining files takes the first sound that can be used.
  expect(getStreamIdsToCopy({ streams: [video, spatial, aac], includeAllStreams: false }).streamIdsToCopy).toEqual([0, 2]);
  expect(getStreamIdsToCopy({ streams: [video, spatial], includeAllStreams: false }).streamIdsToCopy).toEqual([0, 1]);
});
