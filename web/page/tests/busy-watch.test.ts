import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BusyWatch } from '../busy-watch.ts';

describe('how long an engine has been busy', () => {
  let answers: 'at once' | 'busy' | 'never';
  let told: (number | null)[];
  let asked: number;
  let watch: BusyWatch;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    answers = 'at once';
    told = [];
    asked = 0;
    watch = new BusyWatch(() => {
      asked += 1;
      if (answers !== 'never') {
        watch.heard(answers === 'busy');
      }
    }, (seconds) => told.push(seconds));
  });

  afterEach(() => {
    watch.stop();
    vi.useRealTimers();
  });

  it('is not told while it answers, however long', () => {
    vi.advanceTimersByTime(600_000);
    expect(told).toEqual([]);
    expect(asked).toBeGreaterThan(500);
  });

  it('is told after ten seconds without an answer, every second, and that it is over', () => {
    answers = 'never';
    vi.advanceTimersByTime(10_000);
    expect(told).toEqual([]);
    vi.advanceTimersByTime(3_000);
    expect(told).toEqual([10, 11, 12]);
    // Asked once: a busy worker would answer all the others together later.
    expect(asked).toBe(1);
    watch.heard(false);
    expect(told.at(-1)).toBeNull();
  });

  it('is told of one that answers in the middle of a render as well', () => {
    answers = 'busy';
    vi.advanceTimersByTime(12_000);
    expect(told.length).toBeGreaterThan(0);
    answers = 'at once';
    vi.advanceTimersByTime(1_000);
    expect(told.at(-1)).toBeNull();
  });

  it('begins again with every answer: short renders one after the other are not one long one', () => {
    for (let n = 0; n < 20; n++) {
      answers = 'never';
      vi.advanceTimersByTime(4_000);
      answers = 'at once';
      watch.heard(false);
      vi.advanceTimersByTime(1_000);
    }
    expect(told).toEqual([]);
  });

  it('does not count the hours the computer slept', () => {
    answers = 'never';
    vi.advanceTimersByTime(3_000);
    vi.setSystemTime(Date.now() + 3_600_000);
    vi.advanceTimersByTime(4_000);
    expect(told).toEqual([]);
  });
});
