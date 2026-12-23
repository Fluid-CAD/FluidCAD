// Whose turn it is on the engine: the user's renders and every task on the kernel lock, counted, so off-screen builds can wait for them.

import { nextTurn } from '../next-turn.ts';

/**
 * What the engine is doing, counted, so that work nobody is looking at — a
 * workspace's off-screen build (`docs/offscreen-models-plan.md`, D34) — can
 * stand behind the user's renders instead of in front of them.
 *
 * The kernel lock (`FluidCadServer.serialized`) is one promise chain, first
 * come, first served: whatever is handed to it waits behind everything
 * handed to it before, and everything handed to it later waits behind it.
 * A build handed to it while a render is pending would delay every render
 * asked for after it by a whole build. So an off-screen build is not
 * handed to the lock until the engine is {@link free}, and then at once —
 * in the same synchronous run as the check — so it starts the moment it is
 * handed over, and whatever is asked for later waits for that one build
 * only, never for a line of them.
 *
 * Two counts make "free":
 *
 * - **renders**: renders asked for and not yet over, from the moment the
 *   server is asked (before any wait of its own, such as reading the file
 *   from disk) to the moment the render settles ({@link renderAsked});
 * - **tasks**: work holding or waiting for the lock — renders, part and
 *   feature scans, ghost previews, the chat's scratch builds, anything
 *   serialized ({@link taskQueued}).
 *
 * A build, like a render, holds the event loop for its length: a request
 * the page sends meanwhile — the user's next render — sits unread in its
 * socket until the build ends. So nothing is handed over the moment the
 * engine looks free: {@link takeTurn} first lets the event loop go round
 * once, through its poll phase ({@link settle}), so whatever arrived while
 * the process was busy is read and counted first, and the render that just
 * ended gets its result out to the page before a build holds the loop
 * again. {@link whenFree} wakes its waiters the same way after the last
 * count ends, and they check again.
 *
 * The rule bounds what a render waits for — the one build already running,
 * which nothing can stop (the kernel is synchronous) — and it lets a busy
 * user hold off-screen work back for as long as they keep the engine busy:
 * builds start when they pause. Nothing here touches the kernel.
 */
export class EngineTurns {
  private renders = 0;
  private tasks = 0;
  private waiters: (() => void)[] = [];
  private wakeScheduled = false;

  /**
   * Resolves once the event loop has gone round once, through its poll
   * phase: what reached the process's sockets while it was busy has been
   * read, and the handlers it ran have counted what they asked for. Two
   * turns: the first may come in the same poll as what arrived, and ahead
   * of it; the second comes in the next poll, after all of the first.
   */
  static async settle(): Promise<void> {
    await nextTurn();
    await nextTurn();
  }

  /** Whether nothing is asked of the engine: no render pending, nothing holding or waiting for the lock. */
  get free(): boolean {
    return this.renders === 0 && this.tasks === 0;
  }

  /** Renders asked for and not yet over, tasks on the lock, and callers waiting for a turn (tests, diagnostics). */
  stats(): { renders: number; tasks: number; waiting: number } {
    return { renders: this.renders, tasks: this.tasks, waiting: this.waiters.length };
  }

  /**
   * A render was asked for: it counts until the returned function is
   * called, once, when it settles (a second call does nothing).
   */
  renderAsked(): () => void {
    this.renders++;
    return this.once(() => {
      this.renders--;
    });
  }

  /**
   * A task was handed to the lock: it counts until the returned function is
   * called, once, when it settles.
   */
  taskQueued(): () => void {
    this.tasks++;
    return this.once(() => {
      this.tasks--;
    });
  }

  /**
   * Resolves once the engine has been {@link free} for a {@link settle}
   * (it may be busy again by the time the caller runs: check {@link free}
   * before handing work over, as {@link takeTurn} does). Rejects with the
   * signal's reason when `signal` aborts first.
   */
  whenFree(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(EngineTurns.reasonOf(signal));
    }
    return new Promise<void>((resolve, reject) => {
      const waiter = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        this.waiters = this.waiters.filter(candidate => candidate !== waiter);
        reject(EngineTurns.reasonOf(signal!));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(waiter);
      this.scheduleWake();
    });
  }

  /**
   * Run `start` on a turn of its own: after a {@link settle}, once the
   * engine is free, in the same synchronous run as the last check — so the
   * work `start` hands to the lock synchronously (as every `serialized`
   * method does before its first await) holds it before anything asked for
   * afterwards. Waits again whenever the engine became busy meanwhile.
   * Rejects with the signal's reason, without calling `start`, when
   * `signal` aborts first.
   */
  async takeTurn<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await EngineTurns.settle();
    for (;;) {
      if (signal?.aborted) {
        throw EngineTurns.reasonOf(signal);
      }
      if (this.free) {
        return start();
      }
      await this.whenFree(signal);
    }
  }

  private once(settle: () => void): () => void {
    let settled = false;
    return () => {
      if (settled) {
        return;
      }
      settled = true;
      settle();
      if (this.free && this.waiters.length > 0) {
        this.scheduleWake();
      }
    };
  }

  /** Wake every waiter after a {@link settle}, if the engine is still free then; each checks again. */
  private scheduleWake(): void {
    if (this.wakeScheduled || !this.free) {
      return;
    }
    this.wakeScheduled = true;
    void EngineTurns.settle().then(() => {
      this.wakeScheduled = false;
      if (!this.free) {
        return;
      }
      const woken = this.waiters;
      this.waiters = [];
      for (const waiter of woken) {
        waiter();
      }
    });
  }

  private static reasonOf(signal: AbortSignal): unknown {
    return signal.reason ?? new DOMException('The wait for the engine was aborted.', 'AbortError');
  }
}
