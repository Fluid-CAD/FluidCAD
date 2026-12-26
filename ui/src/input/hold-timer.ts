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
