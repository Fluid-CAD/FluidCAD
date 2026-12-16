import crypto from 'crypto';

/**
 * Where a view's document comes from: HTML held here (an agent's page), or a
 * workspace `.html` / `.htm` file, read from disk on every request.
 */
export type HtmlViewSource =
  | { kind: 'inline'; html: string }
  | { kind: 'file'; absPath: string; relPath: string };

/** A view as the server holds it. */
export type HtmlView = {
  readonly id: string;
  readonly title: string;
  readonly source: HtmlViewSource;
  readonly createdAt: number;
  readonly updatedAt: number;
  /**
   * Counts the shows of this id: a replaced view is a new version, and a
   * report names the version it is of, so a frame of the page before does
   * not speak for the page now.
   */
  readonly version: number;
  /**
   * Shown for a workspace file's tab in a page (an `.html` file opened in
   * the editor), not by an agent: one per file ({@link HtmlViews.tabViewOf}),
   * not listed in the page's Page panel, and kept when every agent's page is
   * closed.
   */
  readonly tab: boolean;
};

/** A view as `GET /api/html-view` lists it, and the `html-view` message carries it. */
export type HtmlViewListing = {
  id: string;
  title: string;
  source: 'inline' | 'file';
  /** A file view's file: workspace-relative, and absolute. */
  path?: string;
  absPath?: string;
  updatedAt: number;
  version: number;
  /** A file tab's view ({@link HtmlView.tab}); absent for an agent's. */
  tab?: true;
};

/** What a page said its frame did: it loaded, or a script error. */
export type HtmlViewReport = { version?: number; type: 'loaded' } | { version?: number; type: 'error'; message: string };

/** What the frames reported of one version of a view. */
export type HtmlViewOutcome = { loaded: boolean; errors: string[] };

/** A refused request, with the HTTP status and code the route answers it with. */
export class HtmlViewError extends Error {
  constructor(readonly status: number, message: string, readonly code: string) {
    super(message);
    this.name = 'HtmlViewError';
  }
}

/**
 * One version's reports, and the callers waiting on them. `loadedAt` is when
 * the first `loaded` came; `closed` is set when the version is replaced or
 * forgotten, which ends every wait on it.
 */
type Outcome = { loaded: boolean; loadedAt: number | null; closed: boolean; errors: string[]; waiters: Set<() => void> };

type Entry = { view: HtmlView; bytes: number; outcome: Outcome };

/**
 * The HTML views this server holds (plan 2.9), in memory: lost on restart,
 * so a page meant to last is a workspace file shown by path.
 *
 * At most {@link MAX_VIEWS} views and {@link MAX_TOTAL_BYTES} in all; a show
 * past either lets the oldest go (the one shown or replaced longest ago).
 * Inline HTML is at most {@link MAX_HTML_BYTES}. Ids are random
 * (`crypto.randomUUID`), never taken from a caller or a title: a view's URL
 * cannot be guessed.
 *
 * The page hosting a view's frame reports what the frame said
 * ({@link report}); {@link awaitLoaded} is how a caller that showed a view
 * waits for its first load and the errors it threw, then and just after.
 */
export class HtmlViews {
  static readonly MAX_VIEWS = 20;
  static readonly MAX_TOTAL_BYTES = 8 * 1024 * 1024;
  static readonly MAX_HTML_BYTES = 1024 * 1024;
  /** Errors kept per version of a view, and the length of each. */
  static readonly MAX_ERRORS = 20;
  static readonly MAX_ERROR_CHARS = 1000;
  static readonly MAX_TITLE_CHARS = 200;

  /** In the order shown, the oldest first: a replaced view moves to the end. */
  private readonly entries = new Map<string, Entry>();
  private total = 0;

  /**
   * Hold a view: a new one under a fresh id, or — `id` given and known —
   * that view replaced in place, a new version. A file tab's view (`tab`)
   * given no id replaces the tab view of the same file, so a file keeps one
   * however often, and from however many pages, its tab is opened. Answers
   * the view and the ids of the views let go to make room.
   *
   * @throws {HtmlViewError} 413 when inline HTML is over {@link MAX_HTML_BYTES}.
   */
  show(input: { source: HtmlViewSource; title: string; id?: string; tab?: boolean; now?: number }): { view: HtmlView; replaced: boolean; evicted: string[] } {
    const { source } = input;
    if (source.kind === 'inline') {
      const size = Buffer.byteLength(source.html, 'utf8');
      if (size > HtmlViews.MAX_HTML_BYTES) {
        throw new HtmlViewError(413, `The page is ${size} bytes; an HTML view holds at most ${HtmlViews.MAX_HTML_BYTES} bytes (1 MiB). Write it to a workspace .html file and show that by path.`, 'too-large');
      }
    }
    const now = input.now ?? Date.now();
    const title = HtmlViews.cleanTitle(input.title);
    const tab = input.tab === true;
    const previous = input.id !== undefined
      ? this.entries.get(input.id)
      : tab && source.kind === 'file' ? this.tabEntryOf(source.absPath) : undefined;
    const id = previous ? previous.view.id : crypto.randomUUID();
    const view: HtmlView = {
      id,
      title,
      source,
      createdAt: previous?.view.createdAt ?? now,
      updatedAt: now,
      version: (previous?.view.version ?? 0) + 1,
      tab,
    };
    if (previous) {
      this.drop(previous);
    }
    const entry: Entry = { view, bytes: HtmlViews.sizeOf(view), outcome: { loaded: false, loadedAt: null, closed: false, errors: [], waiters: new Set() } };
    this.entries.set(id, entry);
    this.total += entry.bytes;
    const evicted: string[] = [];
    for (const [oldId, old] of this.entries) {
      if (this.entries.size <= HtmlViews.MAX_VIEWS && this.total <= HtmlViews.MAX_TOTAL_BYTES) {
        break;
      }
      if (oldId === id) {
        continue;
      }
      this.drop(old);
      evicted.push(oldId);
    }
    return { view, replaced: previous !== undefined, evicted };
  }

  get(id: string): HtmlView | null {
    return this.entries.get(id)?.view ?? null;
  }

  /** The file tab's view of the workspace file `absPath`, or null. */
  tabViewOf(absPath: string): HtmlView | null {
    return this.tabEntryOf(absPath)?.view ?? null;
  }

  /** Every view, the newest first. */
  list(): HtmlViewListing[] {
    return [...this.entries.values()].reverse().map(entry => HtmlViews.listing(entry.view));
  }

  get size(): number {
    return this.entries.size;
  }

  /** The bytes held, inline HTML and names together. */
  get totalBytes(): number {
    return this.total;
  }

  /** Forget a view; false when there is none of that id. */
  remove(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }
    this.drop(entry);
    return true;
  }

  /**
   * Forget every view, or with `keepTabs` every one but the file tabs'
   * (closing every agent's page leaves the user's open `.html` tabs as they
   * are); answers the ids forgotten.
   */
  clear(options: { keepTabs?: boolean } = {}): string[] {
    const gone = [...this.entries.values()].filter(entry => !(options.keepTabs && entry.view.tab));
    for (const entry of gone) {
      this.drop(entry);
    }
    return gone.map(entry => entry.view.id);
  }

  /**
   * Record what a page said its frame did. False, recording nothing, for an
   * unknown view or a report of another version than the one held.
   */
  report(id: string, report: HtmlViewReport): boolean {
    const entry = this.entries.get(id);
    if (!entry || (report.version !== undefined && report.version !== entry.view.version)) {
      return false;
    }
    const { outcome } = entry;
    if (report.type === 'loaded') {
      // Two pages show the same view: the grace runs from the first load.
      if (!outcome.loaded) {
        outcome.loaded = true;
        outcome.loadedAt = Date.now();
      }
      HtmlViews.wake(outcome);
      return true;
    }
    const message = String(report.message).slice(0, HtmlViews.MAX_ERROR_CHARS);
    // Two pages show the same view: one error, said once.
    if (outcome.errors.length < HtmlViews.MAX_ERRORS && !outcome.errors.includes(message)) {
      outcome.errors.push(message);
    }
    return true;
  }

  /**
   * Wait up to `ms` for the view's frame to say it loaded: answers whether it
   * did and the errors reported by then.
   *
   * After the load the wait goes on for `graceMs` more, never past `ms` in
   * all, because a page often throws just after it loads (a timer, a chart
   * library drawing asynchronously) and those errors are the ones a caller
   * that showed the page needs back. With no grace it ends at the load.
   *
   * At once when the view is unknown (not loaded) or loaded longer than the
   * grace ago; early when it is replaced or forgotten meanwhile (not loaded,
   * unless it had).
   */
  awaitLoaded(id: string, ms: number, graceMs = 0): Promise<HtmlViewOutcome> {
    const entry = this.entries.get(id);
    if (!entry) {
      return Promise.resolve({ loaded: false, errors: [] });
    }
    const { outcome } = entry;
    const deadline = Date.now() + Math.max(0, ms);
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        clearTimeout(timer);
        outcome.waiters.delete(check);
        resolve(HtmlViews.snapshot(outcome));
      };
      // Called at the start, on every load or close, and when the timer
      // fires: ends the wait when its end has come, else sets the timer for it.
      const check = () => {
        const settled = outcome.loadedAt === null ? Infinity : outcome.loadedAt + Math.max(0, graceMs);
        const end = outcome.closed ? 0 : Math.min(deadline, settled);
        const left = end - Date.now();
        if (left <= 0) {
          finish();
          return;
        }
        clearTimeout(timer);
        timer = setTimeout(check, left);
      };
      outcome.waiters.add(check);
      check();
    });
  }

  /** The view as it is listed. */
  static listing(view: HtmlView): HtmlViewListing {
    const listing: HtmlViewListing = {
      id: view.id,
      title: view.title,
      source: view.source.kind,
      updatedAt: view.updatedAt,
      version: view.version,
    };
    if (view.source.kind === 'file') {
      listing.path = view.source.relPath;
      listing.absPath = view.source.absPath;
    }
    if (view.tab) {
      listing.tab = true;
    }
    return listing;
  }

  /** A title on one line, cut to {@link MAX_TITLE_CHARS}; "Page" when there is nothing left. */
  static cleanTitle(title: string): string {
    const text = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, HtmlViews.MAX_TITLE_CHARS);
    return text === '' ? 'Page' : text;
  }

  private tabEntryOf(absPath: string): Entry | undefined {
    for (const entry of this.entries.values()) {
      const { view } = entry;
      if (view.tab && view.source.kind === 'file' && view.source.absPath === absPath) {
        return entry;
      }
    }
    return undefined;
  }

  private drop(entry: Entry): void {
    if (this.entries.get(entry.view.id) === entry) {
      this.entries.delete(entry.view.id);
      this.total -= entry.bytes;
    }
    entry.outcome.closed = true;
    HtmlViews.wake(entry.outcome);
  }

  private static sizeOf(view: HtmlView): number {
    const source = view.source.kind === 'inline' ? view.source.html : view.source.absPath;
    return Buffer.byteLength(source, 'utf8') + Buffer.byteLength(view.title, 'utf8');
  }

  private static wake(outcome: Outcome): void {
    for (const wake of [...outcome.waiters]) {
      wake();
    }
  }

  private static snapshot(outcome: Outcome): HtmlViewOutcome {
    return { loaded: outcome.loaded, errors: [...outcome.errors] };
  }
}
