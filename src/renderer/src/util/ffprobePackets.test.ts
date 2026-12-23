import { describe, expect, it } from 'vitest';

import { findKeyframesBefore, formatStretch, getStretchesBefore, parsePacketLines } from './ffprobePackets';

const mp4 = 'mov,mp4,m4a,3gp,3g2,mj2';

describe('getStretchesBefore', () => {
  const format = (times: number[], formatName: string | undefined) => getStretchesBefore(times, formatName).map((stretch) => formatStretch(stretch));

  it('starts a second before each time and ends just after it, where reads start at a keyframe', () => {
    for (const formatName of [mp4, 'matroska,webm', 'flv']) expect(format([10, 62.5], formatName)).toEqual(['9.000000%10.100000', '61.500000%62.600000']);
  });

  it('starts half a minute before each time elsewhere', () => {
    for (const formatName of ['mpegts', 'mpeg', 'avi', undefined]) expect(format([40, 162.5], formatName)).toEqual(['10.000000%40.100000', '132.500000%162.600000']);
  });

  it('never starts before the recording', () => {
    expect(format([0.25], mp4)).toEqual(['0.000000%0.350000']);
    expect(format([20], 'mpegts')).toEqual(['0.000000%20.100000']);
  });

  it('reads overlapping stretches once, in order', () => {
    expect(format([162.5, 60, 40], 'mpegts')).toEqual(['10.000000%60.100000', '132.500000%162.600000']);
  });
});

describe('findKeyframesBefore', () => {
  const packets = (...keyframes: number[]) => keyframes.flatMap((time) => [{ time, keyframe: true }, { time: time + 0.5, keyframe: false }]);

  it('finds the last keyframe before each time, or right on it', () => {
    expect(findKeyframesBefore({ packets: packets(4, 8, 60), times: [9, 60], formatName: mp4 })).toEqual(new Map([[9, 8], [60, 60]]));
    expect(findKeyframesBefore({ packets: packets(4, 8, 60), times: [9, 60], formatName: 'mpegts' })).toEqual(new Map([[9, 8], [60, 60]]));
  });

  it('takes a keyframe from before the stretch where reads start at one', () => {
    expect(findKeyframesBefore({ packets: packets(50), times: [59], formatName: mp4 })).toEqual(new Map([[59, 50]]));
  });

  it('never answers with a keyframe from another clip\'s stretch elsewhere', () => {
    expect(findKeyframesBefore({ packets: packets(4), times: [5, 90], formatName: 'mpegts' })).toEqual(new Map([[5, 4]]));
  });

  it('leaves out a time with no keyframe before it', () => {
    expect(findKeyframesBefore({ packets: packets(4), times: [2], formatName: 'mpegts' })).toEqual(new Map());
    expect(findKeyframesBefore({ packets: [], times: [2], formatName: mp4 })).toEqual(new Map());
  });
});

describe('parsePacketLines', () => {
  it('reads each packet\'s time and whether it is a keyframe', () => {
    expect(parsePacketLines('0.000000,K__\r\n0.016667,___\r\n-0.033333,_D_\r\n')).toEqual([
      { time: 0, keyframe: true },
      { time: 0.016667, keyframe: false },
      { time: -0.033333, keyframe: false },
    ]);
  });

  it('leaves out packets without a time, and takes extra or missing fields', () => {
    expect(parsePacketLines('N/A,K__\n1.500000,K__,\n2.000000\n\n')).toEqual([
      { time: 1.5, keyframe: true },
      { time: 2, keyframe: false },
    ]);
  });

  it('gives nothing for a recording without packets', () => {
    expect(parsePacketLines('')).toEqual([]);
  });
});
