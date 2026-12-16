import { describe, expect, it } from 'vitest';

import { defaultMouseBindings } from './defaultKeyBindings.js';
import { legacyMouseSettings, migrateLegacyMouseSettings, sanitizeMouseBindings } from './mouseBindings.js';

describe('migrateLegacyMouseSettings', () => {
  it('gives the defaults for settings that never changed a gesture', () => {
    expect(migrateLegacyMouseSettings({})).toEqual(defaultMouseBindings);
    expect(migrateLegacyMouseSettings({ mouseWheelZoomModifierKey: 'ctrl', mouseWheelFrameSeekModifierKey: 'alt', mouseWheelKeyframeSeekModifierKey: 'shift', segmentMouseModifierKey: 'shift', extraMouseModifierKeys: {} })).toEqual(defaultMouseBindings);
  });

  it("keeps a gesture's own modifier the user changed", () => {
    const migrated = migrateLegacyMouseSettings({ mouseWheelZoomModifierKey: 'alt', mouseWheelFrameSeekModifierKey: 'ctrl', segmentMouseModifierKey: 'ctrl' });
    expect(migrated).toEqual([
      { keys: 'Wheel', gesture: 'seek' },
      { keys: 'AltLeft+Wheel', gesture: 'zoom' },
      { keys: 'ControlLeft+Wheel', gesture: 'frameSeek' },
      { keys: 'ShiftLeft+Wheel', gesture: 'keyframeSeek' },
      { keys: 'ControlLeft+Drag', gesture: 'segment' },
    ]);
  });

  it('keeps the modifiers added for a gesture, each its own shortcut', () => {
    const migrated = migrateLegacyMouseSettings({ extraMouseModifierKeys: { zoom: ['meta'], segment: ['alt', 'meta'] } });
    expect(migrated.filter((binding) => binding.gesture === 'zoom').map((binding) => binding.keys)).toEqual(['ControlLeft+Wheel', 'MetaLeft+Wheel']);
    expect(migrated.filter((binding) => binding.gesture === 'segment').map((binding) => binding.keys)).toEqual(['ShiftLeft+Drag', 'AltLeft+Drag', 'MetaLeft+Drag']);
  });

  it('gives a wheel modifier two gestures had to the one it worked for (zoom, then frames, then keyframes)', () => {
    const migrated = migrateLegacyMouseSettings({ mouseWheelZoomModifierKey: 'shift', extraMouseModifierKeys: { frameSeek: ['shift', 'meta'] } });
    expect(migrated.filter((binding) => binding.keys === 'ShiftLeft+Wheel')).toEqual([{ keys: 'ShiftLeft+Wheel', gesture: 'zoom' }]);
    expect(migrated.filter((binding) => binding.gesture === 'frameSeek').map((binding) => binding.keys)).toEqual(['AltLeft+Wheel', 'MetaLeft+Wheel']);
    expect(migrated.some((binding) => binding.gesture === 'keyframeSeek')).toBe(false);
  });

  it('a wheel and a drag never take a modifier from each other', () => {
    const migrated = migrateLegacyMouseSettings({ mouseWheelKeyframeSeekModifierKey: 'shift', segmentMouseModifierKey: 'shift' });
    expect(migrated).toContainEqual({ keys: 'ShiftLeft+Wheel', gesture: 'keyframeSeek' });
    expect(migrated).toContainEqual({ keys: 'ShiftLeft+Drag', gesture: 'segment' });
  });

  it('reads past what a hand-edited file broke', () => {
    expect(migrateLegacyMouseSettings({ mouseWheelZoomModifierKey: 'hyper', extraMouseModifierKeys: { foo: 'shift', zoom: 'alt', frameSeek: [3, 'meta'] } })).toEqual([
      { keys: 'Wheel', gesture: 'seek' },
      { keys: 'ControlLeft+Wheel', gesture: 'zoom' },
      { keys: 'AltLeft+Wheel', gesture: 'frameSeek' },
      { keys: 'MetaLeft+Wheel', gesture: 'frameSeek' },
      { keys: 'ShiftLeft+Wheel', gesture: 'keyframeSeek' },
      { keys: 'ShiftLeft+Drag', gesture: 'segment' },
    ]);
    expect(migrateLegacyMouseSettings({ extraMouseModifierKeys: 'shift' })).toEqual(defaultMouseBindings);
  });

  it('names every setting it reads', () => {
    expect([...legacyMouseSettings].sort()).toEqual(['extraMouseModifierKeys', 'mouseWheelFrameSeekModifierKey', 'mouseWheelKeyframeSeekModifierKey', 'mouseWheelZoomModifierKey', 'segmentMouseModifierKey']);
  });
});

describe('sanitizeMouseBindings', () => {
  it('keeps a list that is all well formed as it is', () => {
    const stored = [{ keys: 'ControlLeft+ShiftRight+Wheel', gesture: 'zoom' }, { keys: 'Wheel', gesture: 'seek' }];
    expect(sanitizeMouseBindings(stored)).toBe(stored);
    expect(sanitizeMouseBindings([])).toEqual([]);
  });

  it('drops what ClipPress cannot use', () => {
    expect(sanitizeMouseBindings([
      { keys: 'ControlLeft+Wheel', gesture: 'zoom' },
      { keys: 'ControlLeft+Drag', gesture: 'zoom' },
      { keys: 'KeyA+Wheel', gesture: 'seek' },
      { keys: 'Wheel', gesture: 'fly' },
      { keys: '', gesture: 'seek' },
      { gesture: 'seek' },
      'Wheel',
      null,
      { keys: 'AltLeft+Drag', gesture: 'segment' },
    ])).toEqual([{ keys: 'ControlLeft+Wheel', gesture: 'zoom' }, { keys: 'AltLeft+Drag', gesture: 'segment' }]);
  });

  it('gives the defaults for a list that is not one', () => {
    expect(sanitizeMouseBindings(undefined)).toEqual(defaultMouseBindings);
    expect(sanitizeMouseBindings({ zoom: 'ctrl' })).toEqual(defaultMouseBindings);
  });
});
