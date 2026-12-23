import { describe, expect, it } from 'vitest';

import { getIntervalsBefore } from './ffprobePackets';

describe('getIntervalsBefore', () => {
  it('starts a second before each time and ends just after it', () => {
    expect(getIntervalsBefore([10, 62.5])).toEqual(['9.000000%10.100000', '61.500000%62.600000']);
  });

  it('never starts before the recording', () => {
    expect(getIntervalsBefore([0.25])).toEqual(['0.000000%0.350000']);
  });
});
