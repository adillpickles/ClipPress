import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FiPlus, FiX } from 'react-icons/fi';

import type { MouseInput } from '../../../common/mouseBindings';
import { mouseGestureInputs } from '../../../common/mouseBindings';
import type { KeyBinding, KeyboardAction, MouseBinding, MouseGesture } from '../../../common/types';
import Kbd from './Kbd';
import { findBindingClash, fixKeys, getHiddenTwinKeys } from '../shortcutKeys';
import { allModifiers, splitKeyboardKeys } from '../util';
import styles from './ShortcutField.module.css';

function Caps({ keys }: { keys: readonly string[] }) {
  return (
    <span className={styles['caps']}>
      {keys.map((key, i) => (
        <Fragment key={key}>
          {i > 0 && <span className={styles['plus']}>+</span>}
          <Kbd code={key} />
        </Fragment>
      ))}
    </span>
  );
}

const modifierFlags = [
  ['Control', 'ctrlKey'],
  ['Shift', 'shiftKey'],
  ['Alt', 'altKey'],
  ['Meta', 'metaKey'],
] as const;

interface ModifierFlags { ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean }

/**
 * The modifiers held during a key, wheel or pointer event, read from the event itself: one whose own key press never
 * reached the page (held before recording started, say) still counts. Left unless that side's key was seen.
 */
function getHeldModifiers(e: ModifierFlags, sides: Map<string, string>) {
  return modifierFlags.flatMap(([name, flag]) => (e[flag] ? [sides.get(name) ?? `${name}Left`] : []));
}

/** How long "another app may be using that shortcut" shows once ClipPress has the focus again. */
const missedHintMs = 6000;

/** How long the wheel has to rest before a scroll that recorded a shortcut is over. */
const wheelRestMs = 300;

/**
 * After a scroll records a shortcut, the rest of it is swallowed too (one notch can be several events, and a trackpad
 * keeps going), until the wheel rests: it would scroll the list under the pointer.
 */
function swallowWheelUntilStill() {
  const listening = new AbortController();
  let timer = setTimeout(() => listening.abort(), wheelRestMs);
  window.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(timer);
    timer = setTimeout(() => listening.abort(), wheelRestMs);
  }, { capture: true, passive: false, signal: listening.signal });
}

/**
 * A row's shortcuts as key caps that can be changed: click one, the empty one or the "+" and record new ones. Held
 * modifiers show as they're held, drawn pressed in ClipPress blue. A key shortcut is set the moment its other key goes
 * down; a mouse one the moment the wheel turns, or the field is clicked (the clip drag), with whatever keys are held.
 * Escape cancels, ✕ removes one, and keys another row has ask before taking them over.
 */
function BindingField<B extends { keys: string }, O extends string>({ input, owner, ownerOf, nameOf, make, label, shown, bindings, setBindings, hiddenTwinOf, reservedName, recordAtStart = false, canAddMore = true, className }: {
  /** What records a shortcut: a key, or the wheel or a click with the keys held. */
  input: 'key' | MouseInput,
  /** This row's action or gesture. */
  owner: O,
  ownerOf: (binding: B) => O,
  /** The name of another row's action or gesture, for "Already used by…". */
  nameOf: (other: O) => string,
  make: (keys: string) => B,
  label: string,
  /** This row's bindings to show. */
  shown: readonly B[],
  /** Every binding of its kind, which a new one can't share keys with. */
  bindings: readonly B[],
  setBindings: (update: (all: B[]) => B[]) => void,
  /** The binding hidden beside one (a Windows-key twin of a Ctrl shortcut), which goes with it. */
  hiddenTwinOf?: ((keys: string) => string | undefined) | undefined,
  /** Keys the editor uses itself, by the name of what they do: never taken. */
  reservedName?: ((keys: string) => string | undefined) | undefined,
  /** Records a new shortcut straight away (a quick export just added). */
  recordAtStart?: boolean,
  /** The "+" for another shortcut; without it (a tight row), more are added in the Shortcuts tab. */
  canAddMore?: boolean,
  className?: string | undefined,
}) {
  const { t } = useTranslation();
  // Which binding is being recorded: its keys, or '' for a new one.
  const [recording, setRecording] = useState<string | undefined>(recordAtStart ? '' : undefined);
  const [held, setHeld] = useState<string[]>([]);
  // Keys another row has (Replace takes them), or that the editor keeps for itself (nothing to replace).
  const [conflict, setConflict] = useState<{ keys: string, replacing: string, name: string, other?: B | undefined }>();
  // Keys held, then let go with no other key: another program (an overlay, a recorder) took that key on its way here.
  const [missed, setMissed] = useState(false);
  const heldRef = useRef<string[]>([]);
  // Every modifier held since none were, and whether a key that isn't one came in meanwhile.
  const pressedRef = useRef(new Set<string>());
  const sawKeyRef = useRef(false);
  const sidesRef = useRef(new Map<string, string>());
  const conflictRef = useRef<HTMLDivElement>(null);
  // The listening field, which a click records the clip drag on.
  const slotRef = useRef<HTMLSpanElement>(null);

  // The question can open below the visible part of a long list.
  useEffect(() => {
    if (conflict != null) conflictRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [conflict]);

  const stop = useCallback(() => {
    setRecording(undefined);
    setHeld([]);
    heldRef.current = [];
    sidesRef.current = new Map();
  }, []);

  const updateHeld = useCallback((keys: string[]) => {
    heldRef.current = keys;
    keys.forEach((key) => pressedRef.current.add(key));
    setHeld(keys);
  }, []);

  // The hint stays a few seconds after ClipPress has the focus back (an overlay may have taken it).
  useEffect(() => {
    if (!missed) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const startTimer = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setMissed(false), missedHintMs);
    };
    if (document.hasFocus()) startTimer();
    window.addEventListener('focus', startTimer);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', startTimer);
    };
  }, [missed]);

  // A binding with these keys, or with the twin hidden beside them.
  const hasKeys = useCallback((binding: B, keys: string) => binding.keys === keys || binding.keys === hiddenTwinOf?.(keys), [hiddenTwinOf]);

  const save = useCallback((keys: string, replacing: string, takeFrom?: B) => {
    setBindings((all) => [
      ...all.filter((binding) => !(replacing !== '' && ownerOf(binding) === owner && hasKeys(binding, replacing)) && !(takeFrom != null && ownerOf(binding) === ownerOf(takeFrom) && hasKeys(binding, takeFrom.keys))),
      make(keys),
    ]);
  }, [hasKeys, make, owner, ownerOf, setBindings]);

  const commit = useCallback((keys: string, replacing: string) => {
    stop();
    if (keys === replacing) return;
    const clash = findBindingClash(keys, bindings, (binding) => ownerOf(binding) === owner, reservedName);
    if (clash?.kind === 'own') return;
    if (clash?.kind === 'reserved') setConflict({ keys, replacing, name: clash.name });
    else if (clash?.kind === 'taken') setConflict({ keys, replacing, name: nameOf(ownerOf(clash.other)), other: clash.other });
    else save(keys, replacing);
  }, [bindings, nameOf, owner, ownerOf, reservedName, save, stop]);

  useEffect(() => {
    if (recording == null) return undefined;
    // With whatever modifiers the event says are held.
    const record = (e: ModifierFlags, code: string) => {
      const keys = fixKeys([...getHeldModifiers(e, sidesRef.current), code]);
      if (keys.length > 0) commit(keys.join('+'), recording);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // The keys are this field's while it records: nothing else in the app reacts to them.
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      setMissed(false);
      if (allModifiers.has(e.code)) {
        sidesRef.current.set(e.code.replace(/(Left|Right)$/, ''), e.code);
        updateHeld(getHeldModifiers(e, sidesRef.current));
        return;
      }
      sawKeyRef.current = true;
      // A mouse shortcut has no other key, so Escape cancels it with keys held too.
      if (e.code === 'Escape' && (input !== 'key' || getHeldModifiers(e, sidesRef.current).length === 0)) {
        stop();
        return;
      }
      // Set the moment the key that isn't a modifier goes down; a mouse shortcut's other keys do nothing.
      if (input === 'key') record(e, e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const wasHeld = heldRef.current.length > 0;
      updateHeld(getHeldModifiers(e, sidesRef.current));
      if (!wasHeld || heldRef.current.length > 0) return;
      // Shift alone is a hesitation more than a shortcut another program would take. A mouse shortcut's keys are let
      // go of without another key anyway.
      if (input === 'key' && !sawKeyRef.current && [...pressedRef.current].some((key) => !key.startsWith('Shift'))) setMissed(true);
      pressedRef.current = new Set();
      sawKeyRef.current = false;
    };
    // Leaving with keys held: Alt alone is Alt+Tab, expected; others mean a program took the shortcut (Win+G opens
    // the Game Bar, say).
    const onBlur = () => {
      const keys = heldRef.current;
      if (input === 'key' && keys.length > 0 && !(keys.length === 1 && keys[0]!.startsWith('Alt'))) setMissed(true);
      stop();
    };
    // A click anywhere ends recording, when the button comes up: ending it on the way down would remove the element
    // under the pointer mid-press, and the dialog would take that for a click outside it and close. A press on the
    // listening field itself records the clip drag, with the keys held at the press, also when the button comes up.
    const onPointerDown = (e: PointerEvent) => {
      if (input === 'Drag' && e.button === 0 && e.target instanceof Node && slotRef.current?.contains(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        const pressed: ModifierFlags = { ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey };
        // The click that follows would land on the caps shown in the field's place, and record again.
        const swallowClick = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallowClick, { capture: true, once: true });
        window.addEventListener('pointerup', () => {
          setTimeout(() => window.removeEventListener('click', swallowClick, true));
          // Unless Escape or leaving the window called it off meanwhile.
          if (slotRef.current != null) record(pressed, 'Drag');
        }, { capture: true, once: true });
        return;
      }
      window.addEventListener('pointerup', stop, { capture: true, once: true });
    };
    // The wheel is this field's while it records a wheel shortcut: the list doesn't scroll, nor the timeline move.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      record(e, 'Wheel');
      swallowWheelUntilStill();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onBlur);
    if (input === 'Wheel') window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('wheel', onWheel, true);
    };
  }, [commit, input, recording, stop, updateHeld]);

  const start = (keys: string) => {
    setConflict(undefined);
    setMissed(false);
    sidesRef.current = new Map();
    pressedRef.current = new Set();
    sawKeyRef.current = false;
    updateHeld([]);
    setRecording(keys);
  };

  // The modifiers held so far, in the order a shortcut shows them.
  const heldShown = fixKeys([...held, 'KeyA']).filter((key) => key !== 'KeyA');
  const prompts = { key: t('Press keys…'), Wheel: t('Scroll the wheel…'), Drag: t('Click here…') };
  const recordingSlot = (
    <span ref={slotRef} className={[styles['slot'], styles['recordingSlot'], ...(input === 'Drag' ? [styles['clickSlot']] : [])].join(' ')} aria-live="polite" data-shortcut-recording="">
      {held.length > 0 ? (
        <>
          <Caps keys={heldShown} />
          {/* The wheel or the click still to come, faint until it's done. */}
          {input !== 'key' && (
            <>
              <span className={styles['plus']}>+</span>
              <span className={styles['pendingCap']}><Kbd code={input} /></span>
            </>
          )}
        </>
      ) : <span className={styles['prompt']}>{prompts[input]}</span>}
    </span>
  );

  return (
    <div className={[styles['field'], ...(className != null ? [className] : [])].join(' ')}>
      <div className={styles['slots']}>
        {shown.map(({ keys }) => (recording === keys ? <Fragment key={keys}>{recordingSlot}</Fragment> : (
          <span key={keys} className={styles['bindingWrap']}>
            <button type="button" className={styles['slot']} onClick={() => start(keys)} aria-label={t('Change the shortcut for {{action}}', { action: label })}>
              <Caps keys={splitKeyboardKeys(keys)} />
            </button>
            <button type="button" className={styles['remove']} onClick={() => setBindings((all) => all.filter((binding) => !(ownerOf(binding) === owner && hasKeys(binding, keys))))} title={t('Remove shortcut')} aria-label={t('Remove shortcut')}>
              <FiX aria-hidden />
            </button>
          </span>
        )))}
        {recording === '' && recordingSlot}
        {recording !== '' && shown.length === 0 && (
          // Not set: an empty key cap to fill.
          <button type="button" className={[styles['slot'], styles['emptySlot']].join(' ')} onClick={() => start('')} title={t('Set a shortcut')} aria-label={t('Set a shortcut for {{action}}', { action: label })}>
            <span className={styles['emptyCap']} />
          </button>
        )}
        {/* At the end of every row, set or not, so the key caps of all rows line up. */}
        {canAddMore && (
        <button
          type="button"
          className={[styles['slot'], styles['addSlot'], ...(recording != null ? [styles['addSlotHidden']] : [])].join(' ')}
          onClick={() => start('')}
          tabIndex={recording != null ? -1 : undefined}
          title={shown.length > 0 ? t('Add another shortcut') : t('Set a shortcut')}
          aria-label={shown.length > 0 ? t('Add another shortcut for {{action}}', { action: label }) : t('Set a shortcut for {{action}}', { action: label })}
        >
          <FiPlus aria-hidden />
        </button>
        )}
      </div>
      {missed && conflict == null && <div className={styles['missed']} role="status">{t('Another app may be using that shortcut.')}</div>}
      {conflict != null && (
        <div ref={conflictRef} className={styles['conflict']} role="alert">
          <span>{t('Already used by "{{action}}".', { action: conflict.name })}</span>
          {conflict.other != null && <button type="button" className={styles['conflictButton']} onClick={() => { save(conflict.keys, conflict.replacing, conflict.other); setConflict(undefined); }}>{t('Replace')}</button>}
          <button type="button" className={styles['conflictButton']} onClick={() => setConflict(undefined)}>{t('Cancel')}</button>
        </div>
      )}
    </div>
  );
}

const keyBindingAction = (binding: KeyBinding) => binding.action;

/**
 * An action's key shortcuts (see BindingField): click one, the empty one or the "+" and press the new keys.
 */
export default function ShortcutField({ action, label, shown, keyBindings, setKeyBindings, getActionName, recordAtStart = false, canAddMore = true, className }: {
  action: KeyboardAction,
  label: string,
  /** This action's bindings to show (a Windows-key twin of a Ctrl one isn't shown on Windows). */
  shown: readonly KeyBinding[],
  keyBindings: readonly KeyBinding[],
  setKeyBindings: (update: (bindings: KeyBinding[]) => KeyBinding[]) => void,
  getActionName: (other: KeyboardAction) => string,
  /** Records a new shortcut straight away (a quick export just added). */
  recordAtStart?: boolean,
  /** The "+" for another shortcut; without it (a tight row), more are added in the Shortcuts tab. */
  canAddMore?: boolean,
  className?: string | undefined,
}) {
  const make = useCallback((keys: string): KeyBinding => ({ action, keys }), [action]);
  return (
    <BindingField
      input="key"
      owner={action}
      ownerOf={keyBindingAction}
      nameOf={getActionName}
      make={make}
      label={label}
      shown={shown}
      bindings={keyBindings}
      setBindings={setKeyBindings}
      hiddenTwinOf={getHiddenTwinKeys}
      recordAtStart={recordAtStart}
      canAddMore={canAddMore}
      className={className}
    />
  );
}

const mouseBindingGesture = (binding: MouseBinding) => binding.gesture;

/**
 * A mouse gesture's shortcuts, recorded like keys: click the caps, hold any keys (or none), then scroll the wheel, or
 * for the clip drag click the field itself.
 */
export function GestureField({ gesture, label, shown, mouseBindings, setMouseBindings, getGestureName, getReservedName }: {
  gesture: MouseGesture,
  label: string,
  /** This gesture's bindings that work in the editor in use. */
  shown: readonly MouseBinding[],
  mouseBindings: readonly MouseBinding[],
  setMouseBindings: (update: (bindings: MouseBinding[]) => MouseBinding[]) => void,
  getGestureName: (other: MouseGesture) => string,
  /** Drags the editor does itself, by the name of what they do. */
  getReservedName?: ((keys: string) => string | undefined) | undefined,
}) {
  const make = useCallback((keys: string): MouseBinding => ({ gesture, keys }), [gesture]);
  return (
    <BindingField
      input={mouseGestureInputs[gesture]}
      owner={gesture}
      ownerOf={mouseBindingGesture}
      nameOf={getGestureName}
      make={make}
      label={label}
      shown={shown}
      bindings={mouseBindings}
      setBindings={setMouseBindings}
      reservedName={getReservedName}
    />
  );
}

/** Keys set elsewhere (the menu's own): shown like the others, with the room the "+" takes, so every row lines up. */
export function FixedShortcut({ keys, title }: { keys: string, title: string }) {
  return (
    <div className={styles['field']}>
      <div className={styles['slots']}>
        <span className={[styles['slot'], styles['fixedSlot']].join(' ')} title={title}>
          <Caps keys={splitKeyboardKeys(keys)} />
        </span>
        <span className={[styles['slot'], styles['addSlot'], styles['addSlotHidden']].join(' ')} aria-hidden />
      </div>
    </div>
  );
}
