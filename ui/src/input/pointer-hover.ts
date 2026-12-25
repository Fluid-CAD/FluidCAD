/**
 * Whether the pointer in use can show where it is before it presses.
 *
 * A mouse can. A finger cannot: it has no events before contact. A pen can
 * on hardware that reports it above the glass and cannot on the rest (an
 * Apple Pencil on an older iPad, most passive styluses), and no API says
 * which: the only evidence is a pen `pointermove` with nothing pressed, which
 * a pen that cannot hover never sends. So a pen counts as hovering once one
 * has been seen to, and as a finger until then.
 *
 * Whatever is revealed by hovering — the connectors of the part under the
 * cursor — has to be shown outright to a pointer that cannot.
 *
 * A module of its own beside `pointer-kind.ts`, which it reads: the kind in
 * use is that module's, and this one fact more, whether a pen was ever seen
 * above the glass, is all that is kept here.
 */

import { lastPointerKind, onPointerKindChange } from './pointer-kind';

type Listener = (canHover: boolean) => void;

let penHoverSeen = false;
let installed = false;
let lastAnswer: boolean | null = null;
const listeners = new Set<Listener>();

function answer(): boolean {
  const kind = lastPointerKind();
  return kind === 'mouse' || (kind === 'pen' && penHoverSeen);
}

function publish(): void {
  const now = answer();
  if (now === lastAnswer) {
    return;
  }
  lastAnswer = now;
  for (const fn of [...listeners]) {
    fn(now);
  }
}

function notePenMove(e: Event): void {
  const move = e as PointerEvent;
  if (penHoverSeen || move.pointerType !== 'pen' || move.buttons !== 0) {
    return;
  }
  // Hover is a property of the hardware: seen once, it holds for the session.
  penHoverSeen = true;
  publish();
}

function install(): void {
  if (installed || typeof window === 'undefined') {
    return;
  }
  installed = true;
  lastAnswer = answer();
  // Capture phase and after the kind tracker (this module imports it, so its
  // listener is on the window first): the kind is already the pen's when the
  // move that proves the hover is read.
  window.addEventListener('pointermove', notePenMove, { capture: true, passive: true });
  onPointerKindChange(publish);
}

/** Whether the pointer in use hovers: a mouse, or a pen that has been seen above the glass. */
export function pointerCanHover(): boolean {
  install();
  return answer();
}

/** Called whenever {@link pointerCanHover} changes. Returns the unsubscribe. */
export function onPointerHoverChange(fn: Listener): () => void {
  install();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Forget that a pen was seen hovering. For tests: the suite shares one
 * window and one copy of this module, and a hover, once seen, holds for the
 * session.
 */
export function forgetPenHover(): void {
  penHoverSeen = false;
  publish();
}

install();
