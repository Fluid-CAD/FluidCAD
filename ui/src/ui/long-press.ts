import { HeldAnswer, startHold } from '../input/hold-timer';
import { exceedsTapSlop, longPressMs, NATIVE_MENU_GRACE_MS } from '../input/pointer-kind';

/**
 * A finger's or a pen's right click: held still on an element for the long
 * press time of its kind, it asks for the menu a right click opens there.
 *
 * The browsers do not agree on this press. Chromium on Android and on
 * Windows sends `contextmenu` for it (Windows only once the finger lifts);
 * Safari on an iPad sends nothing at all. So the press is timed here, and a
 * `contextmenu` the browser sends for the same press is the same answer, not
 * a second one: whichever comes first opens the menu, and the other is
 * dropped. A page that froze while the pointer was down hears a waiting lift
 * before the press is answered (`startHold`), so a short tap stays a tap. And
 * where the lift is heard only after our answer but happened before the time
 * was up, the answer is taken back and the tap is the element's (`HeldAnswer`).
 *
 * What it leaves alone:
 * - a mouse, which has a right button and never gets here;
 * - scrolling. The element keeps its default `touch-action`; a pan takes the
 *   pointer away (`pointercancel`), moves it past the tap slop or scrolls an
 *   ancestor, and each of those ends the press unanswered;
 * - a plain tap, whose click is the element's as it always was.
 *
 * A row that is `draggable` (History rows are) gets a third answer to the
 * same press where a long press also starts an HTML5 drag (Chromium on
 * Android since about version 100, Safari on an iPad). The menu wins: a drag
 * that starts once the press is nearly a long press, or after the menu has
 * opened, is cancelled before the row hears of it, so a menu and a drag never
 * run together, and which of two 400 ms timers fired first decides nothing.
 * The drag has its own entry in those menus ("Move into part…"). A drag that
 * starts earlier than that is not the browser's long press but the pointer's
 * own (a pen that drags the way a mouse does): the press stands down and no
 * menu opens.
 */

/** Where a long press is, and whose. */
export interface LongPress {
  clientX: number;
  clientY: number;
  /** Named as on a pointer event, so `pointerKindOf` reads a press and a `contextmenu` alike. */
  pointerType: 'touch' | 'pen';
  /** What the pointer went down on. */
  target: EventTarget | null;
}

/**
 * Called with the press once it has lasted. Returning `false` says nothing
 * was opened: the press goes on as if it had not been timed (its click
 * arrives, and so does the browser's own `contextmenu`).
 *
 * Returning a function says how to close what was opened, and only that: it
 * is called when the press turns out to have been a tap whose lift was heard
 * late. Without one, what was opened stays.
 */
export type LongPressHandler = (press: LongPress) => boolean | void | (() => void);

/**
 * A handler's answer for an owner that keeps the one menu it has open in a
 * field: false when `current` is empty, else the function that closes the
 * menu that is there now, and no menu opened later.
 */
export function closerOf<T>(current: () => T | null, close: () => void): false | (() => void) {
  const opened = current();
  return opened !== null && (() => {
    if (current() === opened) {
      close();
    }
  });
}

/**
 * How long after an answered press lifts its `click` may still arrive, ms:
 * the 300 ms a browser can hold a tap back for, and some.
 */
const CLICK_GRACE_MS = 350;

/**
 * A drag that starts this far into the long press time is the browser's own
 * long press, answered with a drag; one that starts sooner is a pointer
 * dragging.
 */
const DRAG_IS_LONG_PRESS = 0.75;

interface Press {
  el: HTMLElement;
  handler: LongPressHandler;
  /** The `pointerdown` that began it: it reaches the window's listener too. */
  origin: Event;
  pointerId: number;
  kind: 'touch' | 'pen';
  x: number;
  y: number;
  target: EventTarget | null;
  downAt: number;
  /** Stops the timing of the press; null once it is not timed any more. */
  cancelHold: (() => void) | null;
  /** A menu answers this press — ours, or the one the browser's `contextmenu` opened. */
  answered: boolean;
  /** Our timer's answer, while a late lift can still take it back. */
  answer: HeldAnswer | null;
  /** The pointer is up; what is left is to drop the events that trail it. */
  lifted: boolean;
  /** The lift's click has not been seen yet, and is not the element's. */
  clickOwed: boolean;
  clickTimer: ReturnType<typeof setTimeout> | null;
  endTimer: ReturnType<typeof setTimeout> | null;
}

// One at a time: a second pointer ends the press of the first.
let press: Press | null = null;

const PASSIVE = { capture: true, passive: true } as const;
const ACTIVE = { capture: true } as const;

/**
 * Time long presses on `el`. Returns the detach.
 *
 * The only listener that stays on is one `pointerdown` on `el`: everything
 * else is on the window for the length of one press, so rows that are thrown
 * away with their panel's next render leave nothing behind.
 */
export function onLongPress(el: HTMLElement, handler: LongPressHandler): () => void {
  const onPointerDown = (e: PointerEvent) => {
    if ((e.pointerType !== 'touch' && e.pointerType !== 'pen') || !e.isPrimary || e.button !== 0) {
      return;
    }
    // An element inside another that is timed too: the inner one has it.
    if (press?.origin === e) {
      return;
    }
    begin(el, handler, e);
  };
  el.addEventListener('pointerdown', onPointerDown);
  return () => {
    el.removeEventListener('pointerdown', onPointerDown);
    if (press?.el === el) {
      end();
    }
  };
}

function begin(el: HTMLElement, handler: LongPressHandler, e: PointerEvent): void {
  // A press still listed lifted without being heard.
  end();
  const kind = e.pointerType as 'touch' | 'pen';
  press = {
    el, handler, origin: e, pointerId: e.pointerId, kind,
    x: e.clientX, y: e.clientY, target: e.target, downAt: Date.now(),
    cancelHold: startHold(longPressMs(kind), () => answer(true), () => Date.now()),
    answered: false, answer: null, lifted: false, clickOwed: false, clickTimer: null, endTimer: null,
  };
  window.addEventListener('pointerdown', onOtherPointerDown, PASSIVE);
  window.addEventListener('pointermove', onPointerMove, PASSIVE);
  window.addEventListener('pointerup', onPointerEnd, PASSIVE);
  window.addEventListener('pointercancel', onPointerEnd, PASSIVE);
  window.addEventListener('scroll', onScroll, PASSIVE);
  window.addEventListener('contextmenu', onContextMenu, ACTIVE);
  window.addEventListener('dragstart', onDragStart, ACTIVE);
  window.addEventListener('click', onClick, ACTIVE);
}

/** The press is over, answered or not: nothing is timed and nothing is dropped any more. */
function end(): void {
  if (!press) {
    return;
  }
  press.cancelHold?.();
  press.answer?.stand();
  for (const timer of [press.clickTimer, press.endTimer]) {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
  press = null;
  window.removeEventListener('pointerdown', onOtherPointerDown, PASSIVE);
  window.removeEventListener('pointermove', onPointerMove, PASSIVE);
  window.removeEventListener('pointerup', onPointerEnd, PASSIVE);
  window.removeEventListener('pointercancel', onPointerEnd, PASSIVE);
  window.removeEventListener('scroll', onScroll, PASSIVE);
  window.removeEventListener('contextmenu', onContextMenu, ACTIVE);
  window.removeEventListener('dragstart', onDragStart, ACTIVE);
  window.removeEventListener('click', onClick, ACTIVE);
}

/** The press has lasted, by our timer (`timed`) or by the browser's word: ask for the menu. */
function answer(timed: boolean): void {
  const p = press;
  if (!p || p.answered) {
    return;
  }
  p.cancelHold?.();
  p.cancelHold = null;
  // The panel rendered again under the finger: the row is gone, and with it
  // what the menu would have acted on.
  if (!p.el.isConnected) {
    end();
    return;
  }
  const opened = p.handler({ clientX: p.x, clientY: p.y, pointerType: p.kind, target: p.target });
  // The handler may have torn the element down, and this press with it.
  if (press !== p) {
    return;
  }
  if (opened === false) {
    end();
    return;
  }
  p.answered = true;
  // The browser times a press by the pointer itself; only we can have
  // answered one that was already over.
  if (timed && typeof opened === 'function') {
    p.answer = new HeldAnswer(p.origin, longPressMs(p.kind), opened);
  }
}

function onOtherPointerDown(e: PointerEvent): void {
  // A second finger makes it a pinch or a pan; any later press is a new
  // gesture, and the events this one was owed are not coming.
  if (press && e !== press.origin) {
    end();
  }
}

function onPointerMove(e: PointerEvent): void {
  const p = press;
  if (!p || e.pointerId !== p.pointerId) {
    return;
  }
  // Answered, it is over only if it was a drag before it could be a long press.
  if (exceedsTapSlop(e.clientX - p.x, e.clientY - p.y, p.kind) && (!p.answered || p.answer?.isRefutedBy(e))) {
    end();
  }
}

function onPointerEnd(e: PointerEvent): void {
  const p = press;
  if (!p || e.pointerId !== p.pointerId || p.lifted) {
    return;
  }
  if (!p.answered || p.answer?.isRefutedBy(e)) {
    // A tap, or a pan the browser took over: the element's own business.
    end();
    return;
  }
  p.lifted = true;
  p.clickOwed = true;
  p.clickTimer = setTimeout(() => {
    p.clickOwed = false;
  }, CLICK_GRACE_MS);
  p.endTimer = setTimeout(() => {
    if (press === p) {
      end();
    }
  }, NATIVE_MENU_GRACE_MS);
}

function onScroll(e: Event): void {
  const p = press;
  if (!p || p.answered) {
    return;
  }
  // Only what carries the element along: a list scrolling elsewhere (a log
  // filling up) is none of this press's business.
  const scrolled = e.target;
  if (scrolled === document || scrolled === window || (scrolled instanceof Node && scrolled.contains(p.el))) {
    end();
  }
}

function onContextMenu(e: Event): void {
  const p = press;
  if (!p) {
    return;
  }
  if (p.answered) {
    // The browser's answer to a press that already has its menu: it must
    // neither open a second one, nor reach the listeners that close an open
    // menu on a right click elsewhere, nor show the browser's own. And it
    // says the press was a long one.
    p.answer?.stand();
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  // The browser was first. Its event goes on to the element's own
  // `contextmenu` listener, which opens the menu; the timer stands down, and
  // the lift is spent as it would be after ours.
  p.cancelHold?.();
  p.cancelHold = null;
  p.answered = true;
}

function onDragStart(e: Event): void {
  const p = press;
  if (!p || !(e.target instanceof Node) || !p.el.contains(e.target)) {
    return;
  }
  if (!p.answered && Date.now() - p.downAt < longPressMs(p.kind) * DRAG_IS_LONG_PRESS) {
    // Too soon to be a long press: the pointer drags, as a mouse does.
    end();
    return;
  }
  // The browser's long press, answered with a drag. The menu has the press:
  // no drag starts, and the element's own `dragstart` listener hears nothing.
  e.preventDefault();
  e.stopImmediatePropagation();
  answer(false);
}

function onClick(e: Event): void {
  const p = press;
  if (!p || !p.clickOwed) {
    return;
  }
  // Chromium and Safari name the pointer a click comes from; another
  // pointer's click is not this press's.
  const pointerId = (e as PointerEvent).pointerId;
  if (typeof pointerId === 'number' && pointerId >= 0 && pointerId !== p.pointerId) {
    return;
  }
  // The lift of a press that opened a menu is not a click on the element —
  // nor on whatever closes an open menu at a click outside it.
  p.clickOwed = false;
  e.preventDefault();
  e.stopImmediatePropagation();
}
