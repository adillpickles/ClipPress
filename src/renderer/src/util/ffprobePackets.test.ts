import { describe, expect, it } from 'vitest';

import { getIntervalsBefore, parsePacketLines } from './ffprobePackets';

describe('getIntervalsBefore', () => {
  it('starts a second before each time and ends just after it', () => {
    expect(getIntervalsBefore([10, 62.5])).toEqual(['9.000000%10.100000', '61.500000%62.600000']);
  });

  it('never starts before the recording', () => {
    expect(getIntervalsBefore([0.25])).toEqual(['0.000000%0.350000']);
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
