/**
 * The gate in front of the camera: which presses on the canvas the camera
 * library hears of, and when.
 *
 * The library (camera-controls) starts a drag the moment a pointer goes
 * down: it has no dead zone, so a tap that slid 6 px also turned the view;
 * and it knows two kinds of pointer, a finger and everything else, so it
 * cannot tell the hand that holds a pen from a finger that navigates.
 *
 * The gate stands where the library's own `pointerdown` listener stood, on
 * the canvas, in the bubble phase — after everyone who claims presses in the
 * capture phase (the part drag, the gizmo, the sketch drags) has had the
 * chance to: a press that arrives here is nobody's but the camera's. The
 * library's handler is no longer on the canvas at all; the gate calls it
 * (`toCamera`), with the press itself or with a copy of it made later. The
 * press is never stopped on its way: whatever else listens for a
 * `pointerdown` further up the page (the menus that close on one) hears
 * every press as before.
 *
 * The rules:
 * - a mouse goes straight through, as it always has. It has no dead zone
 *   today, and one would be felt at the start of every orbit;
 * - a finger and a pen are held back until they have left the tap slop of
 *   their kind. A tap never reaches the camera, so a tap never moves the
 *   view. The press is handed on FROM WHERE THE POINTER IS BY THEN, not from
 *   where it landed: the library measures a drag from its press, and the
 *   view would otherwise jump by the slop as the drag began;
 * - a second finger hands both over, the first before the second, as soon as
 *   the two can no longer be a tap of both (`pairMayBeTap`): at once where
 *   nobody listens for such a tap, else when either finger leaves its slop or
 *   the tap's time is up. A two-finger tap never moves the view; a pinch and
 *   a two-finger slide still have no dead zone, because the pair is handed on
 *   from where it was when the second finger landed, and the view catches up
 *   with the fingers;
 * - a press sent again by an owner that let its pointer go (`replayPress`)
 *   goes straight through: the owner has already decided it is the camera's.
 *   Only the pair that may be a tap is waited for here too;
 * - a pointer whose press was answered by a long press (`spendPointer`) is
 *   never handed on: holding still, then moving, turns nothing;
 * - a finger landing while a pen is in contact is the hand that holds the
 *   pen, and gets nothing. Nor does a pen landing while fingers turn the
 *   view: the library cannot mix the two;
 * - while fingers only navigate (pen mode), a finger's press on the canvas
 *   is kept for the camera before anything else sees it
 *   (`reservePressForCamera`): no drag claims it and it selects nothing.
 *
 * And, in pen mode only, the hand that holds the pen is kept from turning
 * the view (what a palm is, and where the pen is, input-mode.ts knows). A
 * touch taken for it is ignored until it lifts: never handed on, and not a
 * first finger for a second to join.
 * - a pen arriving — coming into range above the glass, or touching down —
 *   finds one finger alone on the canvas: that finger landed as the hand
 *   came down to write. If it already turns the view the turn ends there,
 *   where the view is (`endCameraDrag`), and the pen is free to act. Two
 *   fingers at work are a navigation someone meant, and go on;
 * - a finger landing alone just after a pen lifted or left range
 *   (`penJustLeft`) is the palm settling again as the pen comes away;
 * - a contact too wide for a fingertip (`looksLikePalm`), as it lands or as
 *   it spreads while it is still alone, is a palm whatever the pen does.
 *
 * No scene and no camera in here: events in, presses out.
 */

import { isPointerSpent, isPressSentAgain, reservePressForCamera } from './drag-session';
import { fingersOnlyNavigate, looksLikePalm, onPenArrive, penIsDown, penJustLeft } from './input-mode';
import { exceedsTapSlop, pointerKindOf, type PointerKind } from './pointer-kind';

/** What the camera library reads of a press. */
export type CameraPress = Pick<PointerEvent, 'pointerId' | 'pointerType' | 'clientX' | 'clientY' | 'button' | 'buttons'>;

export interface CameraGateOptions {
  /** The canvas the camera is driven from. */
  element: HTMLElement;
  /** The camera library's own handler of a press: called when, and only when, a press is the camera's. */
  toCamera(press: CameraPress): void;
  /**
   * End the drag the camera is in, leaving the view where it is: the one
   * finger that drives it turned out to be the palm of the writing hand.
   * Called only while exactly one pointer is with the camera.
   */
  endCameraDrag?(): void;
  /**
   * Whether the two fingers that have landed may still turn out to be a tap
   * of both, which is not the camera's (two-finger-tap.ts). While true they
   * are held back; asked again at every event of theirs.
   */
  pairMayBeTap?(): boolean;
}

/** A finger's or a pen's press that the camera has not been told of yet. */
interface Withheld {
  pointerId: number;
  kind: Exclude<PointerKind, 'mouse'>;
  downX: number;
  downY: number;
  /**
   * Where the camera is to take the pointer up from: where it is now, for one
   * that is alone; where it was when the pair formed, for one of two.
   */
  x: number;
  y: number;
  button: number;
  buttons: number;
}

const FOLLOWED = ['pointermove', 'pointerup', 'pointercancel'] as const;

export class CameraGate {
  private readonly element: HTMLElement;
  private readonly page: EventTarget;
  /** Held back, in the order they landed. */
  private readonly withheld = new Map<number, Withheld>();
  /** Fingers and pens the camera has been told of and that are still down. */
  private readonly withCamera = new Map<number, PointerKind>();
  /** Touches taken for the palm of the writing hand: nothing of theirs counts until they lift. */
  private readonly ignored = new Set<number>();
  private following = false;
  private readonly stopHearingPen: () => void;

  constructor(private readonly options: CameraGateOptions) {
    this.element = options.element;
    this.page = this.element.ownerDocument.defaultView ?? this.element;
    // On the window, capture phase: ahead of everything on the way to the
    // canvas, the gizmo's listener on the canvas's container included.
    this.page.addEventListener('pointerdown', this.reserve, true);
    this.element.addEventListener('pointerdown', this.onPress);
    this.stopHearingPen = onPenArrive(this.onPenArrive);
  }

  dispose(): void {
    this.page.removeEventListener('pointerdown', this.reserve, true);
    this.element.removeEventListener('pointerdown', this.onPress);
    this.stopHearingPen();
    this.withheld.clear();
    this.withCamera.clear();
    this.ignored.clear();
    this.follow();
  }

  /** While fingers only navigate, a finger's press on the canvas is the camera's from the start. */
  private reserve = (event: Event): void => {
    const e = event as PointerEvent;
    if (e.target === this.element && e.pointerType === 'touch' && fingersOnlyNavigate()) {
      reservePressForCamera(e);
    }
  };

  private onPress = (event: Event): void => {
    const e = event as PointerEvent;
    if (isPressSentAgain(e)) {
      // Its owner let the pointer go to the camera, for a second finger that
      // has landed: nothing left to wait for, unless the two may be a tap.
      this.withheld.delete(e.pointerId);
      if (e.pointerType === 'touch' && this.pairMayBeTap()) {
        this.withhold(e, 'touch');
      } else {
        this.handOn(e, pointerKindOf(e));
      }
      return;
    }
    const kind = pointerKindOf(e);
    if (kind === 'mouse') {
      this.options.toCamera(e);
      return;
    }
    this.forgetStale(e, kind);
    // Before the newcomer is looked at: a third finger, or a pen, may be what
    // makes a pair still waiting the camera's.
    this.settlePair();
    if (kind === 'touch') {
      if (penIsDown()) {
        return;
      }
      if (fingersOnlyNavigate() && (looksLikePalm(e) || (this.touches() === 0 && penJustLeft()))) {
        this.ignore(e.pointerId);
        return;
      }
      if (this.touches() > 0 && !this.pairMayBeTap()) {
        // The second finger: the gesture is the camera's now, all of it.
        this.releaseTouches();
        this.handOn(e, kind);
        return;
      }
    }
    this.withhold(e, kind);
  };

  /** Hold a press back until it is known whose it is. */
  private withhold(e: PointerEvent, kind: Withheld['kind']): void {
    this.withheld.set(e.pointerId, {
      pointerId: e.pointerId,
      kind,
      downX: e.clientX,
      downY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      buttons: e.buttons,
    });
    this.follow();
  }

  private pairMayBeTap(): boolean {
    return this.options.pairMayBeTap?.() ?? false;
  }

  /** Two fingers held back together: a pair that may be, or may have been, a tap of both. */
  private pairIsWithheld(): boolean {
    return this.count(this.withheld, 'touch') > 1;
  }

  /** Hand a pair that was waiting to the camera, once it can no longer be a tap. */
  private settlePair(): void {
    if (this.pairIsWithheld() && !this.pairMayBeTap()) {
      this.releaseTouches();
    }
  }

  /**
   * A pen has come into range or touched down. One finger alone on the
   * canvas, waiting or already turning the view, is the hand that brought
   * it; two are a navigation in progress, and stay.
   */
  private onPenArrive = (): void => {
    if (fingersOnlyNavigate()) {
      this.dropLoneTouch();
    }
  };

  /**
   * Take the one finger on the books, if it is the only one, for a palm:
   * end what it does to the view and ignore it until it lifts.
   */
  private dropLoneTouch(): void {
    if (this.touches() !== 1) {
      return;
    }
    for (const [pointerId, kind] of this.withCamera) {
      if (kind === 'touch') {
        // The only finger with the camera — and the only pointer: a pen
        // beside a finger is never handed on.
        this.withCamera.delete(pointerId);
        this.options.endCameraDrag?.();
        this.ignore(pointerId);
        return;
      }
    }
    for (const held of this.withheld.values()) {
      if (held.kind === 'touch') {
        this.withheld.delete(held.pointerId);
        this.ignore(held.pointerId);
        return;
      }
    }
  }

  /** Nothing more of this touch counts, until its release has been heard. */
  private ignore(pointerId: number): void {
    this.ignored.add(pointerId);
    this.follow();
  }

  /** The fingers on the books: waiting for their slop, or with the camera. */
  private touches(): number {
    return this.count(this.withCamera, 'touch') + this.count(this.withheld, 'touch');
  }

  private onFollowed = (event: Event): void => {
    const e = event as PointerEvent;
    if (e.type !== 'pointermove') {
      this.withheld.delete(e.pointerId);
      this.withCamera.delete(e.pointerId);
      this.ignored.delete(e.pointerId);
      this.follow();
      return;
    }
    if (this.ignored.has(e.pointerId)) {
      return;
    }
    if (looksLikePalm(e) && fingersOnlyNavigate() && (this.withheld.has(e.pointerId) || this.withCamera.has(e.pointerId))) {
      // A hand settles: the contact that landed as a fingertip has spread.
      // While it is alone it is dropped; beside another finger it stays in
      // the gesture it is part of.
      this.dropLoneTouch();
      if (this.ignored.has(e.pointerId)) {
        return;
      }
    }
    const held = this.withheld.get(e.pointerId);
    if (!held) {
      return;
    }
    held.buttons = e.buttons;
    if (held.kind === 'touch' && this.pairIsWithheld()) {
      // Not from where the fingers are by now: what they have travelled is
      // part of the pinch or the slide, and this very move brings it to the
      // library.
      this.settlePair();
      return;
    }
    held.x = e.clientX;
    held.y = e.clientY;
    if (!exceedsTapSlop(held.x - held.downX, held.y - held.downY, held.kind)) {
      return;
    }
    // The press has become a drag. Handed on from where the pointer is now,
    // this very move then reaches the library with nothing to add to it.
    this.withheld.delete(held.pointerId);
    this.handOn(this.pressOf(held), held.kind);
  };

  /** Hand every finger still held back to the camera, in the order they landed. */
  private releaseTouches(): void {
    for (const held of [...this.withheld.values()]) {
      if (held.kind !== 'touch') {
        continue;
      }
      this.withheld.delete(held.pointerId);
      this.handOn(this.pressOf(held), held.kind);
    }
  }

  /** Tell the camera of a press, unless the pointer is spent or the camera is busy with the other kind. */
  private handOn(press: CameraPress, kind: PointerKind): void {
    if (kind !== 'mouse') {
      if (isPointerSpent(press.pointerId)) {
        return;
      }
      for (const [pointerId, other] of this.withCamera) {
        // Two fingers are a gesture; a pen beside fingers, or beside another
        // pen, is not one the library knows.
        if (pointerId !== press.pointerId && (other !== 'touch' || kind !== 'touch')) {
          return;
        }
      }
      this.withCamera.set(press.pointerId, kind);
      this.follow();
    }
    this.options.toCamera(press);
  }

  /** The press of a held-back pointer as the camera is to see it: where the camera takes the pointer up from. */
  private pressOf(held: Withheld): CameraPress {
    const init = {
      bubbles: true,
      cancelable: true,
      pointerId: held.pointerId,
      pointerType: held.kind,
      clientX: held.x,
      clientY: held.y,
      button: held.button,
      // A finger, and a pen's tip, press the first button; a pen's barrel
      // button reports itself and slides the view as a mouse's right one.
      buttons: held.buttons || 1,
      isPrimary: true,
    };
    return typeof PointerEvent === 'function' ? new PointerEvent('pointerdown', init) : init;
  }

  /**
   * A release the gate never heard leaves its pointer on the books. The
   * browser says when that has happened: the first finger to land is the
   * primary one, so no other finger can still be down; and a pen's id
   * pressing again cannot have stayed down.
   */
  private forgetStale(e: PointerEvent, kind: PointerKind): void {
    if (kind === 'touch' && e.isPrimary) {
      for (const book of [this.withheld, this.withCamera]) {
        for (const [pointerId, held] of book) {
          if ((typeof held === 'string' ? held : held.kind) === 'touch') {
            book.delete(pointerId);
          }
        }
      }
      // Only touches are ever ignored.
      this.ignored.clear();
    }
    this.withheld.delete(e.pointerId);
    this.withCamera.delete(e.pointerId);
    this.ignored.delete(e.pointerId);
  }

  private count(book: Map<number, Withheld | PointerKind>, kind: PointerKind): number {
    let n = 0;
    for (const held of book.values()) {
      if ((typeof held === 'string' ? held : held.kind) === kind) {
        n += 1;
      }
    }
    return n;
  }

  /** Listen for the moves and releases of the pointers on the books, and only while there are any. */
  private follow(): void {
    const needed = this.withheld.size > 0 || this.withCamera.size > 0 || this.ignored.size > 0;
    if (needed === this.following) {
      return;
    }
    this.following = needed;
    for (const type of FOLLOWED) {
      if (needed) {
        this.page.addEventListener(type, this.onFollowed, true);
      } else {
        this.page.removeEventListener(type, this.onFollowed, true);
      }
    }
  }
}
