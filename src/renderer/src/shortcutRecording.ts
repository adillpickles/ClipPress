/**
 * The listeners of one recording of a shortcut (ShortcutField), all of them gone the moment it ends: a shortcut
 * recorded, or recording stopped. Ended at once, not when React next renders: the next notch of a scroll (or a
 * trackpad's next event), already on its way, finds no listener and doesn't record again.
 */
export function makeRecordingSession(target: EventTarget) {
  const session = new AbortController();
  return {
    listen: <K extends keyof WindowEventMap>(type: K, listener: (e: WindowEventMap[K]) => void, options: AddEventListenerOptions = {}) => {
      target.addEventListener(type, listener as EventListener, { ...options, signal: session.signal });
    },
    /** Ends it: true the first time only, so that only the first event that records does. */
    end: () => {
      if (session.signal.aborted) return false;
      session.abort();
      return true;
    },
    get ended() { return session.signal.aborted; },
  };
}

/** How long the wheel has to rest before a scroll that recorded a shortcut is over. */
export const wheelRestMs = 300;

/**
 * After a scroll records a shortcut, the rest of it is swallowed too (one notch can be several events, and a trackpad
 * keeps going), until the wheel rests: it would scroll the list under the pointer.
 */
export function swallowWheelUntilStill(target: EventTarget) {
  const listening = new AbortController();
  let timer = setTimeout(() => listening.abort(), wheelRestMs);
  target.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(timer);
    timer = setTimeout(() => listening.abort(), wheelRestMs);
  }, { capture: true, passive: false, signal: listening.signal });
}

/**
 * A press on the field recording the clip drag: it records when the button comes up, and the click that follows is
 * swallowed (it would land on the caps shown in the field's place, and record again). Only that click: the swallowing
 * ends just after the button comes up, as soon as the press is lost (cancelled, or the window left), or when aborted
 * (the field gone); else the next click anywhere would be eaten.
 */
export function recordOnRelease(target: EventTarget, onRelease: () => void) {
  const press = new AbortController();
  const { signal } = press;
  const lose = () => press.abort();
  target.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true, once: true, signal });
  target.addEventListener('pointerup', () => {
    // The click comes right after the button, before anything waiting for a timer.
    setTimeout(lose);
    onRelease();
  }, { capture: true, once: true, signal });
  target.addEventListener('pointercancel', lose, { capture: true, signal });
  target.addEventListener('blur', lose, { signal });
  return press;
}
