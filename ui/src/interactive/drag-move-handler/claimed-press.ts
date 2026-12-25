// A press on the sketch canvas that one of the sketch drags has claimed: a
// piece of geometry, a dimension label, a handle of a reference picture or of
// an imported drawing.
//
// The four drags used to share a shape and its faults: each listened on the
// window for ANY pointer's moves and releases, so a second finger or the palm
// under a pen drove the drag and dropped it — into the source — when it
// lifted; none heard `pointercancel`; and each switched the camera off for
// the length of the press, which in camera-controls also takes the canvas's
// inline `touch-action` away.
//
// The claim is the part drag's (scene/assembly-controller.ts), made shared
// for the sketch:
// - the press is stopped on the canvas in the capture phase, so the camera
//   never learns the pointer is down and has nothing to move with — its
//   `enabled` flag is left alone;
// - a DragSession (input/drag-session.ts) owns the pointer from there: its
//   moves and its end only, the pointer captured, a drag once the press has
//   left the slop of its kind;
// - a lift is a release — a drop to commit, or a click when the press never
//   became a drag; anything else that ends it (the browser cancelling the
//   pointer, the capture going elsewhere, a second finger) takes the press
//   away, and what the drag moved goes back;
// - a second finger beside a dragging finger is a camera gesture: the drag is
//   put back and both fingers go to the camera.
//
// One claim per canvas, whichever drag holds it: the geometry drag and the
// label drag listen side by side, and a palm landing on a line while a pen
// drags a label must not start a second drag on the line.

import { DragSession, isReplayedPress, isSecondaryTouch, replayPress } from '../../input/drag-session';
import { exceedsTapSlop, pointerKindOf, type PointerKind } from '../../input/pointer-kind';

export interface ClaimedPressOptions {
  /**
   * How far the mouse's press travels before it is a drag, CSS px: the
   * owner's own figure, unchanged. A finger and a pen take their tap slop.
   */
  mouseDragPx: number;
  /**
   * The press has just become a drag; {@link ClaimedPressOptions.onMove}
   * follows with the same event. An owner with nothing to drag after all
   * calls {@link ClaimedPress.release} from here, and no move follows.
   */
  onDragStart?(e: PointerEvent): void;
  /** Every move of the pointer once the press is a drag. */
  onMove(e: PointerEvent): void;
  /**
   * The pointer lifted: a drop to commit when `dragged`, a click when not
   * (the click itself is for whoever reads the release to make: the sketch's
   * pick handler).
   */
  onRelease(e: PointerEvent, dragged: boolean): void;
  /**
   * The press was taken away with nothing dropped — the browser cancelled
   * the pointer (a palm it rejected, a system gesture), its capture went
   * elsewhere, a second finger made the gesture the camera's, or the same
   * pointer pressed again without ever having lifted. Whatever the drag
   * moved goes back where the press found it; nothing is written.
   */
  onTakenAway(): void;
}

/**
 * Whether a press that has travelled (`dx`, `dy`) CSS px is a drag.
 *
 * A mouse keeps the threshold its drag has always had (`mouseDragPx`,
 * reached, not exceeded): it holds still, and the press was aimed. A finger
 * and a pen get the whole tap slop, by the test every tap in the app is
 * judged by — neither holds still through a tap, and a tap that wobbles 5 px
 * must select the line, not move it and rewrite its coordinates.
 */
export function pressIsDrag(dx: number, dy: number, kind: PointerKind, mouseDragPx: number): boolean {
  return kind === 'mouse'
    ? dx * dx + dy * dy >= mouseDragPx * mouseDragPx
    : exceedsTapSlop(dx, dy, kind);
}

/** The press in hand on each canvas, whichever sketch drag claimed it. */
const held = new WeakMap<EventTarget, ClaimedPress>();

export class ClaimedPress {
  private readonly session: DragSession;
  /** Where the pointer was last heard from, client px. */
  private lastX: number;
  private lastY: number;

  /**
   * Whether `e`, a `pointerdown` on `canvas`, is NOT a press to grab with.
   * Every sketch drag asks this first, before it looks at what the press
   * landed on:
   * - a press sent again to hand a finger on to the camera is nobody's;
   * - a pointer pressing beside a press already in hand is settled here (see
   *   {@link meetSecondPointer}) and starts nothing;
   * - a finger landing while another is already down is the second finger of
   *   a pinch or a two-finger pan, whatever it lands on: the camera's.
   */
  static isSpokenFor(e: PointerEvent, canvas: HTMLElement): boolean {
    if (isReplayedPress(e)) {
      return true;
    }
    const holder = held.get(canvas);
    if (holder) {
      if (holder.session.pointerId !== e.pointerId) {
        holder.meetSecondPointer(e);
        return true;
      }
      // The same pointer pressing again: its release never arrived. The
      // stale press goes — nothing was dropped — and this one is judged
      // afresh.
      holder.takeAway();
    }
    return isSecondaryTouch(e);
  }

  /**
   * Claim `e`, the `pointerdown` an owner has just found something under.
   * The press stops here: the camera and every later listener on the canvas
   * never see it. `preventDefault` is the owner's to call or not — it also
   * cancels what a press does by default (taking the focus off a field that
   * is being typed in).
   */
  static claim(e: PointerEvent, canvas: HTMLElement, options: ClaimedPressOptions): ClaimedPress {
    return new ClaimedPress(e, canvas, options);
  }

  private constructor(
    e: PointerEvent,
    private readonly canvas: HTMLElement,
    private readonly options: ClaimedPressOptions,
  ) {
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.session = DragSession.begin(e, {
      element: canvas,
      // Heard on the window, as these drags always were: the release counts
      // wherever it happens, also where the capture could not be had.
      listenOn: canvas.ownerDocument.defaultView ?? canvas,
      // Captured at the press: the claim needs the release wherever it
      // happens, drag or click.
      capture: 'press',
      isDrag: (dx, dy, kind) => pressIsDrag(dx, dy, kind, options.mouseDragPx),
      onDragStart: (move) => options.onDragStart?.(move),
      onMove: (move) => {
        this.lastX = move.clientX;
        this.lastY = move.clientY;
        options.onMove(move);
      },
      onEnd: (end, last) => {
        this.close();
        if (end === 'up') {
          options.onRelease(last, this.session.dragged);
        } else {
          options.onTakenAway();
        }
      },
    });
    held.set(canvas, this);
    // The camera was switched off for the length of these presses, and the
    // wheel with it. It stays on now, so the wheel is kept from it here: a
    // zoom under a drag in flight is not something the mouse ever did.
    canvas.addEventListener('wheel', this.blockWheel, { capture: true, passive: false });
    e.stopImmediatePropagation();
  }

  /** The kind of pointer that pressed. */
  get kind(): PointerKind {
    return this.session.kind;
  }

  /** The press left its slop: a drag, not a click. Stays true past the end. */
  get dragged(): boolean {
    return this.session.dragged;
  }

  /** The pointer is still down and still this press's. */
  get isActive(): boolean {
    return this.session.isActive;
  }

  /**
   * Let the press go from the owner's side — Escape, a tool put away, a
   * render that replaced what was grabbed: the capture and the listeners go
   * and nothing is called back. What the drag moved is the owner's to deal
   * with.
   */
  release(): void {
    if (!this.session.isActive) {
      return;
    }
    this.session.release();
    this.close();
  }

  /**
   * Another pointer pressed the canvas while this press is in hand (still
   * pending, or a drag in flight).
   *
   * A second FINGER beside a finger is a camera gesture: two fingers pinch
   * and pan. The drag is put back and both fingers go to the camera — the
   * first by a replayed press, since the claim stopped the camera from ever
   * learning it was down, and the second by being let through. Sent from
   * here, the replay reaches the camera before the second press does, so it
   * counts the fingers in the order they landed.
   *
   * Any other pair keeps the press with its pointer and gives the newcomer
   * nothing: the palm under a pen that is dragging a point must neither take
   * the point nor turn the view under it.
   */
  private meetSecondPointer(e: PointerEvent): void {
    if (this.kind !== 'touch' || pointerKindOf(e) !== 'touch') {
      e.stopImmediatePropagation();
      return;
    }
    const first = {
      pointerId: this.session.pointerId,
      pointerType: 'touch',
      // Where the finger is now, not where it pressed: the camera measures
      // the pinch from here.
      clientX: this.lastX,
      clientY: this.lastY,
    };
    this.takeAway();
    replayPress(this.canvas, first);
  }

  private takeAway(): void {
    if (!this.session.isActive) {
      return;
    }
    this.release();
    this.options.onTakenAway();
  }

  private close(): void {
    if (held.get(this.canvas) === this) {
      held.delete(this.canvas);
    }
    this.canvas.removeEventListener('wheel', this.blockWheel, { capture: true });
  }

  private blockWheel = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
}
