import { describe, expect, it } from 'vitest';

import { getCodeCacheMode } from './codeCache.js';

describe('getCodeCacheMode', () => {
  it('keeps the compiled code from the first start on unless a measuring script says otherwise', () => {
    expect(getCodeCacheMode(undefined)).toBe('bypassHeatCheck');
    expect(getCodeCacheMode('')).toBe('bypassHeatCheck');
    expect(getCodeCacheMode('off')).toBe('bypassHeatCheck');
    expect(getCodeCacheMode('__proto__')).toBe('bypassHeatCheck');
  });

  it('lets a measuring script compare', () => {
    expect(getCodeCacheMode('none')).toBe('none');
    expect(getCodeCacheMode('bypassHeatCheckAndEagerCompile')).toBe('bypassHeatCheckAndEagerCompile');
  });
});
