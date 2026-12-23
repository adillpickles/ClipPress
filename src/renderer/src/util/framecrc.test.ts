import { expect, test } from 'vitest';

import getFirstPacketTime, { countPacketsWithin } from './framecrc';

const header = '#extradata 0:       45, 0x2aae0e3c\n#software: Lavf63.1.102\n#tb 0: 1/15360\n#media_type 0: video\n';

test('when the first packet plays: the keyframe a cut at 13 s starts from', () => {
  expect(getFirstPacketTime(`${header}0,     -77824,     -76800,      512,     7292, 0x82433db7\n`)).toBe(-5);
  expect(getFirstPacketTime(`${header.replaceAll('\n', '\r\n')}0,      -1024,          0,      512,     7144, 0x1ae5054a\r\n`)).toBe(0);
});

test('no showing time: when it is decoded; no packet: nothing', () => {
  expect(getFirstPacketTime(`${header}0,     -15360,      -9223372036854775808,      512,     7292, 0x82433db7\n`)).toBe(-1);
  expect(getFirstPacketTime(header)).toBeUndefined();
  expect(getFirstPacketTime('')).toBeUndefined();
});

test('the packets that play in a clip: not the ones from the keyframe before it, nor those at its end or later', () => {
  const packet = (time: number) => `0, ${time * 15360 - 512}, ${time * 15360}, 512, 7292, 0x82433db7\n`;
  // Out of order, as frames are stored; the one at 0.5 s is missing in the recording.
  const packets = [-0.5, -0.25, 0, 0.75, 0.25, 1, 1.25].map((time) => packet(time)).join('');
  expect(countPacketsWithin(`${header}${packets}`, 1)).toBe(3);
  expect(countPacketsWithin(header, 1)).toBe(0);
});
