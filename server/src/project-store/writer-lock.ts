/**
 * - `waiting`: another tab has the project. It is this one's once that tab
 *   closes, crashes or gives it up.
 * - `writing`: this tab has it, and is the only one.
 * - `yielded`: another tab asked for it, and this one gave it up.
 * - `stolen`: another tab took it, since this one did not answer. Nothing may
 *   be written from here on.
 * - `released`: {@link WriterLock.release} was called.
 */
export type WriterState = 'waiting' | 'writing' | 'yielded' | 'stolen' | 'released';

export interface WriterLockOptions {
  onState?: (state: WriterState) => void;
  /** Another tab asked for the project: stores what is left. The lock is given up once it resolves, or fails. */
  onYield?: () => Promise<unknown>;
  /** How long the tab that has the project may take to say that it heard; one that is frozen never does. */
  answerMs?: number;
}

/** Refuses what needs the project to be open nowhere. */
export class ProjectInUseError extends Error {
  constructor() {
    super('The project is open in another tab.');
    this.name = 'ProjectInUseError';
  }
}

type Message = { kind: 'give-up' | 'giving-up'; from: string; to?: string };

/**
 * The right to write a project, held by one tab of the browser at a time: a
 * Web Lock, so the browser itself passes it on when a tab goes, however it
 * goes. The tabs talk over a `BroadcastChannel` only to ask for it.
 *
 * It keeps out no other program, and no other browser. Those look like any
 * program that edits the files (`ProjectStore`'s conflicts).
 */
export class WriterLock {
  private static readonly PREFIX = 'fluidcad-project:';

  private current: WriterState = 'waiting';
  private readonly id = crypto.randomUUID();
  private readonly name: string;
  private readonly channel: BroadcastChannel;
  private readonly options: WriterLockOptions;
  private letGo: () => void = () => {};
  /** Ends the wait for the lock, whose outcome is {@link granted}. */
  private waiting = new AbortController();
  private granted: Promise<boolean> = Promise.resolve(false);
  private isYielding = false;
  private taking: Promise<boolean> | null = null;
  private heard: (() => void) | null = null;

  /** Asks for the project with this id, and answers when it is known whether this tab has it: {@link state} is `writing` or `waiting`. */
  static async request(projectId: string, options: WriterLockOptions = {}): Promise<WriterLock> {
    const lock = new WriterLock(projectId, options);
    if (!await lock.hold({ ifAvailable: true })) {
      lock.enter('waiting');
      lock.waitForIt();
    }
    return lock;
  }

  /** Runs `task` while no tab has the project. Throws {@link ProjectInUseError} when one does. */
  static async whileFree<T>(projectId: string, task: () => Promise<T>): Promise<T> {
    return navigator.locks.request(WriterLock.nameOf(projectId), { ifAvailable: true }, (lock) => {
      if (lock === null) {
        throw new ProjectInUseError();
      }
      return task();
    });
  }

  /** The ids of the projects that some tab has now. */
  static async taken(): Promise<Set<string>> {
    const { held } = await navigator.locks.query();
    return new Set(held.filter(({ name }) => name.startsWith(WriterLock.PREFIX)).map(({ name }) => name.slice(WriterLock.PREFIX.length)));
  }

  private constructor(projectId: string, options: WriterLockOptions) {
    this.options = options;
    this.name = WriterLock.nameOf(projectId);
    this.channel = new BroadcastChannel(this.name);
    this.channel.onmessage = ({ data }: MessageEvent<Message>) => this.receive(data);
  }

  get state(): WriterState {
    return this.current;
  }

  /**
   * Takes the project from the tab that has it. That tab first stores what
   * it has left, which this waits for; one that does not answer loses the
   * project at once. Resolves with whether this tab has it now.
   */
  takeOver(): Promise<boolean> {
    this.taking ??= this.take().finally(() => { this.taking = null; });
    return this.taking;
  }

  /** Gives the project up, or stops waiting for it. */
  release(): void {
    this.leave('released');
  }

  private async take(): Promise<boolean> {
    if (!this.isWaiting()) {
      return this.current === 'writing';
    }
    const answered = new Promise<boolean>((resolve) => {
      this.heard = () => resolve(true);
      setTimeout(resolve, this.options.answerMs ?? 2_000, false);
    });
    this.post({ kind: 'give-up', from: this.id });
    if (await answered) {
      return this.granted;
    }
    if (this.isWaiting()) {
      this.waiting.abort();
      await this.hold({ steal: true });
    }
    return this.state === 'writing';
  }

  private waitForIt(): void {
    this.waiting = new AbortController();
    this.granted = this.hold({ signal: this.waiting.signal });
  }

  /** Resolves with whether the lock is held, as soon as that is known; it stays held until {@link letGo}. */
  private hold(options: LockOptions): Promise<boolean> {
    return new Promise((resolve) => {
      let isHeld = false;
      navigator.locks.request(this.name, options, (lock) => {
        if (lock === null || !this.isWaiting()) {
          resolve(false);
          return null;
        }
        const held = new Promise<void>((done) => { this.letGo = done; });
        isHeld = true;
        this.enter('writing');
        resolve(true);
        return held;
      }).catch(() => {
        // Rejected when another tab took the lock, or this one stopped waiting for it.
        if (isHeld) {
          this.leave('stolen');
        }
        resolve(false);
      });
    });
  }

  private isWaiting(): boolean {
    return this.current === 'waiting';
  }

  private receive({ kind, from, to }: Message): void {
    if (kind === 'giving-up') {
      if (to === this.id) {
        this.heard?.();
      } else if (this.isWaiting()) {
        // The browser serves the tabs in turn: behind the one that asked.
        this.waiting.abort();
        this.waitForIt();
      }
    } else if (this.current === 'writing') {
      void this.yieldTo(from);
    }
  }

  private async yieldTo(tab: string): Promise<void> {
    // This tab may have hung, and hear the question only after it lost the lock for not answering. The browser tells that before it answers this.
    await navigator.locks.query();
    if (this.current !== 'writing') {
      return;
    }
    this.post({ kind: 'giving-up', from: this.id, to: tab });
    if (this.isYielding) {
      return;
    }
    this.isYielding = true;
    try {
      await this.options.onYield?.();
    } catch {
      // What it could not store is in its store's state. The other tab is waiting.
    }
    this.leave('yielded');
  }

  private leave(state: WriterState): void {
    if (this.current !== 'waiting' && this.current !== 'writing') {
      return;
    }
    this.enter(state);
    this.waiting.abort();
    this.letGo();
    this.channel.close();
  }

  private enter(state: WriterState): void {
    this.current = state;
    this.options.onState?.(state);
  }

  private post(message: Message): void {
    this.channel.postMessage(message);
  }

  private static nameOf(projectId: string): string {
    return WriterLock.PREFIX + projectId;
  }
}
