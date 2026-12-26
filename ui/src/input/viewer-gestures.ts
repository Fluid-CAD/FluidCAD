/**
 * What a pointer on the 3D canvas means: a tap, a double tap, a long press,
 * a hover — read from pointer events, for a mouse, a finger and a pen alike.
 *
 * The viewer used to read these from the mouse events a browser derives
 * from pointers (`mousedown`, `mouseup`, `mousemove`, `dblclick`). A finger
 * gets those only as one burst after a tap the browser itself judged clean,
 * none while it is down, and on an iPad no `contextmenu` for holding still
 * and not always a `dblclick` for a pen. So a press could not be shown
 * before it was lifted, a slow or sliding tap selected nothing, and the menu
 * behind a right click could not be reached at all.
 *
 * One recogniser turns the pointer stream into the calls the viewer already
 * made ({@link ViewerGestureSink}):
 * - a press and a release within the tap slop of the pointer's kind is a
 *   tap. Every release of the first button is reported, tap or not: the
 *   viewer settles a drag's leftovers on it, as it did on `mouseup`;
 * - a second tap soon enough and near enough after the first is a double
 *   tap. A mouse's is the browser's `dblclick`, and only a mouse's: that one
 *   follows the double-click time the user set in their system, and no
 *   pointer event carries a click count to rebuild it from;
 * - a finger or a pen held still asks for the context menu, with no
 *   `contextmenu` event needed. Where the browser sends one as well (Android
 *   and Windows for a long press, a right click, a pen's barrel button), the
 *   menu opens once, whichever comes first. A page that froze meanwhile hears
 *   a waiting lift first ({@link startHold}), and a lift that is heard after
 *   the menu opened but happened before the time was up takes the menu back
 *   ({@link HeldAnswer}): a short tap stays a tap;
 * - a pointer that moves with nothing pressed — a mouse, a pen above the
 *   glass — hovers;
 * - a finger, and a pen that has not been seen to hover, light up what they
 *   press, so the target shows before the lift commits to it.
 *
 * The mouse events are not listened to any more, here or in the viewer:
 * both together would answer every tap twice.
 *
 * Whose press it is: the recogniser is the first listener on the canvas, so
 * it hears a press before a drag claims it (the part drag, the Move tool)
 * and goes on to hear its release, which it reports after the drag has
 * settled ({@link afterDragOf}). It leaves alone a press sent again to hand
 * a finger to the camera, a finger's press while fingers only navigate, and
 * a second finger. A press claimed further out than the canvas (the gizmo,
 * on the canvas's container) never reaches it. No scene and no picking in
 * here.
 */

import { afterDragOf, DragSession, isReplayedPress, isSecondaryTouch, spendPointer } from './drag-session';
import { fingersOnlyNavigate, penIsDown } from './input-mode';
import { kindLandsBlind } from './blind-pointer';
import { HeldAnswer, startHold } from './hold-timer';
import {
  buttonBit, doubleTapMs, doubleTapSlopPx, exceedsTapSlop, longPressMs, NATIVE_MENU_GRACE_MS, notePointerKindInUse,
  pointerKindOf, type PointerKind,
} from './pointer-kind';

/** A place on the canvas a pointer of `kind` is at, client px. */
export interface GesturePoint {
  clientX: number;
  clientY: number;
  kind: PointerKind;
}

/** The first button of a pointer coming up. */
export interface GestureRelease extends GesturePoint {
  /** The press and the release were one tap: within the slop, and no long press. */
  tap: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface ViewerGestureSink {
  /** A press landed on the canvas, any button: whatever the pointer was hovering over is behind it. */
  press(): void;
  /** The first button came up over the canvas. */
  release(release: GestureRelease): void;
  /** The second tap of a double tap, after both taps were reported as releases. */
  doubleTap(at: GesturePoint): void;
  /** Whether a context menu can be asked for at all right now. */
  contextMenuArmed(): boolean;
  /**
   * The context menu is asked for at a point. Returns whether there was
   * anything there to ask it for: a long press on nothing stays a press.
   * A function in place of `true` closes the menu again, for a press that
   * turns out to have been a tap; without one the menu stays.
   */
  contextMenu(at: GesturePoint): boolean | (() => void);
  /** A pointer moved over the canvas with nothing pressed. */
  hover(at: GesturePoint): void;
  /** The pointer left the canvas. */
  hoverEnd(): void;
  /** Show what a lift at `at` would pick, for a pointer that cannot hover; `null` takes it off again. */
  pressHighlight(at: GesturePoint | null): void;
}

/**
 * How long a finger rests before what it presses lights up, ms. A drag
 * leaves its slop sooner than this, so turning the view does not flash a
 * highlight at every start. Android waits the same 100 ms before it shows a
 * press (ViewConfiguration's tap timeout).
 */
export const PRESS_HIGHLIGHT_MS = 100;

/** One press of the first button, from landing to lift. */
interface Gesture {
  /** The event it began with. */
  down: PointerEvent;
  pointerId: number;
  kind: PointerKind;
  downX: number;
  downY: number;
  downAt: number;
  /** The pointer left its tap slop at some point. */
  moved: boolean;
  /** The press was answered with the context menu: its lift is no tap. */
  menuOpened: boolean;
  /** The menu our timer opened, while a late lift can still take it back. */
  answer: HeldAnswer | null;
  /** Stop the timing of the highlight and of the long press; null while not timed. */
  cancelHighlightHold: (() => void) | null;
  cancelLongPressHold: (() => void) | null;
  highlighted: boolean;
  /** Gives the pointer back once it was spent on a long press. */
  unspend: (() => void) | null;
}

const FOLLOWED = ['pointermove', 'pointerup', 'pointercancel'] as const;

export class ViewerGestures {
  private readonly page: EventTarget;
  private gesture: Gesture | null = null;
  /** Where the last press of any button landed: what a `contextmenu` and a mouse's click are measured from. */
  private pressX = 0;
  private pressY = 0;
  private lastTap: { x: number; y: number; at: number; kind: PointerKind } | null = null;
  /** The long press last answered with a menu, for the `contextmenu` the browser may still send for it. */
  private menuFrom: { x: number; y: number; liftedAt: number | null } | null = null;
  private swallowClick: (() => void) | null = null;
  /** A second finger has landed since the last press of the viewer's own. */
  private severalFingers = false;
  /** The buttons the pointer last reported with one down, to tell a button going down from one staying down. */
  private buttonsDown = 0;

  /**
   * @param now The clock taps and presses are timed by, ms. Its own, not the
   *   events' `timeStamp`: the timers below run on the same one. How long a
   *   press lasted is read from the events, once its lift is heard: under load
   *   a lift can be heard long after it happened.
   */
  constructor(
    private readonly canvas: HTMLElement,
    private readonly sink: ViewerGestureSink,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.page = canvas.ownerDocument.defaultView ?? canvas;
    // Capture phase, and added before anything that claims presses on this
    // canvas exists: those stop a press where they stand.
    canvas.addEventListener('pointerdown', this.onPointerDown, true);
    canvas.addEventListener('pointermove', this.onCanvasMove, true);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('dblclick', this.onNativeDoubleClick);
    canvas.addEventListener('contextmenu', this.onNativeContextMenu);
  }

  dispose(): void {
    this.endGesture();
    this.swallowClick?.();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown, true);
    this.canvas.removeEventListener('pointermove', this.onCanvasMove, true);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('dblclick', this.onNativeDoubleClick);
    this.canvas.removeEventListener('contextmenu', this.onNativeContextMenu);
  }

  // -------------------------------------------------------------------------
  // Press
  // -------------------------------------------------------------------------

  private onPointerDown = (event: Event): void => {
    const e = event as PointerEvent;
    // Sent again for the camera, or a finger's while fingers only navigate:
    // no press of the viewer's.
    if (isReplayedPress(e)) {
      return;
    }
    this.buttonsDown = e.buttons;
    this.pressed(e, e.button);
  };

  /** Button `button` of `e`'s pointer went down on the canvas. */
  private pressed(e: PointerEvent, button: number): void {
    const kind = pointerKindOf(e);
    if (kind === 'touch') {
      const held = this.gesture;
      if (held && held.pointerId !== e.pointerId && held.kind === 'touch') {
        // A second finger: the two are the camera's, and the first is no tap.
        this.severalFingers = true;
        this.endGesture();
        return;
      }
      // A finger landing beside one that is down elsewhere, or under a pen
      // in contact: the camera's, or the hand that holds the pen.
      if (isSecondaryTouch(e)) {
        this.severalFingers = true;
        return;
      }
      if (penIsDown()) {
        return;
      }
    }
    this.severalFingers = false;
    this.swallowClick?.();
    this.pressX = e.clientX;
    this.pressY = e.clientY;
    this.sink.press();
    if (button !== 0) {
      return;
    }
    this.endGesture();
    const gesture: Gesture = {
      down: e,
      pointerId: e.pointerId,
      kind,
      downX: e.clientX,
      downY: e.clientY,
      downAt: this.now(),
      moved: false,
      menuOpened: false,
      answer: null,
      cancelHighlightHold: null,
      cancelLongPressHold: null,
      highlighted: false,
      unspend: null,
    };
    this.gesture = gesture;
    for (const type of FOLLOWED) {
      this.page.addEventListener(type, this.onFollowed, true);
    }
    if (kind === 'mouse') {
      return;
    }
    // A pen that hovers has shown its target on the way down.
    if (kindLandsBlind(kind)) {
      // Held like the long press: right after a freeze the lift may be waiting,
      // and lighting up costs a pick and a frame, spent before it is heard.
      gesture.cancelHighlightHold = startHold(PRESS_HIGHLIGHT_MS, () => {
        gesture.cancelHighlightHold = null;
        if (this.gesture === gesture && !gesture.moved && !gesture.menuOpened) {
          gesture.highlighted = true;
          // The pick is this finger's, whatever else has moved since it landed.
          notePointerKindInUse(kind);
          this.sink.pressHighlight({ clientX: gesture.downX, clientY: gesture.downY, kind });
        }
      }, this.now);
    }
    gesture.cancelLongPressHold = startHold(longPressMs(kind), () => {
      gesture.cancelLongPressHold = null;
      if (this.gesture === gesture && !gesture.moved && !gesture.menuOpened) {
        this.longPress(gesture);
      }
    }, this.now);
  }

  // -------------------------------------------------------------------------
  // The pointer while it is down
  // -------------------------------------------------------------------------

  private onFollowed = (event: Event): void => {
    const e = event as PointerEvent;
    const gesture = this.gesture;
    if (!gesture || e.pointerId !== gesture.pointerId) {
      return;
    }
    if (e.type === 'pointercancel') {
      // The browser took the pointer away: nothing was tapped.
      this.takeBackMenu(gesture, e);
      this.endGesture();
      return;
    }
    if (e.type === 'pointerup') {
      if (e.button === 0) {
        this.lifted(gesture, e);
      } else {
        // The last button up was another one; the first went up before it
        // (see below) or the press was never a first-button press of ours.
        this.endGesture();
      }
      return;
    }
    if (!gesture.moved && exceedsTapSlop(e.clientX - gesture.downX, e.clientY - gesture.downY, gesture.kind)) {
      gesture.moved = true;
      this.takeBackMenu(gesture, e);
      this.clearTimers(gesture);
      this.clearHighlight(gesture);
    }
    // With another button still held, the first one coming up is a move
    // that names it — the release a `mouseup` used to report.
    if (e.button === 0 && (e.buttons & 1) === 0) {
      this.lifted(gesture, e);
    }
  };

  private onCanvasMove = (event: Event): void => {
    const e = event as PointerEvent;
    // A button going down while another is held is a move that names it —
    // the press a `mousedown` used to report. (The first press of a pointer
    // is a `pointerdown`, handled above.) Told from a button that merely
    // stays down by what the pointer reported before.
    const before = this.buttonsDown;
    this.buttonsDown = e.buttons;
    if (e.button >= 0 && before !== 0 && (e.buttons & buttonBit(e.button)) !== 0 && (before & buttonBit(e.button)) === 0) {
      this.pressed(e, e.button);
      return;
    }
    if (e.buttons !== 0 || e.pointerType === 'touch') {
      return;
    }
    this.sink.hover({ clientX: e.clientX, clientY: e.clientY, kind: pointerKindOf(e) });
  };

  private onPointerLeave = (): void => {
    this.sink.hoverEnd();
  };

  // -------------------------------------------------------------------------
  // Lift
  // -------------------------------------------------------------------------

  private lifted(gesture: Gesture, e: PointerEvent): void {
    this.takeBackMenu(gesture, e);
    const overCanvas = e.target === this.canvas;
    const tap = !gesture.menuOpened && (gesture.kind === 'mouse'
      // A mouse's click is judged where it lifts, against its last press of
      // any button: what the `mouseup` test did.
      ? !exceedsTapSlop(e.clientX - this.pressX, e.clientY - this.pressY, gesture.kind)
      : !gesture.moved);
    const menuOpened = gesture.menuOpened;
    this.endGesture();
    if (menuOpened) {
      this.swallowNextClick();
    }
    if (!overCanvas) {
      return;
    }
    const release: GestureRelease = {
      clientX: e.clientX,
      clientY: e.clientY,
      kind: gesture.kind,
      tap,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
      shiftKey: e.shiftKey,
    };
    // A drag that holds this pointer hears the release after this listener
    // does, and decides there what the press was (a drop, a click on a
    // part). The viewer reads its answer, so it comes after.
    afterDragOf(gesture.pointerId, () => this.report(gesture, release));
  }

  private report(gesture: Gesture, release: GestureRelease): void {
    const at = this.now();
    this.sink.release(release);
    if (!release.tap || release.kind === 'mouse') {
      return;
    }
    const first = this.lastTap;
    const slop = doubleTapSlopPx(release.kind);
    if (
      first
      && first.kind === release.kind
      && gesture.downAt - first.at <= doubleTapMs(release.kind)
      && Math.hypot(gesture.downX - first.x, gesture.downY - first.y) <= slop
    ) {
      // A third tap starts over.
      this.lastTap = null;
      this.sink.doubleTap(release);
      return;
    }
    this.lastTap = { x: gesture.downX, y: gesture.downY, at, kind: release.kind };
  }

  /**
   * The browser's double click, for a mouse. A finger's and a pen's double
   * tap is recognised above and must not be answered twice where the
   * browser reports it as well.
   */
  private onNativeDoubleClick = (event: Event): void => {
    const e = event as MouseEvent;
    const kind = pointerKindOf(e);
    if (kind !== 'mouse') {
      return;
    }
    if (exceedsTapSlop(e.clientX - this.pressX, e.clientY - this.pressY, kind)) {
      return; // was a drag
    }
    this.sink.doubleTap({ clientX: e.clientX, clientY: e.clientY, kind });
  };

  // -------------------------------------------------------------------------
  // The context menu
  // -------------------------------------------------------------------------

  private longPress(gesture: Gesture): void {
    if (!this.sink.contextMenuArmed()) {
      return;
    }
    const at: GesturePoint = { clientX: gesture.downX, clientY: gesture.downY, kind: gesture.kind };
    // The press is at least 400 ms old by now. The pick, and a menu that places
    // itself by the pointer in use, are to find the pressing finger in use.
    notePointerKindInUse(gesture.kind);
    const opened = this.sink.contextMenu(at);
    if (!opened) {
      return; // nothing there: the press stays a press
    }
    this.menuTaken(gesture, at.clientX, at.clientY);
    if (typeof opened === 'function') {
      gesture.answer = new HeldAnswer(gesture.down, longPressMs(gesture.kind), opened);
    }
  }

  /**
   * `e` is heard of the gesture's pointer. Where it happened before the press
   * could be a long one, the menu our timer opened was never asked for: it
   * goes, and the pointer is what it was, free to tap or to turn the view. (A
   * drag that had claimed the press stays cancelled.)
   */
  private takeBackMenu(gesture: Gesture, e: PointerEvent): void {
    if (!gesture.answer?.isRefutedBy(e)) {
      return;
    }
    gesture.answer = null;
    gesture.menuOpened = false;
    // No menu was served: a `contextmenu` still to come is judged by itself.
    this.menuFrom = null;
    gesture.unspend?.();
    gesture.unspend = null;
  }

  /** The press of `gesture` has been answered with the menu: nothing else comes of it. */
  private menuTaken(gesture: Gesture, x: number, y: number): void {
    gesture.menuOpened = true;
    this.clearTimers(gesture);
    this.clearHighlight(gesture);
    this.menuFrom = { x, y, liftedAt: null };
    // No turn of the view if the pointer moves on from here…
    gesture.unspend ??= spendPointer(gesture.pointerId);
    // …and no drag: a part the press had claimed is let go where it stands.
    DragSession.holding(gesture.pointerId)?.cancel();
  }

  /**
   * The browser's own request for a context menu: a right click, a pen's
   * barrel button, and on Android and Windows a long press.
   */
  private onNativeContextMenu = (event: Event): void => {
    const e = event as MouseEvent;
    if (!this.sink.contextMenuArmed()) {
      return;
    }
    const kind = pointerKindOf(e);
    // Chromium asks for the menu after a tap with two fingers as well, at the
    // place of the first.
    if (kind === 'touch' && (fingersOnlyNavigate() || this.severalFingers)) {
      e.preventDefault();
      return;
    }
    const served = this.menuFrom;
    if (
      served
      && (served.liftedAt === null || this.now() - served.liftedAt <= NATIVE_MENU_GRACE_MS)
      && !exceedsTapSlop(e.clientX - served.x, e.clientY - served.y, kind)
    ) {
      // The long press this belongs to has its menu already, and was one by
      // the browser's word too.
      this.gesture?.answer?.stand();
      e.preventDefault();
      return;
    }
    // A right-button (or barrel-button) drag slides the view and must not
    // end in a menu. A long press has not moved from its press.
    if (exceedsTapSlop(e.clientX - this.pressX, e.clientY - this.pressY, kind)) {
      return;
    }
    e.preventDefault();
    const taken = this.sink.contextMenu({ clientX: e.clientX, clientY: e.clientY, kind });
    const gesture = this.gesture;
    if (taken && gesture && gesture.kind !== 'mouse' && !gesture.moved) {
      // The browser was first to call the press held down a long press.
      this.menuTaken(gesture, e.clientX, e.clientY);
    }
  };

  /**
   * A pen that lifts after its long press is, to the browser, a click: it
   * would close the menu the press has just opened. The one click that
   * follows the lift goes nowhere.
   */
  private swallowNextClick(): void {
    this.swallowClick?.();
    const swallow = (click: Event): void => {
      click.stopImmediatePropagation();
      click.preventDefault();
      stop();
    };
    // A click comes in the same turn as its lift or not at all.
    const timer = setTimeout(() => stop(), 0);
    const stop = (): void => {
      clearTimeout(timer);
      this.page.removeEventListener('click', swallow, true);
      if (this.swallowClick === stop) {
        this.swallowClick = null;
      }
    };
    this.page.addEventListener('click', swallow, true);
    this.swallowClick = stop;
  }

  // -------------------------------------------------------------------------
  // Housekeeping
  // -------------------------------------------------------------------------

  private clearTimers(gesture: Gesture): void {
    gesture.cancelHighlightHold?.();
    gesture.cancelHighlightHold = null;
    gesture.cancelLongPressHold?.();
    gesture.cancelLongPressHold = null;
  }

  private clearHighlight(gesture: Gesture): void {
    if (gesture.highlighted) {
      gesture.highlighted = false;
      this.sink.pressHighlight(null);
    }
  }

  private endGesture(): void {
    const gesture = this.gesture;
    if (!gesture) {
      return;
    }
    this.gesture = null;
    gesture.answer?.stand();
    this.clearTimers(gesture);
    this.clearHighlight(gesture);
    if (gesture.menuOpened && this.menuFrom && this.menuFrom.liftedAt === null) {
      this.menuFrom.liftedAt = this.now();
    }
    gesture.unspend?.();
    gesture.unspend = null;
    for (const type of FOLLOWED) {
      this.page.removeEventListener(type, this.onFollowed, true);
    }
  }
}
