import { describe, expect, it, vi } from 'vitest';

import { defaultMouseBindings } from '../../common/defaultKeyBindings';
import { findBindingClash, fixKeys, getActiveMouseBindings, getHiddenTwinKeys, getReservedDrags, makeMouseGestureFinder, normalizeBindingKeys } from './shortcutKeys';

// util.ts needs Electron's window; only its modifier key sets are used here.
vi.mock('./util', () => {
  const shiftModifiers = new Set(['ShiftLeft', 'ShiftRight']);
  const controlModifiers = new Set(['ControlLeft', 'ControlRight']);
  const altModifiers = new Set(['AltLeft', 'AltRight']);
  const metaModifiers = new Set(['MetaLeft', 'MetaRight']);
  return { isMac: false, shiftModifiers, controlModifiers, altModifiers, metaModifiers, allModifiers: new Set([...shiftModifiers, ...controlModifiers, ...altModifiers, ...metaModifiers]) };
});

describe('fixKeys', () => {
  it('puts modifiers first, in a fixed order', () => {
    expect(fixKeys(['KeyD', 'ControlLeft'])).toEqual(['ControlLeft', 'KeyD']);
    expect(fixKeys(['KeyR', 'AltLeft', 'ShiftLeft'])).toEqual(['ShiftLeft', 'AltLeft', 'KeyR']);
  });

  it('is not a binding with only modifiers or two other keys', () => {
    expect(fixKeys(['ControlLeft'])).toEqual([]);
    expect(fixKeys(['KeyA', 'KeyB'])).toEqual([]);
  });
});

describe('normalizeBindingKeys', () => {
  it('compares left and right modifiers as one', () => {
    expect(normalizeBindingKeys('ControlRight+KeyR')).toBe(normalizeBindingKeys('ControlLeft+KeyR'));
    expect(normalizeBindingKeys('ControlLeft+ControlRight+KeyR')).toBe(normalizeBindingKeys('ControlLeft+KeyR'));
  });

  it('keeps different combinations apart', () => {
    expect(normalizeBindingKeys('ShiftLeft+KeyR')).not.toBe(normalizeBindingKeys('ControlLeft+KeyR'));
  });
});

describe('getHiddenTwinKeys', () => {
  it('is the Windows-key twin of a Ctrl shortcut, which goes with it', () => {
    expect(getHiddenTwinKeys('ControlLeft+KeyD')).toBe('MetaLeft+KeyD');
    expect(getHiddenTwinKeys('ControlLeft+ShiftLeft+KeyZ')).toBe('MetaLeft+ShiftLeft+KeyZ');
  });

  it('is nothing for a shortcut without Ctrl', () => {
    expect(getHiddenTwinKeys('AltLeft+KeyJ')).toBeUndefined();
    expect(getHiddenTwinKeys('')).toBeUndefined();
  });
});

const noKeys = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };

describe('makeMouseGestureFinder', () => {
  const find = makeMouseGestureFinder(defaultMouseBindings, false);

  it('finds a gesture only with exactly its keys held', () => {
    expect(find('Wheel', { ...noKeys, ctrlKey: true })).toBe('zoom');
    expect(find('Wheel', { ...noKeys, altKey: true })).toBe('frameSeek');
    expect(find('Wheel', { ...noKeys, shiftKey: true })).toBe('keyframeSeek');
    // Any one of them held used to be enough: Ctrl+Alt+scroll zoomed.
    expect(find('Wheel', { ...noKeys, ctrlKey: true, altKey: true })).toBeUndefined();
    expect(find('Wheel', { ...noKeys, metaKey: true })).toBeUndefined();
  });

  it('moves along the timeline with the bare wheel', () => {
    expect(find('Wheel', noKeys)).toBe('seek');
  });

  it('tells the wheel and a drag apart', () => {
    expect(find('Drag', { ...noKeys, shiftKey: true })).toBe('segment');
    expect(find('Drag', noKeys)).toBeUndefined();
  });

  it('finds every binding of a gesture, with several keys held and either side of a modifier', () => {
    const findOwn = makeMouseGestureFinder([
      { keys: 'ControlLeft+Wheel', gesture: 'zoom' },
      { keys: 'ControlRight+ShiftLeft+Wheel', gesture: 'zoom' },
      { keys: 'MetaLeft+Wheel', gesture: 'frameSeek' },
    ], false);
    expect(findOwn('Wheel', { ...noKeys, ctrlKey: true })).toBe('zoom');
    expect(findOwn('Wheel', { ...noKeys, ctrlKey: true, shiftKey: true })).toBe('zoom');
    expect(findOwn('Wheel', { ...noKeys, metaKey: true })).toBe('frameSeek');
    // Not bound here: the bare wheel does nothing.
    expect(findOwn('Wheel', noKeys)).toBeUndefined();
  });

  it('never takes a drag the editor does itself: in the simple editor Ctrl+drag copies a clip', () => {
    const bindings = [{ keys: 'ControlLeft+Drag', gesture: 'segment' as const }, { keys: 'AltLeft+Drag', gesture: 'segment' as const }];
    expect(makeMouseGestureFinder(bindings, false)('Drag', { ...noKeys, ctrlKey: true })).toBe('segment');
    expect(makeMouseGestureFinder(bindings, true)('Drag', { ...noKeys, ctrlKey: true })).toBeUndefined();
    expect(makeMouseGestureFinder(bindings, true)('Drag', { ...noKeys, altKey: true })).toBe('segment');
  });
});

describe('getActiveMouseBindings', () => {
  it('leaves out the drags the editor in use does itself', () => {
    const bindings = [{ keys: 'ControlLeft+Drag', gesture: 'segment' as const }, { keys: 'Drag', gesture: 'segment' as const }, { keys: 'ControlLeft+Wheel', gesture: 'zoom' as const }];
    expect(getActiveMouseBindings(bindings, true)).toEqual([{ keys: 'ControlLeft+Wheel', gesture: 'zoom' }]);
    expect(getActiveMouseBindings(bindings, false)).toEqual([{ keys: 'ControlLeft+Drag', gesture: 'segment' }, { keys: 'ControlLeft+Wheel', gesture: 'zoom' }]);
  });

  it('reserves Ctrl+drag only in the simple editor, and a plain drag in both', () => {
    expect(getReservedDrags(true)).toEqual(['Drag', 'ControlLeft+Drag']);
    expect(getReservedDrags(false)).toEqual(['Drag']);
  });
});

describe('findBindingClash', () => {
  const zoom = (binding: { gesture: string }) => binding.gesture === 'zoom';

  it('is nothing for keys no one has', () => {
    expect(findBindingClash('ControlLeft+ShiftLeft+Wheel', defaultMouseBindings, zoom)).toBeUndefined();
  });

  it("is the row's own binding, with either side of a modifier", () => {
    expect(findBindingClash('ControlRight+Wheel', defaultMouseBindings, zoom)).toEqual({ kind: 'own' });
  });

  it('is the other row that has the keys', () => {
    expect(findBindingClash('AltLeft+Wheel', defaultMouseBindings, zoom)).toEqual({ kind: 'taken', other: { keys: 'AltLeft+Wheel', gesture: 'frameSeek' } });
    expect(findBindingClash('Wheel', defaultMouseBindings, zoom)).toEqual({ kind: 'taken', other: { keys: 'Wheel', gesture: 'seek' } });
  });

  it('never meets a drag with a wheel, nor a mouse shortcut with a key one', () => {
    expect(findBindingClash('ShiftLeft+Drag', defaultMouseBindings, (binding) => binding.gesture === 'keyframeSeek')).toEqual({ kind: 'taken', other: { keys: 'ShiftLeft+Drag', gesture: 'segment' } });
    expect(findBindingClash('ShiftLeft+Drag', [{ keys: 'ShiftLeft+Wheel', gesture: 'keyframeSeek' }], () => false)).toBeUndefined();
    expect(findBindingClash('ControlLeft+Wheel', [{ keys: 'ControlLeft+KeyZ', action: 'undo' }], () => false)).toBeUndefined();
  });

  it('names a drag the editor does itself, before anything else', () => {
    const reserved = (keys: string) => (keys === 'ControlLeft+Drag' ? 'Copy a clip to another place' : undefined);
    expect(findBindingClash('ControlLeft+Drag', [{ keys: 'ControlLeft+Drag', gesture: 'segment' }], () => true, reserved)).toEqual({ kind: 'reserved', name: 'Copy a clip to another place' });
  });
});
