import { expect, test } from 'vitest';

import getEffectiveSimpleMode, { getShowAdvancedSettings } from './interfaceMode.js';

test('without advanced mode turned on, the new editor runs whatever mode was saved', () => {
  expect(getEffectiveSimpleMode({ enableAdvancedMode: false, simpleMode: true })).toBe(true);
  expect(getEffectiveSimpleMode({ enableAdvancedMode: false, simpleMode: false })).toBe(true);
});

test('with advanced mode turned on, the saved mode comes back', () => {
  expect(getEffectiveSimpleMode({ enableAdvancedMode: true, simpleMode: true })).toBe(true);
  expect(getEffectiveSimpleMode({ enableAdvancedMode: true, simpleMode: false })).toBe(false);
});

test('"Show advanced options" starts off in the simple editor and on in advanced mode', () => {
  expect(getShowAdvancedSettings({ showAdvancedSettings: undefined, simpleMode: true })).toBe(false);
  expect(getShowAdvancedSettings({ showAdvancedSettings: undefined, simpleMode: false })).toBe(true);
});

test('"Show advanced options" stays as it was last switched, in either mode', () => {
  expect(getShowAdvancedSettings({ showAdvancedSettings: true, simpleMode: true })).toBe(true);
  expect(getShowAdvancedSettings({ showAdvancedSettings: false, simpleMode: false })).toBe(false);
});
