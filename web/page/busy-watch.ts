/** How often the engine is asked whether it is there. */
const TICK_MS = 1_000;
/** Most renders are over by then, a browser's slower ones too. */
const SHOWS_AFTER_MS = 10_000;

/**
 * Knows how long an engine has been at one thing without a pause. Nothing
 * follows from that by itself: a large model takes its time, and only the
 * user knows whether it is worth it.
 *
 * A render keeps its worker from hearing anything, so an engine that is busy
 * is one that does not answer, or one that says so.
 */
export class BusyWatch {
  private readonly timer: ReturnType<typeof setInterval>;
  private lastTick = Date.now();
  private busyMs = 0;
  private isAsked = false;
  private isBusy = false;
  private isShown = false;

  /** `ask` has the engine answer, for {@link heard}. `onBusy` is told every second how long it has been, and null once that is over. */
  constructor(private readonly ask: () => void, private readonly onBusy: (seconds: number | null) => void) {
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  /** The engine answered. */
  heard(isBusy: boolean): void {
    this.isAsked = false;
    this.isBusy = isBusy;
    if (!isBusy) {
      this.busyMs = 0;
      this.show(null);
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.show(null);
  }

  private tick(): void {
    const now = Date.now();
    // Not all of the time between: the computer may have slept, the engine with it.
    const passed = Math.min(now - this.lastTick, 2 * TICK_MS);
    this.lastTick = now;
    if (this.isAsked || this.isBusy) {
      this.busyMs += passed;
    }
    if (this.busyMs >= SHOWS_AFTER_MS) {
      this.show(Math.round(this.busyMs / 1_000));
    }
    if (!this.isAsked) {
      this.isAsked = true;
      this.ask();
    }
  }

  private show(seconds: number | null): void {
    if (seconds !== null || this.isShown) {
      this.isShown = seconds !== null;
      this.onBusy(seconds);
    }
  }
}
