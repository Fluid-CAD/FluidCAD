/**
 * A quick tap with two fingers on the canvas: two touches that land together,
 * stay where they landed and lift again at once. What it is for is its
 * owner's to say ({@link TwoFingerTap.onTap}).
 *
 * Two fingers are otherwise the camera's: a pinch, a slide. So a pair is a
 * tap only where nothing else could have been meant by it:
 * - the second finger lands within {@link SECOND_FINGER_MS} of the first,
 *   and both have lifted within {@link TWO_FINGER_TAP_MS} of the first
 *   landing. A pair that rests, or lifts late, is no tap;
 * - neither leaves the tap slop, the one every tap in the app is judged by;
 * - both land on the canvas, and no other finger is on the glass at any
 *   moment, wherever on the page it is;
 * - no pen is in contact and none lands, and neither finger is taken for the
 *   hand that holds one: the camera gate's rules (camera-gate.ts), so that a
 *   touch it ignores is not a finger here either.
 *
 * The times are the events' own (`timeStamp`), not those at which the page
 * hears of them. A page that is busy hears a tap late, all of it at once or
 * one part long after the other, and it is still the tap the hand made. So
 * nothing is timed here: what a pair is gets decided by its next event.
 *
 * Listens on the window in the capture phase and stops nothing. Whoever else
 * reads the same events finds {@link TwoFingerTap.pending} up to date: the
 * camera gate holds both fingers back while it is true, which is what keeps
 * the view still under a tap.
 */

import { isPressSentAgain } from './drag-session';
import { happenedWithin } from './hold-timer';
import { fingersOnlyNavigate, looksLikePalm, penIsDown, penJustLeft } from './input-mode';
import { exceedsTapSlop } from './pointer-kind';

/**
 * How long after the first finger the second may land, ms. Android gives the
 * fingers of its own multi-finger taps 100 ms each (the tap timeout, in the
 * accessibility gestures' matcher); half as much again, for a hand that
 * lands loosely.
 */
export const SECOND_FINGER_MS = 150;

/**
 * How long the whole tap may take, from the first landing to the last lift,
 * ms: what Android and `doubleTapMs` give a double tap, and well short of the
 * 400 ms at which a press that is held counts as a long one.
 */
export const TWO_FINGER_TAP_MS = 300;

const FOLLOWED = ['pointermove', 'pointerup', 'pointercancel'] as const;
const LISTENING = { capture: true, passive: true } as const;

export class TwoFingerTap {
  /** Called at the lift of the second finger. While there is nobody to call, no pair is ever {@link pending}. */
  onTap: (() => void) | null = null;

  private readonly page: EventTarget;
  /** Every finger on the glass, wherever on the page, and where it landed. */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  /** The landing the pair is timed from; null between gestures. */
  private first: PointerEvent | null = null;
  /** How many fingers have landed since then, the first included. */
  private landed = 0;
  /** Something has happened that no two-finger tap has in it. */
  private spoilt = false;

  constructor(private readonly canvas: HTMLElement) {
    this.page = canvas.ownerDocument.defaultView ?? canvas;
    this.page.addEventListener('pointerdown', this.onPress, LISTENING);
    // Always, not only while a finger is down: this has to have heard an
    // event before those who ask about the pair on hearing the same one.
    for (const type of FOLLOWED) {
      this.page.addEventListener(type, this.onFollowed, LISTENING);
    }
  }

  dispose(): void {
    this.onTap = null;
    this.page.removeEventListener('pointerdown', this.onPress, LISTENING);
    for (const type of FOLLOWED) {
      this.page.removeEventListener(type, this.onFollowed, LISTENING);
    }
  }

  /**
   * Two fingers have landed and may still turn out to be a tap. False again
   * from the event on that rules it out: a finger that slides, a third one,
   * anything heard of the pair once its time is up.
   */
  get pending(): boolean {
    return this.onTap !== null && this.landed === 2 && !this.spoilt;
  }

  private onPress = (event: Event): void => {
    const e = event as PointerEvent;
    // A finger already counted, whose press is only being handed on.
    if (isPressSentAgain(e)) {
      return;
    }
    if (e.pointerType !== 'touch') {
      this.spoilt = true;
      return;
    }
    // A primary finger lands on a glass no other finger is on: one still
    // listed lifted without being heard.
    if (e.isPrimary || this.fingers.size === 0) {
      this.fingers.clear();
      this.first = e;
      this.landed = 0;
      this.spoilt = penIsDown() || (fingersOnlyNavigate() && penJustLeft());
    }
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.landed += 1;
    if (
      this.landed > 2
      || e.target !== this.canvas
      || looksLikePalm(e)
      || !this.isWithin(SECOND_FINGER_MS, e)
    ) {
      this.spoilt = true;
    }
  };

  private onFollowed = (event: Event): void => {
    const e = event as PointerEvent;
    const from = this.fingers.get(e.pointerId);
    if (!from) {
      return;
    }
    if (
      e.type === 'pointercancel'
      || looksLikePalm(e)
      || exceedsTapSlop(e.clientX - from.x, e.clientY - from.y, 'touch')
      || !this.isWithin(TWO_FINGER_TAP_MS, e)
    ) {
      this.spoilt = true;
    }
    if (e.type === 'pointermove') {
      return;
    }
    this.fingers.delete(e.pointerId);
    if (this.fingers.size > 0) {
      return;
    }
    const tapped = this.pending;
    this.first = null;
    this.landed = 0;
    if (tapped) {
      this.onTap?.();
    }
  };

  /** Whether `e` happened less than `ms` after the first finger landed; the landing itself did. */
  private isWithin(ms: number, e: PointerEvent): boolean {
    return this.first !== null && (e === this.first || happenedWithin(ms, this.first, e));
  }
}
