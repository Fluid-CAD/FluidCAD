/**
 * One pointer, owned for the length of one drag.
 *
 * A drag that starts on something in the viewport — a part, a handle, a
 * sketch point — belongs to the pointer that pressed it and to no other. A
 * mouse never showed why that has to be said: it is the only pointer there
 * is. A second finger, or the palm of the hand holding a pen, is another
 * pointer on the same canvas, and a handler that takes every `pointermove`
 * for its drag follows whichever moved last and drops the drag when whichever
 * lifts first.
 *
 * The session is what the transform gizmo already did right, made shared:
 * - it remembers the `pointerId` of the press and takes that pointer's
 *   events only;
 * - a press becomes a drag once it has left the slop of its kind of pointer
 *   (a mouse, a finger, a pen), and not before;
 * - it captures the pointer, so the drag follows it off the element;
 * - it ends on `pointerup`, on `pointercancel` and on `lostpointercapture`,
 *   and says which: an owner commits on `up` and puts things back on the
 *   other two. A cancelled pointer is the browser taking the gesture away
 *   (a palm it rejected, a system swipe) — never a drop.
 *
 * Dependency-free apart from the pointer kinds: no scene, no camera, no DOM
 * beyond the events themselves.
 */

import { exceedsTapSlop, pointerKindOf, type PointerKind } from './pointer-kind';

// The slop of a grab is a tolerance like the others and lives with them; it
// is still found here, where the drags that use it look for it.
export { exceedsGrabSlop } from './pointer-kind';

/**
 * How the pointer left a drag session: it lifted (`up`), the browser took it
 * away (`cancel`), or its capture went to someone else mid-gesture
 * (`lostcapture`). Only `up` is a drop.
 */
export type DragEnd = 'up' | 'cancel' | 'lostcapture';

export interface DragSessionOptions {
  /**
   * The element that captures the pointer: the one the press landed on (the
   * canvas).
   */
  element: Element;
  /**
   * When the pointer is captured. `drag` (the default): once the press has
   * become a drag, so a press that stays a tap is an ordinary tap for
   * everyone else. `press`: at once, for an owner that has claimed the press
   * outright and needs its release wherever it happens.
   */
  capture?: 'drag' | 'press';
  /**
   * Whether a press that has travelled (`dx`, `dy`) CSS px is a drag. The
   * default is the tap slop of the pointer's kind, the rule every tap in the
   * app is judged by.
   */
  isDrag?: (dx: number, dy: number, kind: PointerKind) => boolean;
  /**
   * Where the session listens for its pointer, capture phase. The default is
   * `element`; a drag that must be heard past whatever stops events further
   * down passes the window.
   */
  listenOn?: EventTarget;
  /** The press has just become a drag. {@link DragSessionOptions.onMove} follows with the same event. */
  onDragStart?(e: PointerEvent): void;
  /** Every move of the pointer once the press is a drag, the one that made it one included. */
  onMove?(e: PointerEvent): void;
  /**
   * The pointer is gone and the session is over. `up` with
   * {@link DragSession.dragged} is a drop to commit; `up` without it was a
   * tap; `cancel` and `lostcapture` are for putting back whatever the drag
   * moved.
   */
  onEnd(end: DragEnd, e: PointerEvent): void;
}

const EVENTS = ['pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;

/** The sessions in flight, by the pointer each one owns. */
const live = new Map<number, DragSession>();

export class DragSession {
  /** The pointer that pressed — the only one the session hears. */
  readonly pointerId: number;
  readonly kind: PointerKind;
  /** Where the press landed, client px. */
  readonly downX: number;
  readonly downY: number;

  private phase: 'pending' | 'dragging' | 'ended' = 'pending';
  private becameDrag = false;
  private captured = false;
  private readonly listenOn: EventTarget;
  private afterEnd: (() => void)[] = [];

  /** Start a session from the `pointerdown` its owner has just claimed. */
  static begin(press: PointerEvent, options: DragSessionOptions): DragSession {
    return new DragSession(press, options);
  }

  /** The session that owns `pointerId` right now, if a drag has claimed that pointer's press. */
  static holding(pointerId: number): DragSession | null {
    return live.get(pointerId) ?? null;
  }

  private constructor(press: PointerEvent, private readonly options: DragSessionOptions) {
    this.pointerId = press.pointerId;
    this.kind = pointerKindOf(press);
    this.downX = press.clientX;
    this.downY = press.clientY;
    this.listenOn = options.listenOn ?? options.element;
    for (const type of EVENTS) {
      this.listenOn.addEventListener(type, this.handle, true);
    }
    live.set(this.pointerId, this);
    if (options.capture === 'press') {
      this.capturePointer();
    }
  }

  /**
   * The press left its slop: it is a drag, not a tap. Once true it stays
   * true, past the session's end — it is what `onEnd` reads to tell a drop
   * from a tap.
   */
  get dragged(): boolean {
    return this.becameDrag;
  }

  /** The pointer is still down and still the session's. */
  get isActive(): boolean {
    return this.phase !== 'ended';
  }

  /** Whether `e` is an event of the session's pointer, while it lasts. */
  owns(e: { pointerId: number }): boolean {
    return this.phase !== 'ended' && e.pointerId === this.pointerId;
  }

  /**
   * End the session from the owner's side — Escape, a second finger, a scene
   * that went away: the capture and the listeners go, and nothing is called
   * back. What the drag moved is the owner's to put back.
   */
  release(): void {
    if (this.phase === 'ended') {
      return;
    }
    this.close();
    this.runAfterEnd();
  }

  /**
   * Take the press away from its owner while the pointer is still down: the
   * session ends as it does when the browser cancels the pointer, and the
   * owner is told so (`cancel`), to put back whatever the drag moved. For
   * someone the press turned out to belong to after all — a press held
   * still long enough is a long press, and asks for the menu, not for a
   * drag. The rest of the pointer's gesture is then nobody's.
   */
  cancel(): void {
    if (this.phase === 'ended') {
      return;
    }
    const init = { bubbles: true, cancelable: true, pointerId: this.pointerId, pointerType: this.kind };
    this.finish('cancel', typeof PointerEvent === 'function'
      ? new PointerEvent('pointercancel', init)
      : new Event('pointercancel', init) as PointerEvent);
  }

  /**
   * Run `fn` once the session has ended and its owner has been told — from
   * inside the same event that ended it. For a reader of the release that
   * hears it before the session does (a listener further out), and has to
   * act on what the owner made of it.
   */
  whenEnded(fn: () => void): void {
    if (this.phase === 'ended') {
      fn();
      return;
    }
    this.afterEnd.push(fn);
  }

  private handle = (event: Event): void => {
    const e = event as PointerEvent;
    // Every other pointer on the same element — the second finger, the palm —
    // is somebody else's.
    if (!this.owns(e)) {
      return;
    }
    switch (e.type) {
      case 'pointermove':
        this.move(e);
        break;
      case 'pointerup':
        this.finish('up', e);
        break;
      case 'pointercancel':
        this.finish('cancel', e);
        break;
      case 'lostpointercapture':
        // Fired after every release as well, the session's own and the
        // browser's on up and cancel: by then the session has ended and the
        // test above turned it away. Reaching here, the capture was taken
        // mid-gesture. One that was never the session's is not its to lose.
        if (this.captured && e.target === this.options.element) {
          this.finish('lostcapture', e);
        }
        break;
    }
  };

  private move(e: PointerEvent): void {
    if (this.phase === 'pending') {
      const isDrag = this.options.isDrag ?? exceedsTapSlop;
      if (!isDrag(e.clientX - this.downX, e.clientY - this.downY, this.kind)) {
        return;
      }
      this.phase = 'dragging';
      this.becameDrag = true;
      if (this.options.capture !== 'press') {
        this.capturePointer();
      }
      this.options.onDragStart?.(e);
      // The owner may refuse the drag as it begins.
      if (this.phase !== 'dragging') {
        return;
      }
    }
    this.options.onMove?.(e);
  }

  private finish(end: DragEnd, e: PointerEvent): void {
    this.close();
    try {
      this.options.onEnd(end, e);
    } finally {
      this.runAfterEnd();
    }
  }

  private runAfterEnd(): void {
    for (const fn of this.afterEnd.splice(0)) {
      fn();
    }
  }

  private close(): void {
    this.phase = 'ended';
    if (live.get(this.pointerId) === this) {
      live.delete(this.pointerId);
    }
    for (const type of EVENTS) {
      this.listenOn.removeEventListener(type, this.handle, true);
    }
    if (this.captured) {
      this.captured = false;
      try {
        this.options.element.releasePointerCapture(this.pointerId);
      } catch {
        // The capture is already gone.
      }
    }
  }

  private capturePointer(): void {
    try {
      this.options.element.setPointerCapture(this.pointerId);
      this.captured = true;
    } catch {
      // A pointer that has already ended (or a synthetic one) cannot be
      // captured; the drag still works for as long as it stays over the
      // element.
    }
  }
}

// ---------------------------------------------------------------------------
// Whose press it is
// ---------------------------------------------------------------------------

/**
 * Whether `e` is a finger landing while another finger is already down
 * (`isPrimary` is true only for the first touch contact). Two fingers are a
 * camera gesture wherever they land, so a handler that grabs things on a
 * press lets this one pass. A mouse and a pen are always primary.
 */
export function isSecondaryTouch(e: { pointerType?: string; isPrimary?: boolean }): boolean {
  return e.pointerType === 'touch' && e.isPrimary === false;
}

/**
 * Run `fn` once the drag that holds `pointerId` has ended and its owner has
 * been told; at once when no drag holds it. What reads a pointer's release
 * from further out than the drag's own listener — the viewer's gestures —
 * uses this to come after the drag, as the compatibility `mouseup` it used
 * to read always did.
 */
export function afterDragOf(pointerId: number, fn: () => void): void {
  const session = DragSession.holding(pointerId);
  if (session) {
    session.whenEnded(fn);
  } else {
    fn();
  }
}

const spent = new Set<number>();

/**
 * Mark `pointerId` as used up for as long as it stays down: its press has
 * already been answered (a long press opened the menu), so what the pointer
 * does next is no drag and no turn of the view. Whoever spends it gives it
 * back, with the function returned, when the pointer lifts.
 */
export function spendPointer(pointerId: number): () => void {
  spent.add(pointerId);
  return () => {
    spent.delete(pointerId);
  };
}

/** Whether `pointerId` has been used up by {@link spendPointer} and not yet given back. */
export function isPointerSpent(pointerId: number): boolean {
  return spent.has(pointerId);
}

// ---------------------------------------------------------------------------
// Handing a pointer on
// ---------------------------------------------------------------------------

const replayed = new WeakSet<Event>();
const cameraOnly = new WeakSet<Event>();

/** The press of a pointer, as much of it as sending it again takes. */
export type PressLike = { pointerId: number; pointerType: string; clientX: number; clientY: number };

/**
 * Send a pointer's press again on `target`, for whoever is next in line.
 *
 * An owner that claims a press stops it there, so nothing after it ever
 * learns the pointer is down. When the owner then lets the pointer go while
 * it is still down — a second finger landed, and two fingers are the
 * camera's — the camera has to be told about the first finger or it sees a
 * one-finger gesture where there are two. Sent from the owner's handler of
 * the second press, the replay reaches the camera first, so it counts the
 * fingers in the order they landed.
 *
 * Every handler that claims presses must let a replayed one through
 * ({@link isReplayedPress}), the sender's own included.
 */
export function replayPress(target: EventTarget, press: PressLike): void {
  if (typeof PointerEvent !== 'function') {
    return;
  }
  const event = new PointerEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: press.pointerId,
    pointerType: press.pointerType,
    clientX: press.clientX,
    clientY: press.clientY,
    button: 0,
    buttons: 1,
    isPrimary: true,
  });
  replayed.add(event);
  target.dispatchEvent(event);
}

/**
 * Whether `e` is a press that is nobody's to claim: one sent again by
 * {@link replayPress}, or one kept for the camera from the start by
 * {@link reservePressForCamera}.
 */
export function isReplayedPress(e: Event): boolean {
  return replayed.has(e) || cameraOnly.has(e);
}

/** Whether `e` was sent by {@link replayPress}, and so is no new press of its pointer. */
export function isPressSentAgain(e: Event): boolean {
  return replayed.has(e);
}

/**
 * Keep `e`, a real press, for the camera: every handler that claims presses
 * lets it through as it lets a replayed one through, and it selects
 * nothing. For a finger while fingers only navigate (pen mode): marked
 * before anything on the way to the canvas has seen the press, it reaches
 * the camera — and whatever else listens for a press on the page — as the
 * event it is.
 */
export function reservePressForCamera(e: Event): void {
  cameraOnly.add(e);
}
