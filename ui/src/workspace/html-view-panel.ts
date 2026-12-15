import { ICON_FILE_CODE, ICON_REFRESH } from '../ui/icons';
import type { CommandHandle, CommandRegistry, CommandSpec } from './commands';
import { FrameBridge } from './frame-bridge';
import type { PanelContext, PanelHandle, PanelInstance, PanelModule, PanelSpec } from './panel';

/**
 * An HTML view as the server lists it (`GET /api/html-view`) and announces
 * it (`html-view`): plain data. The document is at its own URL, never here.
 */
export type HtmlViewEntry = {
  id: string;
  title: string;
  source: 'inline' | 'file';
  /** A file view's file: workspace-relative, and absolute. */
  path?: string;
  absPath?: string;
  updatedAt: number;
  /** Counts the shows of this id; a report names the version its frame showed. */
  version: number;
};

/** The server's `html-view` message: a view shown or replaced, and whether to open the panel on it. */
export type HtmlViewShown = HtmlViewEntry & { type: 'html-view'; reveal: boolean };

/** The server's `html-view-closed` message. */
export type HtmlViewClosed = { type: 'html-view-closed'; id: string };

/** What the panel tells the server a frame said (`POST /api/html-view/:id/report`). */
export type HtmlViewReport = { version: number; type: 'loaded' } | { version: number; type: 'error'; message: string };

/** What the panel needs of the page. */
export type HtmlViewPanelDeps = {
  /** The views the server holds. */
  list(): Promise<HtmlViewEntry[]>;
  /** Pass on what a view's frame said: what `show_html` answers an agent with. */
  report(id: string, report: HtmlViewReport): Promise<void>;
  /** Open a file view's file in the editor. */
  openSource(absPath: string): void;
  /** The URL of a view's document; default `api/html-view/<id>/`, beside the page. */
  url?(id: string): string;
};

/** How the panel is opened ({@link PanelHandle.open}). */
export type HtmlViewOpenArgs = {
  /** The view to show; default the one shown last, else the newest. */
  id?: string;
  /** Opened by a view arriving, not by the user: the keyboard stays where it is. */
  quiet?: boolean;
};

/** A browser window with a page in it: the Quick Find entry's icon. */
const ICON_PAGE = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="M7 12h10M7 15.5h6"/></svg>';

/** Errors a frame's badge keeps, the first ones. */
const MAX_ERRORS = 50;
/** After a quiet open's page has loaded, focus that moves into it this soon goes back: the page took it, not the user. */
const QUIET_FOCUS_MS = 1000;

/**
 * The Page panel: an HTML document beside the model (plan 2.9). No toolbar
 * or rail button (D9): it opens when a view is shown with `reveal`, and
 * Quick Find's "Page" brings it back while the server holds a view. Its
 * title bar holds a select of the views when there is more than one, a
 * quiet error badge, Reload, and — for a file view — Open source.
 */
export const HTML_PANEL: PanelSpec = {
  id: 'html-view',
  title: 'Page',
  slot: 'split',
  commands: [
    { id: 'reload', title: 'Load the page again', label: 'Reload', icon: ICON_REFRESH },
    { id: 'open-source', title: 'Open the page\'s file in the editor', label: 'Open source', icon: ICON_FILE_CODE, keywords: ['html', 'code', 'edit'] },
  ],
  closeTitle: 'Close the page',
  splitterTitle: 'Drag to share the room between the model and the page',
  // Views live on the server and go with it: a page reloaded does not open
  // the panel on its own, and never takes the split slot back from the flat pane.
  remember: false,
};

/**
 * The Page panel's code. Each view is shown in an `<iframe>` built here:
 * `sandbox="allow-scripts allow-forms"` (no `allow-same-origin`: an opaque
 * origin, which the server's policy says again), `referrerpolicy=
 * "no-referrer"`, and `src` the view's own URL — never `srcdoc`, so the
 * document never runs with the page's origin. What the frame says comes
 * through a {@link FrameBridge} and is passed to the server; its errors
 * show as a badge, their text set as text.
 *
 * A frame loads once. A second `load` of the same frame is the page
 * navigating itself away (no policy stops that): the frame is taken down
 * and a notice says so, with a Reload button. The panel's own reloads build
 * a new frame.
 */
export class HtmlViewPanel implements PanelInstance {
  /** Quick Find's "Page": the panel on the view shown last, listed only while the server holds a view. */
  static readonly QUICK_FIND: CommandSpec = {
    id: 'workspace:html-view',
    title: 'Page',
    tip: 'Show the page an agent put beside the model',
    icon: ICON_PAGE,
    bench: 'Workspace',
    keywords: ['html', 'view', 'report', 'agent', 'web page'],
  };

  private views: HtmlViewEntry[] = [];
  /** The view the panel is on, open or not. */
  private current: HtmlViewEntry | null = null;
  private frame: HTMLIFrameElement | null = null;
  private bridge: FrameBridge | null = null;
  /** `load` events of the current frame: the second is the page leaving. */
  private loads = 0;
  /** The version of the view the current frame shows. */
  private frameVersion = 0;
  private errors: string[] = [];
  /** Reports go to the server one after another, in the order the frame said them. */
  private reports: Promise<void> = Promise.resolve();
  /**
   * A frame loaded by no doing of the user's (a view arriving, its file
   * changed): focus it takes before this time — its load, and a moment
   * after — goes back to {@link focusBefore}.
   */
  private quietUntil = 0;
  private focusBefore: Element | null = null;

  private readonly select: HTMLSelectElement;
  private readonly viewTitle: HTMLElement;
  private readonly badge: HTMLButtonElement;
  private readonly errorList: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly empty: HTMLElement;

  static module(deps: HtmlViewPanelDeps): PanelModule<HtmlViewPanel> {
    return { mount: context => new HtmlViewPanel(context, deps) };
  }

  /**
   * A view shown or gone, as the server says it over the socket: the panel
   * lists it, and a view shown with `reveal` opens the panel on it, quietly.
   */
  static receive(handle: PanelHandle<HtmlViewPanel>, message: HtmlViewShown | HtmlViewClosed): void {
    if (message.type === 'html-view') {
      handle.instance.handleShown(message);
      if (message.reveal) {
        handle.open({ id: message.id, quiet: true } satisfies HtmlViewOpenArgs);
      }
    } else if (message.type === 'html-view-closed') {
      handle.instance.handleClosed(message.id);
    }
  }

  /** Put "Page" in Quick Find (through the page's commands): it opens the panel, while there is a view to open it on. */
  static registerQuickFind(registry: CommandRegistry, handle: PanelHandle<HtmlViewPanel>): CommandHandle {
    return registry.register(HtmlViewPanel.QUICK_FIND, {
      run: () => handle.open(),
      isAvailable: () => handle.instance.hasViews,
    });
  }

  constructor(private readonly panel: PanelContext, private readonly deps: HtmlViewPanelDeps) {
    panel.header.innerHTML = `
      <select data-ref="views" class="select select-xs select-bordered w-auto max-w-[14rem] min-w-[5rem] shrink-[3] hidden" title="The page shown"></select>
      <span data-ref="view-title" class="text-xs text-base-content/60 truncate min-w-0 shrink"></span>
      <button data-ref="errors" type="button" class="hidden btn btn-ghost btn-xs h-5 min-h-0 px-1.5 rounded-full text-[11px] font-normal text-error/80 hover:text-error shrink-0"></button>
      <span class="flex-1 min-w-0"></span>
    `;
    panel.body.innerHTML = `
      <ul data-ref="error-list" class="hidden max-h-32 overflow-auto px-3 py-1.5 text-xs text-error/90 border-b border-base-content/10 select-text space-y-0.5"></ul>
      <div data-ref="stage" class="relative flex-1 min-h-0 flex flex-col"></div>
      <div data-ref="left" class="hidden flex-1 flex flex-col items-center justify-center gap-2 px-6 text-center text-xs text-base-content/70">
        <p class="text-sm font-medium text-base-content/85">The page tried to leave</p>
        <p>It moved its frame to another address, so the frame was taken down.</p>
        <button data-ref="notice-reload" type="button" class="btn btn-xs">Reload</button>
      </div>
      <div data-ref="empty" class="hidden flex-1 flex items-center justify-center px-6 text-center text-xs text-base-content/55">No page to show.</div>
    `;
    const ref = <T extends HTMLElement>(name: string) => panel.root.querySelector<T>(`[data-ref="${name}"]`)!;
    this.select = ref<HTMLSelectElement>('views');
    this.viewTitle = ref('view-title');
    this.badge = ref<HTMLButtonElement>('errors');
    this.errorList = ref('error-list');
    this.stage = ref('stage');
    this.notice = ref('left');
    this.empty = ref('empty');

    this.select.addEventListener('change', () => this.show(this.select.value));
    this.badge.addEventListener('click', () => this.errorList.classList.toggle('hidden'));
    ref<HTMLButtonElement>('notice-reload').addEventListener('click', () => this.load());
    panel.command('reload').onRun(() => this.load());
    panel.command('open-source').onRun(() => {
      if (this.current?.source === 'file' && this.current.absPath) {
        this.deps.openSource(this.current.absPath);
      }
    });
    this.render();
  }

  /** The server holds a view: Quick Find offers "Page". */
  get hasViews(): boolean {
    return this.views.length > 0;
  }

  /** The id of the view the panel is on; null when none. */
  get shownId(): string | null {
    return this.current?.id ?? null;
  }

  /**
   * Read the server's views again (the page connected: after a restart it
   * holds none). The view on screen that is gone gives way to the newest,
   * and the panel closes when none is left.
   */
  async refresh(): Promise<void> {
    let views: HtmlViewEntry[];
    try {
      views = await this.deps.list();
    } catch {
      return;
    }
    this.views = HtmlViewPanel.newestFirst(views.filter(HtmlViewPanel.isEntry));
    const before = this.current;
    if (!before) {
      this.render();
      return;
    }
    const now = this.viewOf(before.id);
    if (!now) {
      this.lost();
      return;
    }
    this.current = now;
    if (now.version !== before.version && this.panel.isOpen) {
      this.load(true);
      return;
    }
    this.render();
  }

  /** A view shown or replaced: listed, and loaded again when it is the one on screen. */
  handleShown(view: HtmlViewEntry): void {
    if (!HtmlViewPanel.isEntry(view)) {
      return;
    }
    const entry: HtmlViewEntry = {
      id: view.id,
      title: view.title,
      source: view.source,
      ...(view.path !== undefined ? { path: view.path } : {}),
      ...(view.absPath !== undefined ? { absPath: view.absPath } : {}),
      updatedAt: view.updatedAt,
      version: view.version,
    };
    this.views = HtmlViewPanel.newestFirst([entry, ...this.views.filter(other => other.id !== entry.id)]);
    if (this.current?.id === entry.id) {
      this.current = entry;
      if (this.panel.isOpen) {
        this.load(true);
        return;
      }
    }
    this.render();
  }

  /** A view gone: the one on screen gives way to the newest, and the panel closes when none is left. */
  handleClosed(id: string): void {
    this.views = this.views.filter(view => view.id !== id);
    if (this.current?.id === id) {
      this.lost();
      return;
    }
    this.render();
  }

  /** A workspace file changed on disk: the file view on screen of it loads again. */
  handleFileEvent(event: { type: string; absPath?: string }): void {
    const view = this.current;
    if (!this.panel.isOpen || view?.source !== 'file' || !view.absPath || event.absPath !== view.absPath) {
      return;
    }
    // Quiet: the user may be typing that very file in the editor.
    if (event.type === 'file-changed' || event.type === 'file-added') {
      this.load(true);
    }
  }

  onShow(args?: unknown): void {
    const open = (args ?? {}) as HtmlViewOpenArgs;
    const id = open.id ?? this.current?.id ?? this.views[0]?.id;
    const view = id !== undefined ? this.viewOf(id) : null;
    if (!view) {
      this.current = null;
      this.unload();
      this.render();
      return;
    }
    // Already on it, as it is now: the frame stays.
    if (this.frame && this.current?.id === view.id && this.frameVersion === view.version) {
      return;
    }
    this.current = view;
    this.load(open.quiet === true);
  }

  onHide(): void {
    // A page off screen runs nothing.
    this.unload();
    this.notice.classList.add('hidden');
  }

  dispose(): void {
    this.unload();
  }

  /** Show view `id`, picked by the user. */
  private show(id: string): void {
    const view = this.viewOf(id);
    if (!view || view.id === this.current?.id) {
      return;
    }
    this.current = view;
    this.load();
  }

  /** The listed view of id `id`, or null. */
  private viewOf(id: string): HtmlViewEntry | null {
    for (const view of this.views) {
      if (view.id === id) {
        return view;
      }
    }
    return null;
  }

  /** The view on screen is gone: the newest left takes its place, or the panel closes. */
  private lost(): void {
    this.current = null;
    this.unload();
    if (this.panel.isOpen && this.views.length > 0) {
      this.current = this.views[0];
      this.load(true);
      return;
    }
    this.render();
    if (this.panel.isOpen) {
      this.panel.close();
    }
  }

  /**
   * A new frame for the view on screen. `quiet`: not the user's doing (a
   * view arriving, a file changed on disk), so the keyboard stays where it
   * is while the page loads.
   */
  private load(quiet = false): void {
    this.unload();
    this.notice.classList.add('hidden');
    this.errors = [];
    this.quietUntil = quiet ? Number.POSITIVE_INFINITY : 0;
    this.focusBefore = quiet ? document.activeElement : null;
    const view = this.current;
    if (!view || !this.panel.isOpen) {
      this.render();
      return;
    }
    const frame = document.createElement('iframe');
    frame.dataset.ref = 'frame';
    frame.className = 'flex-1 w-full min-h-0 border-0 bg-white';
    frame.title = view.title;
    frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    frame.setAttribute('referrerpolicy', 'no-referrer');
    // Before the frame is in the page, so it loads the view and nothing first.
    frame.setAttribute('src', this.deps.url?.(view.id) ?? HtmlViewPanel.urlOf(view.id));
    const { id, version } = view;
    this.bridge = new FrameBridge(frame, {
      onLoaded: () => {
        this.send(id, { version, type: 'loaded' });
        this.keepFocus(frame);
      },
      onError: message => this.noteError(id, version, message),
    });
    frame.addEventListener('load', () => this.frameLoaded(frame));
    frame.addEventListener('focus', () => this.keepFocus(frame));
    this.frame = frame;
    this.frameVersion = version;
    this.loads = 0;
    this.stage.appendChild(frame);
    this.render();
  }

  private unload(): void {
    this.bridge?.dispose();
    this.bridge = null;
    this.frame?.remove();
    this.frame = null;
    this.loads = 0;
  }

  /** The frame loaded: once is the view; again, the page navigated itself away. */
  private frameLoaded(frame: HTMLIFrameElement): void {
    if (frame !== this.frame) {
      return;
    }
    this.loads += 1;
    if (this.loads > 1) {
      this.left();
      return;
    }
    if (this.quietUntil === Number.POSITIVE_INFINITY) {
      this.quietUntil = performance.now() + QUIET_FOCUS_MS;
    }
    this.keepFocus(frame);
  }

  /** The page left: its frame comes down, and a notice offers it again. */
  private left(): void {
    this.unload();
    this.notice.classList.remove('hidden');
    this.render();
  }

  /**
   * Opened by a view arriving, the panel never takes the keyboard: focus
   * the page moves into its frame while it loads, and just after, goes back
   * where it was.
   */
  private keepFocus(frame: HTMLIFrameElement): void {
    if (frame !== this.frame || document.activeElement !== frame || performance.now() > this.quietUntil) {
      return;
    }
    const before = this.focusBefore;
    if (before instanceof HTMLElement && before.isConnected && before !== frame && before !== document.body) {
      before.focus({ preventScroll: true });
    } else {
      frame.blur();
    }
  }

  private noteError(id: string, version: number, message: string): void {
    if (this.errors.length < MAX_ERRORS) {
      this.errors.push(message);
      this.renderErrors();
    }
    this.send(id, { version, type: 'error', message });
  }

  /** Pass a report on, after those before it; a server that does not answer loses it and nothing else. */
  private send(id: string, report: HtmlViewReport): void {
    this.reports = this.reports.then(() => this.deps.report(id, report).catch(() => undefined));
  }

  private render(): void {
    const many = this.views.length > 1;
    this.select.classList.toggle('hidden', !many);
    if (many) {
      this.select.replaceChildren(...this.views.map((view) => {
        const option = document.createElement('option');
        option.value = view.id;
        option.textContent = view.title;
        return option;
      }));
      if (this.current) {
        this.select.value = this.current.id;
      }
    }
    this.viewTitle.textContent = this.current?.title ?? '';
    this.viewTitle.classList.toggle('hidden', many || !this.current);
    const showing = this.frame !== null;
    const leftShown = !this.notice.classList.contains('hidden');
    this.stage.classList.toggle('hidden', !showing);
    this.empty.classList.toggle('hidden', showing || leftShown || this.current !== null);
    this.panel.command('open-source').setHidden(this.current?.source !== 'file');
    this.renderErrors();
  }

  /** The badge: how many errors the frame reported, their text in its tooltip and in the list it opens. */
  private renderErrors(): void {
    const count = this.errors.length;
    this.badge.classList.toggle('hidden', count === 0);
    if (count === 0) {
      this.errorList.classList.add('hidden');
      this.errorList.replaceChildren();
      return;
    }
    this.badge.textContent = count === 1 ? '1 error' : `${count} errors`;
    this.badge.title = `The page reported ${count === 1 ? 'an error' : `${count} errors`}:\n${this.errors.slice(0, 10).join('\n')}`;
    this.errorList.replaceChildren(...this.errors.map((message) => {
      const item = document.createElement('li');
      item.textContent = message;
      return item;
    }));
  }

  /** A view's document, beside the page: `api/html-view/<id>/`. */
  static urlOf(id: string): string {
    return `api/html-view/${encodeURIComponent(id)}/`;
  }

  /** Whether a value from the socket or the server is a view entry the panel can list. */
  static isEntry(value: unknown): value is HtmlViewEntry {
    if (value === null || typeof value !== 'object') {
      return false;
    }
    const view = value as Record<string, unknown>;
    return typeof view.id === 'string' && view.id !== '' && typeof view.title === 'string'
      && (view.source === 'inline' || view.source === 'file')
      && typeof view.version === 'number' && typeof view.updatedAt === 'number';
  }

  private static newestFirst(views: HtmlViewEntry[]): HtmlViewEntry[] {
    return [...views].sort((a, b) => b.updatedAt - a.updatedAt);
  }
}
