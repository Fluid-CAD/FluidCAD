import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATE_MS, LIFT_GRACE_MS, startHold } from '../src/input/hold-timer';

// A press held still, timed on a page that can freeze: a lift that waited
// through the freeze is heard before the press is answered, and a pointer
// that really stayed down is answered all the same.

const HOLD = 400;

/** The page frozen for `ms`: no timer runs meanwhile, and what came due runs at the end of it, late. */
function freeze(ms: number): void {
  (setTimeout as unknown as { clock: { jump(ms: number): void } }).clock.jump(ms);
}

function rig(ms = HOLD) {
  const start = Date.now();
  const heldAt: number[] = [];
  const cancel = startHold(ms, () => heldAt.push(Date.now() - start), () => Date.now());
  return { heldAt, cancel };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('hold timer', () => {
  it.each([HOLD, LIFT_GRACE_MS, 40])('on a page that keeps up, answers a hold of %i ms at exactly that time, once', (ms) => {
    const h = rig(ms);
    vi.advanceTimersByTime(ms - 1);
    expect(h.heldAt).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.heldAt).toEqual([ms]);
    vi.advanceTimersByTime(5000);
    expect(h.heldAt).toEqual([ms]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after a freeze, waits the grace for a lift, then answers once', () => {
    const h = rig();
    vi.advanceTimersByTime(10);
    freeze(700);
    expect(h.heldAt).toEqual([]);
    vi.advanceTimersByTime(LIFT_GRACE_MS - 1);
    expect(h.heldAt).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.heldAt).toEqual([710 + LIFT_GRACE_MS]);
    vi.advanceTimersByTime(5000);
    expect(h.heldAt).toHaveLength(1);
  });

  it('waits again when the page froze through the grace too', () => {
    const h = rig();
    freeze(700);
    freeze(700);
    freeze(700);
    expect(h.heldAt).toEqual([]);
    vi.advanceTimersByTime(LIFT_GRACE_MS);
    expect(h.heldAt).toEqual([2100 + LIFT_GRACE_MS]);
  });

  it('leaves a lift time to be heard where the freeze ends just before the hold is up, or just after', () => {
    for (const end of [HOLD - 45, HOLD - 1, HOLD, HOLD + 1, HOLD + LATE_MS]) {
      const h = rig();
      freeze(end);
      vi.advanceTimersByTime(LIFT_GRACE_MS - 1);
      expect(h.heldAt, `freeze of ${end} ms`).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(h.heldAt, `freeze of ${end} ms`).toEqual([end + LIFT_GRACE_MS]);
    }
  });

  it('adds nothing where the page was late by no more than a slow frame, or froze and was free again in time', () => {
    for (const end of [HOLD - LIFT_GRACE_MS - 50, HOLD - LIFT_GRACE_MS, HOLD - LIFT_GRACE_MS + LATE_MS]) {
      const h = rig();
      freeze(end);
      vi.advanceTimersByTime(HOLD - end - 1);
      expect(h.heldAt, `freeze of ${end} ms`).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(h.heldAt, `freeze of ${end} ms`).toEqual([HOLD]);
    }
  });

  it('cancelled, never answers: before the time is up, after a freeze, or in the grace', () => {
    const early = rig();
    vi.advanceTimersByTime(HOLD - 1);
    early.cancel();
    const frozen = rig();
    freeze(700);
    frozen.cancel();
    const grace = rig();
    freeze(700);
    vi.advanceTimersByTime(LIFT_GRACE_MS - 1);
    grace.cancel();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect([early.heldAt, frozen.heldAt, grace.heldAt]).toEqual([[], [], []]);
  });

  it('is not held up by a clock that was set back', () => {
    const h = rig();
    vi.setSystemTime(Date.now() - 3_600_000);
    vi.advanceTimersByTime(HOLD);
    expect(h.heldAt).toHaveLength(1);
  });
});
