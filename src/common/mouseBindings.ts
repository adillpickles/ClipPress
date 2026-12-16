import { defaultMouseBindings } from './defaultKeyBindings.js';
import type { MouseBinding, MouseGesture } from './types.ts';

/** The mouse's part of a mouse shortcut, last in its keys: the wheel, or a press (and drag). */
export type MouseInput = 'Wheel' | 'Drag';

/** What each gesture is done with. */
export const mouseGestureInputs: Record<MouseGesture, MouseInput> = { seek: 'Wheel', zoom: 'Wheel', frameSeek: 'Wheel', keyframeSeek: 'Wheel', segment: 'Drag' };

const modifierCodes = new Set(['ControlLeft', 'ControlRight', 'ShiftLeft', 'ShiftRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']);

/** A binding ClipPress can use: a gesture it knows, with that gesture's own input last and only modifiers before it. */
function isValidMouseBinding(binding: unknown): binding is MouseBinding {
  if (binding == null || typeof binding !== 'object') return false;
  const { keys, gesture } = binding as Partial<Record<keyof MouseBinding, unknown>>;
  if (typeof keys !== 'string' || typeof gesture !== 'string' || !Object.hasOwn(mouseGestureInputs, gesture)) return false;
  const parts = keys.split('+');
  return parts.at(-1) === mouseGestureInputs[gesture as MouseGesture] && parts.slice(0, -1).every((part) => modifierCodes.has(part));
}

/**
 * A hand-edited settings file (Help > Configuration file) mustn't stop ClipPress from starting: only well-formed mouse
 * shortcuts are kept, and the default ones if the list itself is broken. The same list when nothing was dropped.
 */
export function sanitizeMouseBindings(stored: unknown): MouseBinding[] {
  if (!Array.isArray(stored)) return defaultMouseBindings;
  const valid = stored.filter((binding: unknown): binding is MouseBinding => isValidMouseBinding(binding));
  return valid.length === stored.length ? stored as MouseBinding[] : valid;
}

type LegacyModifier = 'ctrl' | 'shift' | 'alt' | 'meta';
const legacyModifierCodes: Record<LegacyModifier, string> = { ctrl: 'ControlLeft', shift: 'ShiftLeft', alt: 'AltLeft', meta: 'MetaLeft' };
const isLegacyModifier = (value: unknown): value is LegacyModifier => typeof value === 'string' && Object.hasOwn(legacyModifierCodes, value);

/** Where the mouse's shortcuts were kept before they were recorded like keys (Beta 7), and their gestures. */
const legacyGestureSettings = [
  { setting: 'mouseWheelZoomModifierKey', gesture: 'zoom', fallback: 'ctrl' },
  { setting: 'mouseWheelFrameSeekModifierKey', gesture: 'frameSeek', fallback: 'alt' },
  { setting: 'mouseWheelKeyframeSeekModifierKey', gesture: 'keyframeSeek', fallback: 'shift' },
  { setting: 'segmentMouseModifierKey', gesture: 'segment', fallback: 'shift' },
] as const satisfies readonly { setting: string, gesture: Exclude<MouseGesture, 'seek'>, fallback: LegacyModifier }[];

/** The settings migrateLegacyMouseSettings reads, which the settings file then no longer needs. */
export const legacyMouseSettings = [...legacyGestureSettings.map(({ setting }) => setting), 'extraMouseModifierKeys'] as const;

export type LegacyMouseSettings = Partial<Record<typeof legacyMouseSettings[number], unknown>>;

/**
 * The mouse's shortcuts from the settings before Beta 7, so nobody's customised gesture is lost: each gesture's own
 * modifier, then those added for it in Settings. A modifier two wheel gestures had did the first one's job (zoom, then
 * frames, then keyframes), so only that one keeps it. Plain scroll moved along the timeline, and still does.
 */
export function migrateLegacyMouseSettings(legacy: LegacyMouseSettings): MouseBinding[] {
  const extra: Record<string, unknown> = legacy.extraMouseModifierKeys != null && typeof legacy.extraMouseModifierKeys === 'object' ? legacy.extraMouseModifierKeys as Record<string, unknown> : {};
  const taken = new Set<string>();
  const migrated = legacyGestureSettings.flatMap(({ setting, gesture, fallback }) => {
    const own = legacy[setting];
    const added = extra[gesture];
    const modifiers = new Set([isLegacyModifier(own) ? own : fallback, ...(Array.isArray(added) ? added.filter((modifier: unknown): modifier is LegacyModifier => isLegacyModifier(modifier)) : [])]);
    return [...modifiers].flatMap((modifier) => {
      const keys = `${legacyModifierCodes[modifier]}+${mouseGestureInputs[gesture]}`;
      if (taken.has(keys)) return [];
      taken.add(keys);
      return [{ keys, gesture }];
    });
  });
  return [{ keys: 'Wheel', gesture: 'seek' }, ...migrated];
}
