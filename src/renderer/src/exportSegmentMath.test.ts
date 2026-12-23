import { describe, expect, it } from 'vitest';

import { planOneRunJoin, buildAddedAudioInputArgs, buildAudioMixFilter, buildConcatSegmentInputArgs, buildMergedOverlayFilters, buildOverlayImageInputArgs, buildSegmentConcatFilters, getMagnifyAssets, getRelativeSegmentOverlapWindow, getSegmentMagnifyWindows, getSizeLimitedMp3Settings, getSoundOnlyCopyFormat, isAudioMix, streamReachesTime } from './exportSegmentMath';

describe('buildConcatSegmentInputArgs', () => {
  it('applies rotation before each input so the filter graph crops the displayed frame', () => {
    expect(buildConcatSegmentInputArgs({
      filePath: 'clip.mp4', segments: [{ start: 0, end: 2 }, { start: 2, end: 4 }], rotation: 90,
    })).toEqual([
      '-ss', '0.00000', '-t', '2.00000', '-display_rotation:v:0', '270', '-i', 'clip.mp4',
      '-ss', '2.00000', '-t', '2.00000', '-display_rotation:v:0', '270', '-i', 'clip.mp4',
    ]);
  });

  it('builds each merged segment as its own trimmed input window', () => {
    expect(buildConcatSegmentInputArgs({
      filePath: 'clip.mp4',
      segments: [
        { start: 0, end: 3 },
        { start: 10, end: 14.5 },
      ],
    })).toEqual([
      '-ss', '0.00000',
      '-t', '3.00000',
      '-i', 'clip.mp4',
      '-ss', '10.00000',
      '-t', '4.50000',
      '-i', 'clip.mp4',
    ]);
  });

  it('keeps retimed segments trimmed in source coordinates', () => {
    expect(buildConcatSegmentInputArgs({
      filePath: 'clip.mp4',
      segments: [
        { start: 5, end: 9, speed: 2 },
        { start: 20, end: 24, speed: 0.5 },
      ],
    })).toEqual([
      '-ss', '5.00000',
      '-t', '4.00000',
      '-i', 'clip.mp4',
      '-ss', '20.00000',
      '-t', '4.00000',
      '-i', 'clip.mp4',
    ]);
  });
});

describe('buildMergedOverlayFilters', () => {
  it('splits one image input across retimed repeats without referencing nonexistent inputs', () => {
    const { graph, videoOutputLabel } = buildMergedOverlayFilters({
      overlayAssets: [{ start: 0.5, end: 1.5, x: 32, y: 18 }],
      segments: [{ start: 0, end: 2, speed: 2 }, { start: 0, end: 2, speed: 0.5 }],
      outputPlaybackRate: 1,
      imageInputStartIndex: 2,
      videoInputLabel: '[vconcat]',
      videoOutputLabel: '[v]',
    });
    expect(graph).toEqual([
      '[2:v]split=2[overlayImage0][overlayImage1]',
      "[vconcat][overlayImage0]overlay=32:18:enable='between(t,0.25000,0.75000)'[overlayVideo0]",
      "[overlayVideo0][overlayImage1]overlay=32:18:enable='between(t,2.00000,4.00000)'[v]",
    ]);
    expect(videoOutputLabel).toBe('[v]');
  });

  it('keeps the original image input index when other captions are outside the selected ranges', () => {
    const { graph } = buildMergedOverlayFilters({
      overlayAssets: [{ start: 10, end: 12, x: 0, y: 0 }, { start: 0, end: 1, x: 10, y: 20 }],
      segments: [{ start: 0, end: 2 }],
      outputPlaybackRate: 1,
      imageInputStartIndex: 1,
      videoInputLabel: '[vconcat]',
      videoOutputLabel: '[v]',
    });
    expect(graph).toEqual(["[vconcat][2:v]overlay=10:20:enable='between(t,0.00000,1.00000)'[v]"]);
  });
});

describe('buildSegmentConcatFilters', () => {
  it('drops sped-up frames on the GPU, then copies them off before the crop', () => {
    const { graph } = buildSegmentConcatFilters({
      segments: [
        { start: 0, end: 2, speed: 4, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } },
        { start: 2, end: 4 },
      ],
      videoStreamIndex: 0,
      audioStreamIndex: undefined,
      outputPlaybackRate: 1,
      videoWidth: 320,
      videoHeight: 180,
      gpuFrames: { downloadFormat: 'nv12', outputFps: undefined },
    });
    expect(graph[0]).toBe('[0:0]setpts=(PTS-STARTPTS)/4,fps=source_fps,hwdownload,format=nv12,crop=160:90:0:0,scale=320:180,setsar=1[segmentv0]');
    expect(graph[1]).toBe('[1:0]setpts=(PTS-STARTPTS)/1,hwdownload,format=nv12[segmentv1]');
  });

  it('crops each segment into a consistent frame before merging and keeps its speed', () => {
    const { graph } = buildSegmentConcatFilters({
      segments: [
        { start: 0, end: 2, speed: 2, crop: { x: 0, y: 0, width: 0.5, height: 0.5 } },
        { start: 2, end: 4, crop: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } },
      ],
      videoStreamIndex: 0,
      audioStreamIndex: undefined,
      outputPlaybackRate: 1,
      videoWidth: 320,
      videoHeight: 180,
    });
    expect(graph[0]).toBe('[0:0]setpts=(PTS-STARTPTS)/2,crop=160:90:0:0,scale=320:180,setsar=1[segmentv0]');
    expect(graph[1]).toBe('[1:0]setpts=(PTS-STARTPTS)/1,crop=160:90:160:90,scale=320:180,setsar=1[segmentv1]');
  });

  it('retimes video and pitch-preserving audio before concatenating mixed speeds', () => {
    const { graph, labels } = buildSegmentConcatFilters({
      segments: [{ start: 5, end: 9, speed: 2 }, { start: 20, end: 24, speed: 0.25 }],
      videoStreamIndex: 0,
      audioStreamIndex: 1,
      outputPlaybackRate: 1,
    });
    expect(graph).toContain('[0:0]setpts=(PTS-STARTPTS)/2[segmentv0]');
    expect(graph).toContain('[1:1]asetpts=PTS-STARTPTS,atempo=0.5,atempo=0.5[segmenta1]');
    expect(labels).toBe('[segmentv0][segmenta0][segmentv1][segmenta1]');
  });

  it('supports silent sources and the legacy whole-file rate', () => {
    const { graph, labels } = buildSegmentConcatFilters({
      segments: [{ start: 0, end: 4, speed: 2 }], videoStreamIndex: 2, audioStreamIndex: undefined, outputPlaybackRate: 0.5,
    });
    expect(graph).toEqual(['[0:2]setpts=(PTS-STARTPTS)/1[segmentv0]']);
    expect(labels).toBe('[segmentv0]');
  });
});

describe('getRelativeSegmentOverlapWindow', () => {
  it('keeps text entirely inside a segment', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 1,
      overlayEnd: 2.5,
      segmentStart: 0,
      segmentEnd: 4,
      outputPlaybackRate: 1,
    })).toEqual({ start: 1, end: 2.5 });
  });

  it('drops text entirely outside an exported segment', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 6,
      overlayEnd: 7,
      segmentStart: 0,
      segmentEnd: 4,
      outputPlaybackRate: 1,
    })).toBeUndefined();
  });

  it('clips text that crosses the end of a segment', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 2.5,
      overlayEnd: 5,
      segmentStart: 0,
      segmentEnd: 4,
      outputPlaybackRate: 1,
    })).toEqual({ start: 2.5, end: 4 });
  });

  it('clips text that enters an exported segment from a non-exported area', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 8,
      overlayEnd: 10.5,
      segmentStart: 10,
      segmentEnd: 14,
      outputPlaybackRate: 1,
    })).toEqual({ start: 0, end: 0.5 });
  });

  it('maps later-segment text into merged timeline coordinates', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 11,
      overlayEnd: 12.25,
      segmentStart: 10,
      segmentEnd: 14,
      outputPlaybackRate: 1,
      timelineOffset: 4,
    })).toEqual({ start: 5, end: 6.25 });
  });

  it('scales overlap windows by playback rate', () => {
    expect(getRelativeSegmentOverlapWindow({
      overlayStart: 1,
      overlayEnd: 3,
      segmentStart: 0,
      segmentEnd: 4,
      outputPlaybackRate: 2,
    })).toEqual({ start: 0.5, end: 1.5 });
  });
});

describe('buildOverlayImageInputArgs', () => {
  it('reads each text image once instead of looping it for every frame', () => {
    expect(buildOverlayImageInputArgs(['a.png', 'b.png'])).toEqual(['-i', 'a.png', '-i', 'b.png']);
  });
});

describe('mixing audio tracks', () => {
  it('adds the tracks together at their own volumes, then runs what comes after', () => {
    expect(buildAudioMixFilter({ inputIndex: 0, tracks: [{ index: 1, gainDb: -6 }, { index: 2, gainDb: undefined }], after: ['atempo=2'], outputLabel: '[a]' })).toEqual([
      '[0:1]aresample=async=1:first_pts=0,volume=-6.00dB[mix0t0]',
      '[0:2]aresample=async=1:first_pts=0[mix0t1]',
      '[mix0t0][mix0t1]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=1:level=0:latency=1,atempo=2[a]',
    ]);
  });

  it('keeps a mono mic as loud beside stereo game sound, and a mono mix mono', () => {
    const mic = { index: 2, gainDb: undefined, mono: true };
    expect(buildAudioMixFilter({ inputIndex: 0, tracks: [{ index: 1, gainDb: undefined, mono: false }, mic], outputLabel: '[a]' })[1]).toBe('[0:2]aresample=async=1:first_pts=0,pan=stereo|c0=c0|c1=c0[mix0t1]');
    expect(buildAudioMixFilter({ inputIndex: 0, tracks: [{ index: 1, gainDb: undefined, mono: true }, mic], outputLabel: '[a]' })[1]).toBe('[0:2]aresample=async=1:first_pts=0[mix0t1]');
  });

  it('mixes each joined clip at its track volumes, with its own volume in them, then its speed', () => {
    const { graph } = buildSegmentConcatFilters({
      segments: [{ start: 0, end: 2, speed: 2, audioGainDb: -6 }],
      videoStreamIndex: 0,
      audioStreamIndex: 1,
      outputPlaybackRate: 1,
      mixedAudioTracks: [{ index: 1, gainDb: undefined }, { index: 2, gainDb: 3 }],
    });
    expect(graph.slice(1)).toEqual([
      '[0:1]aresample=async=1:first_pts=0,volume=-6.00dB[mix0t0]',
      '[0:2]aresample=async=1:first_pts=0,volume=-3.00dB[mix0t1]',
      '[mix0t0][mix0t1]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=1:level=0:latency=1,asetpts=PTS-STARTPTS,atempo=2[segmenta0]',
    ]);
  });
});

describe("an added file's sound in the mix", () => {
  it("mixes any added track, and two or more of the recording's", () => {
    expect(isAudioMix(undefined)).toBe(false);
    expect(isAudioMix([{ index: 1, gainDb: undefined }])).toBe(false);
    expect(isAudioMix([{ index: 1, gainDb: undefined }, { index: 2, gainDb: undefined }])).toBe(true);
    // An added sound alone (the recording's left out) still comes from its own input.
    expect(isAudioMix([{ index: 1, gainDb: undefined, added: 0 }])).toBe(true);
  });

  it("cuts each added file at each clip's times, clip by clip", () => {
    expect(buildAddedAudioInputArgs({ files: ['a.mp3', 'b.mkv'], segments: [{ start: 1, end: 3 }, { start: 10, end: 11.5 }] })).toEqual([
      '-ss', '1.00000', '-t', '2.00000', '-i', 'a.mp3',
      '-ss', '1.00000', '-t', '2.00000', '-i', 'b.mkv',
      '-ss', '10.00000', '-t', '1.50000', '-i', 'a.mp3',
      '-ss', '10.00000', '-t', '1.50000', '-i', 'b.mkv',
    ]);
    expect(buildAddedAudioInputArgs({ files: [], segments: [{ start: 1, end: 3 }] })).toEqual([]);
  });

  it("takes an added track from its file's input", () => {
    const graph = buildAudioMixFilter({ inputIndex: 0, tracks: [{ index: 1, gainDb: undefined }, { index: 0, gainDb: -6, added: 1 }], outputLabel: '[amixed]', getAddedInputIndex: (added) => 1 + added });
    expect(graph[0]).toMatch(/^\[0:1\]aresample/);
    expect(graph[1]).toMatch(/^\[2:0\]aresample=async=1:first_pts=0,volume=-6\.00dB/);
    expect(graph[2]).toMatch(/^\[mix0t0\]\[mix0t1\]amix=inputs=2/);
  });

  it('gives each joined clip its own added inputs, after all the clips', () => {
    const { graph } = buildSegmentConcatFilters({
      segments: [{ start: 0, end: 2 }, { start: 5, end: 7 }],
      videoStreamIndex: 0,
      audioStreamIndex: 1,
      outputPlaybackRate: 1,
      mixedAudioTracks: [{ index: 1, gainDb: undefined }, { index: 0, gainDb: undefined, added: 0 }, { index: 0, gainDb: undefined, added: 1 }],
      addedInputs: { first: 2, files: 2 },
    });
    // Clip 0: added files at inputs 2 and 3; clip 1: at 4 and 5.
    expect(graph.some((part) => part.startsWith('[2:0]'))).toBe(true);
    expect(graph.some((part) => part.startsWith('[3:0]'))).toBe(true);
    expect(graph.some((part) => part.startsWith('[4:0]'))).toBe(true);
    expect(graph.some((part) => part.startsWith('[5:0]'))).toBe(true);
    expect(graph.some((part) => part.startsWith('[1:1]aresample'))).toBe(true);
  });
});

describe('planOneRunJoin', () => {
  const video = { index: 0, codec_type: 'video' };
  const audio = { index: 1, codec_type: 'audio', duration: '120' };
  const subtitle = { index: 2, codec_type: 'subtitle' };
  const secondAudio = { index: 3, codec_type: 'audio', duration: '120' };
  const allStreams = [video, audio, subtitle, secondAudio];
  const clips = [{ start: 1, end: 5 }, { start: 10, end: 14 }];
  const args = (over: Record<string, unknown> = {}) => ({
    filePath: 'a.mp4',
    videoStream: { avg_frame_rate: '60/1' },
    outputPlaybackRate: 1,
    segments: clips,
    copyFileStreams: [{ path: 'a.mp4', streamIds: [0, 1] }],
    allFilesMeta: { 'a.mp4': { streams: allStreams, format: { duration: '120' }, chapters: [] } },
    outFormat: 'mp4',
    preserveMetadataOnMerge: false,
    customTagsByFile: {},
    paramsByStreamId: new Map(),
    ...over,
  }) as unknown as Parameters<typeof planOneRunJoin>[0];

  it('takes the plain case and names its sound', () => {
    expect(planOneRunJoin(args())?.audioStream).toMatchObject({ index: 1 });
  });

  it('leaves a clip on the last frames of a picture that ends before its sound to the clip-by-clip route', () => {
    const shortPicture = { avg_frame_rate: '60/1', start_time: '0.000000', duration: '119.916667' };
    const tail = [{ start: 119.9, end: 120 }, { start: 10, end: 14 }];
    // Its length says six frames; the picture has one.
    expect(planOneRunJoin(args({ videoStream: shortPicture, segments: tail }))).toBeUndefined();
    expect(planOneRunJoin(args({ videoStream: shortPicture, segments: [{ start: 119, end: 120 }, { start: 10, end: 14 }] }))).toBeDefined();
    expect(planOneRunJoin(args({ videoStream: shortPicture }))).toBeDefined();
  });

  it('takes a silent export and MOV', () => {
    expect(planOneRunJoin(args({ copyFileStreams: [{ path: 'a.mp4', streamIds: [0] }] }))).toEqual({ audioStream: undefined });
    expect(planOneRunJoin(args({ outFormat: 'mov' }))).toBeDefined();
  });

  it('takes an NTSC frame rate', () => {
    expect(planOneRunJoin(args({ videoStream: { avg_frame_rate: '60000/1001' } }))).toBeDefined();
  });

  it('keeps a track volume in the one run', () => {
    expect(planOneRunJoin(args({ paramsByStreamId: new Map([['a.mp4', new Map([[1, { audioGainDb: -6 }]])]]) }))).toBeDefined();
  });

  it.each([
    ['one clip', { segments: [clips[0]] }],
    ['too many clips', { segments: Array.from({ length: 9 }, () => clips[0]) }],
    ['another format', { outFormat: 'webm' }],
    ['no known format', { outFormat: undefined }],
    ['metadata kept on the join', { preserveMetadataOnMerge: true }],
    ['a second sound', { copyFileStreams: [{ path: 'a.mp4', streamIds: [0, 1, 3] }] }],
    ['subtitles', { copyFileStreams: [{ path: 'a.mp4', streamIds: [0, 1, 2] }] }],
    ['an added file', { copyFileStreams: [{ path: 'a.mp4', streamIds: [0, 1] }, { path: 'b.m4a', streamIds: [0] }] }],
    ['a sound that ends before a clip does', { segments: [{ start: 1, end: 5 }, { start: 200, end: 204 }] }],
    ['Matroska, which keeps every frame', { outFormat: 'matroska' }],
    ['a clip that comes out one frame long', { segments: [{ start: 1, end: 1.5, speed: 16 }, { start: 10, end: 14 }], videoStream: { avg_frame_rate: '30/1' } }],
    ['a recording of 5 frames a second', { videoStream: { avg_frame_rate: '5/1' } }],
    ['no known frame rate', { videoStream: {} }],
    ['custom tags', { customTagsByFile: { 'a.mp4': { title: 'x' } } }],
    ['a track tag', { paramsByStreamId: new Map([['a.mp4', new Map([[1, { tag: 'mp4a' }]])]]) }],
    ['a track disposition', { paramsByStreamId: new Map([['a.mp4', new Map([[1, { disposition: 'default' }]])]]) }],
    ['track tags', { paramsByStreamId: new Map([['a.mp4', new Map([[1, { customTags: { language: 'eng' } }]])]]) }],
  ])('leaves %s to the clip-by-clip route', (_name, over) => {
    expect(planOneRunJoin(args(over))).toBeUndefined();
  });
});

describe('streamReachesTime (a sound shorter than the clip is padded)', () => {
  const format = { start_time: '0.000000', duration: '30.000000' };
  it('uses the stream\'s own length', () => {
    expect(streamReachesTime({ stream: { start_time: '0.000000', duration: '10.000000' }, format, end: 25 })).toBe(false);
    expect(streamReachesTime({ stream: { start_time: '0.000000', duration: '29.980000' }, format, end: 30 })).toBe(true);
  });
  it('counts from the file\'s start, as the clip\'s times do', () => {
    expect(streamReachesTime({ stream: { start_time: '1.500000', duration: '10.000000' }, format: { start_time: '1.500000' }, end: 10 })).toBe(true);
    expect(streamReachesTime({ stream: { start_time: '1.500000', duration: '10.000000' }, format: { start_time: '1.500000' }, end: 11 })).toBe(false);
  });
  it('reads Matroska\'s DURATION tag when the stream has no length', () => {
    expect(streamReachesTime({ stream: { start_time: '0.000000', tags: { DURATION: '00:00:10.023000000' } }, format, end: 25 })).toBe(false);
    expect(streamReachesTime({ stream: { start_time: '0.000000', tags: { DURATION: '00:01:30.016000000' } }, format: { duration: '90.02' }, end: 90 })).toBe(true);
  });
  it('falls back to the file\'s length, and pads when nothing is known', () => {
    expect(streamReachesTime({ stream: { duration: 'N/A' }, format, end: 30 })).toBe(true);
    expect(streamReachesTime({ stream: {}, format: undefined, end: 5 })).toBe(false);
  });
});

describe('sound-only files', () => {
  it('keep a copied sound in its own kind of file', () => {
    expect(getSoundOnlyCopyFormat('aac')).toEqual({ format: 'ipod', ext: 'm4a' });
    expect(getSoundOnlyCopyFormat('opus')).toEqual({ format: 'ogg', ext: 'ogg' });
    expect(getSoundOnlyCopyFormat('pcm_s16le')).toEqual({ format: 'wav', ext: 'wav' });
    expect(getSoundOnlyCopyFormat('eac3')).toEqual({ format: 'matroska', ext: 'mka' });
  });
  it('fit a file size as an MP3 at the best bitrate that fits', () => {
    expect(getSizeLimitedMp3Settings({ sizeMb: 20, durationSeconds: 30 })?.kbps).toBe(320);
    // 10 MB over 10 minutes: about 128 kbit/s.
    expect(getSizeLimitedMp3Settings({ sizeMb: 10, durationSeconds: 600 })?.kbps).toBe(128);
    // 1 MB over 10 minutes: 8 kbit/s, mono at 8 kHz; it fits.
    expect(getSizeLimitedMp3Settings({ sizeMb: 1, durationSeconds: 600 })).toEqual({ kbps: 8, args: ['-ar', '8000', '-ac', '1'] });
    expect((8 * 600) / 8 / 1000).toBeLessThan(1);
  });
  it('says when nothing fits', () => {
    expect(getSizeLimitedMp3Settings({ sizeMb: 1, durationSeconds: 3600 })).toBeUndefined();
  });
});

describe('Magnify', () => {
  const assets = getMagnifyAssets([
    { overlayId: 'm', type: 'magnify', start: 5, end: 9, source: { x: 0.75, y: 0, width: 0.25, height: 0.25 }, box: { x: 0, y: 0, width: 0.5, height: 0.5 } },
    { overlayId: 't', type: 'text', start: 0, end: 1, text: 'hi', box: { x: 0, y: 0, width: 0.2, height: 0.1 } },
  ], { width: 1920, height: 1080 });

  it('only the Magnifies, in even pixels of the exported picture', () => {
    expect(assets).toEqual([{ start: 5, end: 9, crop: { x: 1440, y: 0, width: 480, height: 270 }, box: { x: 0, y: 0, width: 960, height: 540 } }]);
  });

  it('a joined file: each stretch it shows in, under the texts', () => {
    const { graph, videoOutputLabel } = buildMergedOverlayFilters({
      overlayAssets: [{ start: 4, end: 6, x: 10, y: 10 }],
      magnifyAssets: assets,
      segments: [{ start: 4, end: 8 }, { start: 8, end: 12, speed: 2 }],
      outputPlaybackRate: 1,
      imageInputStartIndex: 2,
      videoInputLabel: '[vconcat]',
      videoOutputLabel: '[v]',
    });
    expect(graph).toEqual([
      // Every copy comes from the picture as it was, never from under another Magnify's copy.
      '[vconcat]split=3[magnifybase][magnifypart0][magnifypart1]',
      '[magnifypart0]crop=480:270:1440:0,scale=960:540[magnifybig0]',
      "[magnifybase][magnifybig0]overlay=0:0:enable='between(t,1.00000,4.00000)'[magnifyover0]",
      '[magnifypart1]crop=480:270:1440:0,scale=960:540[magnifybig1]',
      "[magnifyover0][magnifybig1]overlay=0:0:enable='between(t,4.00000,4.50000)'[overlayVideo0]",
      "[overlayVideo0][2:v]overlay=10:10:enable='between(t,0.00000,2.00000)'[v]",
    ]);
    expect(videoOutputLabel).toBe('[v]');
  });

  it('a clip\'s own file: only where it shows in that clip', () => {
    expect(getSegmentMagnifyWindows(assets, 8, 12, 2)).toEqual([{ assetIndex: 0, start: 0, end: 0.5 }]);
    expect(getSegmentMagnifyWindows(assets, 10, 12, 1)).toEqual([]);
  });
});
