/**
 * Times a press that is held still, on a page that can freeze.
 *
 * A bare `setTimeout` does not know whether the pointer is still down when it
 * runs. While one long frame keeps the page busy, the lift waits to be heard
 * and the timer comes due; once the page is free the timer can run first, and
 * a 60 ms tap is answered as a long press. A finger's lift can come later
 * still: the browser may hold it back until the page has answered the
 * landing, so it is a round trip away when the page is free again, not next
 * in the queue.
 *
 * So an answer is given only after a stretch in which the page was free to
 * hear a lift. Where the page kept up, that is the last part of the hold
 * itself, and the answer comes at `ms` as a plain timer's would. Where a
 * timer ran late, the page was frozen: one more such stretch has to pass
 * first, and another if the page froze through that one as well.
 *
 * Whoever starts a hold cancels it when the lift, a move or a cancel is
 * heard. A freeze that begins in the last stretch and ends less than
 * {@link LATE_MS} after `ms` goes unnoticed: a lift it hides was one of a
 * press nearly as long as the hold.
 *
 * That is the first of two steps, and it sees only this page's own lateness.
 * On a busy machine the browser too can be late with a lift, by more than
 * half a second, while the page's timers run on time: a 73 ms tap has been
 * answered as a long press that way. When such a lift is heard at last, its
 * own time says how long the pointer was down, and {@link HeldAnswer} takes
 * the answer back.
 */

/** A timer this late, ms, ran on a page that was frozen, not one that is merely drawing. */
export const LATE_MS = 50;

/** How long a page that is free again gets to hear a lift that was waiting, ms. */
export const LIFT_GRACE_MS = 100;

/**
 * Call `onHeld` once, `ms` from now, or a little later where the page froze
 * meanwhile. Returns the cancel, which does nothing once `onHeld` was called.
 *
 * @param now The clock lateness is read from, ms.
 */
export function startHold(ms: number, onHeld: () => void, now: () => number): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const wait = (delay: number, isLast: boolean): void => {
    const due = now() + delay;
    timer = setTimeout(() => {
      timer = null;
      const late = Math.max(0, now() - due);
      if (late > LATE_MS) {
        wait(LIFT_GRACE_MS, true);
      } else if (!isLast) {
        wait(LIFT_GRACE_MS - late, true);
      } else {
        onHeld();
      }
    }, delay);
  };

  if (ms > LIFT_GRACE_MS) {
    wait(ms - LIFT_GRACE_MS, false);
  } else {
    wait(ms, true);
  }

  return () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}

/**
 * Whether `later`, an event of the pointer that landed with `down`, happened
 * less than `ms` after it — by the events' own times, not by when the page
 * heard them. False where either carries no time that can be used.
 */
export function happenedWithin(ms: number, down: Event, later: Event): boolean {
  const between = later.timeStamp - down.timeStamp;
  return down.timeStamp > 0 && later.timeStamp > 0 && between >= 0 && between < ms;
}

/**
 * What a hold timed here was answered with — a menu, a tooltip — for as long
 * as the pointer has not been heard to lift, and the answer may yet turn out
 * to have been given to a tap.
 *
 * A lift, a move out of the tap slop or a cancel that happened before the
 * hold was up proves that. An answer the user has seen while pressing cannot
 * be lost to it: the timer starts no sooner than the press happened, so
 * whatever the pointer does after the answer happens later than the hold.
 *
 * The answer stands for good once the user has done anything else since — a
 * key, another pointer's press: they may be using it — and once its owner
 * says so ({@link stand}).
 */
export class HeldAnswer {
  private open = true;

  /**
   * @param down The press that was held.
   * @param ms How long it had to be held.
   * @param takeBack Closes what the hold was answered with.
   */
  constructor(private readonly down: Event, private readonly ms: number, private readonly takeBack: () => void) {
    window.addEventListener('pointerdown', this.onOtherInput, true);
    window.addEventListener('keydown', this.onOtherInput, true);
  }

  /** `e` is heard of the pointer that pressed. Where it shows that there was no hold, the answer is taken back; returns whether it was. */
  isRefutedBy(e: Event): boolean {
    if (!this.open || !happenedWithin(this.ms, this.down, e)) {
      return false;
    }
    this.stand();
    this.takeBack();
    return true;
  }

  /** Nothing takes the answer back any more. */
  stand(): void {
    this.open = false;
    window.removeEventListener('pointerdown', this.onOtherInput, true);
    window.removeEventListener('keydown', this.onOtherInput, true);
  }

  private readonly onOtherInput = (): void => {
    this.stand();
  };
}
