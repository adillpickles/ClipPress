import orderBy from 'lodash/orderBy';
import uniq from 'lodash/uniq';

import { defaultMouseBindings } from '../../common/defaultKeyBindings';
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

/** The same shortcuts, whatever the order of their keys or the side of a modifier. */
export function sameBindingKeys(a: readonly { keys: string }[], b: readonly { keys: string }[]) {
  const keysOf = (bindings: readonly { keys: string }[]) => new Set(bindings.map((binding) => normalizeBindingKeys(binding.keys)));
  const [setA, setB] = [keysOf(a), keysOf(b)];
  return setA.size === setB.size && [...setA].every((keys) => setB.has(keys));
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
 * Drags the editor does itself, which the clip drag never takes there: a plain one moves the playhead, or a clip to
 * another place, and Ctrl+drag copies a clip there. (In advanced mode Ctrl+drag can still be given to the clip drag, as it
 * always could: it then trims and moves the clip's times instead of copying it.)
 */
export const getReservedDrags = (simpleMode: boolean) => (simpleMode ? ['Drag', 'ControlLeft+Drag'] : ['Drag']);

/** The mouse shortcuts that work in this editor: not one of the drags it does itself. */
export function getActiveMouseBindings<T extends MouseBinding>(bindings: readonly T[], simpleMode: boolean) {
  const reserved = new Set(getReservedDrags(simpleMode).map((keys) => normalizeBindingKeys(keys)));
  return bindings.filter((binding) => !reserved.has(normalizeBindingKeys(binding.keys)));
}

/** A gesture's shortcuts as this editor shows them differ from its defaults (its row has a ↺). */
export const isMouseGestureChanged = (bindings: readonly MouseBinding[], gesture: MouseGesture, simpleMode: boolean) => !sameBindingKeys(
  getActiveMouseBindings(bindings.filter((binding) => binding.gesture === gesture), simpleMode),
  defaultMouseBindings.filter((binding) => binding.gesture === gesture),
);

/**
 * A gesture back to its defaults, as a key row goes back: a default another gesture took meanwhile comes back. Only
 * what this editor shows: a drag it does itself, kept for the other editor, stays there.
 */
export function revertMouseGesture(bindings: readonly MouseBinding[], gesture: MouseGesture, simpleMode: boolean) {
  const defaults = defaultMouseBindings.filter((binding) => binding.gesture === gesture);
  const taken = new Set(defaults.map((binding) => normalizeBindingKeys(binding.keys)));
  const shown = new Set(getActiveMouseBindings(bindings, simpleMode));
  return [...bindings.filter((binding) => !(binding.gesture === gesture && shown.has(binding)) && !taken.has(normalizeBindingKeys(binding.keys))), ...defaults];
}

const modifierNames = new Set(['Control', 'Shift', 'Alt', 'Meta']);
// Which of the 16 sets of modifiers is held.
const getModifierIndex = (e: ModifierFlags) => (e.ctrlKey ? 1 : 0) + (e.shiftKey ? 2 : 0) + (e.altKey ? 4 : 0) + (e.metaKey ? 8 : 0);

/**
 * The gesture a wheel or a press does with the keys held: only one whose keys are exactly those (as with key
 * shortcuts), so Ctrl+Alt+scroll is neither Ctrl's nor Alt's. Worked out once per change of the bindings, by the set of
 * modifiers held, so that each wheel event is a single lookup.
 */
export function makeMouseGestureFinder(bindings: readonly MouseBinding[], simpleMode: boolean) {
  const byInput: Record<MouseInput, (MouseGesture | undefined)[]> = { Wheel: [], Drag: [] };
  for (const { keys, gesture } of getActiveMouseBindings(bindings, simpleMode)) {
    const parts = keys.split('+');
    const input = parts.pop();
    const modifiers = parts.map((key) => key.replace(/(Left|Right)$/, ''));
    if ((input === 'Wheel' || input === 'Drag') && modifiers.every((modifier) => modifierNames.has(modifier))) {
      const index = getModifierIndex({ ctrlKey: modifiers.includes('Control'), shiftKey: modifiers.includes('Shift'), altKey: modifiers.includes('Alt'), metaKey: modifiers.includes('Meta') });
      // The first binding with these keys wins.
      byInput[input][index] ??= gesture;
    }
  }
  return (input: MouseInput, e: ModifierFlags) => byInput[input][getModifierIndex(e)];
}
