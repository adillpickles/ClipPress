// eslint-disable-line unicorn/filename-case
import { beforeAll, describe, expect, it } from 'vitest';
import i18n from 'i18next';

import type { FfmpegDialog } from './ffmpegParameters';
import { getHint, getLabel, getOptions, parameters } from './ffmpegParameters';

const all = (Object.keys(parameters) as FfmpegDialog[]).flatMap((dialogType) => Object.keys(parameters[dialogType]).map((param) => ({ dialogType, param })));

describe('detection parameters', () => {
  beforeAll(async () => { await i18n.init({ lng: 'en' }); });

  it.each(all)('$dialogType $param has a name and an explanation of its own', ({ dialogType, param }) => {
    expect(getLabel(dialogType, param)).toBeTruthy();
    expect(getLabel(dialogType, param)).not.toBe(param);
    expect(getHint(dialogType, param)).toBeTruthy();
  });

  it('starts a choice on one of its own options', () => {
    all.forEach(({ dialogType, param }) => {
      const options = getOptions(dialogType, param);
      if (options != null) expect(options.map(({ value }) => value)).toContain(parameters[dialogType][param]!.value);
    });
  });

  // useSegments accepts only these two.
  it('offers modes 1 and 2', () => {
    expect(getOptions('blackdetect', 'mode')?.map(({ value }) => value)).toEqual(['1', '2']);
    expect(getOptions('silencedetect', 'mode')?.map(({ value }) => value)).toEqual(['1', '2']);
  });
});
