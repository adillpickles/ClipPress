import { expect, test } from 'vitest';

import getFirstPacketTime from './framecrc';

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
