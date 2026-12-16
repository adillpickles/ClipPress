import orderBy from 'lodash/orderBy';
import uniq from 'lodash/uniq';

import type { MouseInput } from '../../common/mouseBindings';
import type { KeyBinding, MouseBinding, MouseGesture } from '../../common/types';
import { allModifiers, altModifiers, controlModifiers, isMac, metaModifiers, shiftModifiers } from './util';

/**
 * Pressed keys as a key binding, modifiers first in Windows' order (Ctrl + Shift + Alt + Win); empty when it isn't one:
 * only modifiers, or more than one other key. (Shared by Settings' shortcuts and the shortcuts dialog.)
 */
export function fixKeys(keys: string[]) {
  const uniqed = uniq(keys);
  const nonModifierKeys = uniqed.filter((key) => !allModifiers.has(key));
  if (nonModifierKeys.length !== 1) return [];
  return orderBy(uniqed, [(key) => !controlModifiers.has(key), (key) => !shiftModifiers.has(key), (key) => !altModifiers.has(key), (key) => !metaModifiers.has(key), (key) => key]);
}

/** A key press as a binding's keys: its modifiers read from the event (as the left ones), then the key itself. */
export function getEventBindingKeys(e: { code: string, ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean }) {
  const modifiers = [...(e.ctrlKey ? ['ControlLeft'] : []), ...(e.shiftKey ? ['ShiftLeft'] : []), ...(e.altKey ? ['AltLeft'] : []), ...(e.metaKey ? ['MetaLeft'] : [])];
  return fixKeys([...modifiers, e.code]).join('+');
}

/** Left and right modifier keys do the same (useKeyboard), so a binding's keys compare with both as the left one. */
export const normalizeBindingKeys = (keys: string) => uniq(keys.split('+').map((key) => key.replace(/^(Control|Shift|Alt|Meta)Right$/, '$1Left'))).sort().join('+');

/**
 * The twin getShownBindings hides beside these keys (Win+D beside Ctrl+D on Windows): it goes when they're replaced or
 * removed, or it would show up on its own as a shortcut Windows itself takes.
 */
export const getHiddenTwinKeys = (keys: string) => (keys.includes(isMac ? 'Meta' : 'Control') ? keys.replaceAll(isMac ? 'Meta' : 'Control', isMac ? 'Control' : 'Meta') : undefined);

/** On Windows a Windows-key twin of a Ctrl shortcut (and on a Mac a Ctrl twin of a Cmd one) isn't listed apart. */
export function getShownBindings(bindings: readonly KeyBinding[]) {
  const twinOf = (keys: string) => keys.replaceAll(isMac ? 'Control' : 'Meta', isMac ? 'Meta' : 'Control');
  return bindings.filter((binding) => !(binding.keys.includes(isMac ? 'Control' : 'Meta') && bindings.some((other) => other !== binding && other.keys === twinOf(binding.keys))));
}

export type BindingClash<B> = { kind: 'own' } | { kind: 'reserved', name: string } | { kind: 'taken', other: B };

/**
 * What new keys for a row would clash with: a binding of the row itself (nothing to do), keys the editor uses itself
 * (never taken), or another row's binding (Replace takes them). Left and right modifiers are the same keys; a key, a
 * wheel and a drag shortcut never clash, since each list holds one kind and a wheel's keys end in the wheel.
 */
export function findBindingClash<B extends { keys: string }>(keys: string, bindings: readonly B[], isOwn: (binding: B) => boolean, reservedName?: (other: string) => string | undefined): BindingClash<B> | undefined {
  const reserved = reservedName?.(keys);
  if (reserved != null) return { kind: 'reserved', name: reserved };
  const normalized = normalizeBindingKeys(keys);
  const other = bindings.find((binding) => normalizeBindingKeys(binding.keys) === normalized);
  if (other == null) return undefined;
  return isOwn(other) ? { kind: 'own' } : { kind: 'taken', other };
}

interface ModifierFlags { ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean }

/**
 * Drags the editor does itself, which the clip drag never takes there: a plain one moves the playhead (and in the simple
 * editor a clip to another place), Ctrl+drag copies a clip there in the simple editor.
 */
export const getReservedDrags = (simpleMode: boolean) => (simpleMode ? ['Drag', 'ControlLeft+Drag'] : ['Drag']);

/** The mouse shortcuts that work in this editor: not one of the drags it does itself. */
export function getActiveMouseBindings<T extends MouseBinding>(bindings: readonly T[], simpleMode: boolean) {
  const reserved = new Set(getReservedDrags(simpleMode).map((keys) => normalizeBindingKeys(keys)));
  return bindings.filter((binding) => !reserved.has(normalizeBindingKeys(binding.keys)));
}

/**
 * The gesture a wheel or a press does with the keys held: only one whose keys are exactly those (as with key
 * shortcuts), so Ctrl+Alt+scroll is neither Ctrl's nor Alt's. Made once per change of the bindings, for every wheel event.
 */
export function makeMouseGestureFinder(bindings: readonly MouseBinding[], simpleMode: boolean) {
  const byKeys = new Map<string, MouseGesture>();
  for (const { keys, gesture } of getActiveMouseBindings(bindings, simpleMode)) {
    const normalized = normalizeBindingKeys(keys);
    if (!byKeys.has(normalized)) byKeys.set(normalized, gesture);
  }
  // The event's own flags: an event's properties don't spread.
  return (input: MouseInput, e: ModifierFlags) => byKeys.get(normalizeBindingKeys(getEventBindingKeys({ code: input, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey })));
}
