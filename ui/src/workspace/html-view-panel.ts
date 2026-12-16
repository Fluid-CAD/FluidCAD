import { ICON_FILE_CODE, ICON_REFRESH } from '../ui/icons';
import type { CommandHandle, CommandRegistry, CommandSpec } from './commands';
import { FrameBridge } from './frame-bridge';
import type { PanelContext, PanelDocumentArgs, PanelHandle, PanelInstance, PanelModule, PanelSpec } from './panel';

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
  /**
   * Shown for a workspace `.html` / `.htm` file's tab ({@link HtmlPagePanel}),
   * not by an agent: the Page panel beside the model does not list it.
   */
  tab?: boolean;
};

/** The server's `html-view` message: a view shown or replaced, and whether to open the panel on it. */
export type HtmlViewShown = HtmlViewEntry & { type: 'html-view'; reveal: boolean };

/** The server's `html-view-closed` message. */
export type HtmlViewClosed = { type: 'html-view-closed'; id: string };

/** What a panel tells the server a frame said (`POST /api/html-view/:id/report`). */
export type HtmlViewReport = { version: number; type: 'loaded' } | { version: number; type: 'error'; message: string };

/**
 * What a file's tab asks the server to show the file with (`POST
 * /api/html-view`): the file, as a tab's view — the server keeps one per
 * file and replaces it in place, so views do not pile up however often the
 * tab is opened — and never `reveal`: the Page panel beside the model, on
 * this page or another, does not open for it.
 */
export type HtmlViewFileRequest = { path: string; tab: true; reveal: false };

/** What both Page panels need of the page. */
export type HtmlViewBaseDeps = {
  /** The views the server holds. */
  list(): Promise<HtmlViewEntry[]>;
  /** Pass on what a view's frame said: what `show_html` answers an agent with. */
  report(id: string, report: HtmlViewReport): Promise<void>;
  /** The URL of a view's document; default `api/html-view/<id>/`, beside the page. */
  url?(id: string): string;
};

/** What the Page panel beside the model needs of the page. */
export type HtmlViewPanelDeps = HtmlViewBaseDeps & {
  /** Open a file view's file: its tab, with its code showing. */
  openSource(absPath: string): void;
};

/** What a file tab's page needs of the page. */
export type HtmlPagePanelDeps = HtmlViewBaseDeps & {
  /**
   * Show a workspace `.html` / `.htm` file as its tab's view (`POST
   * /api/html-view`): answers the view as the server lists it; rejects,
   * with a sentence to show, when the file cannot be shown.
   */
  showFile(request: HtmlViewFileRequest): Promise<HtmlViewEntry>;
};

/** How the Page panel beside the model is opened ({@link PanelHandle.open}). */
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

/** The title bar's Reload, the same in both Page panels. */
const RELOAD_COMMAND = { id: 'reload', title: 'Load the page again', label: 'Reload', icon: ICON_REFRESH };

/**
 * The Page panel: an agent's HTML page beside the model (plan 2.9). Only an
 * agent opens it: MCP's `show_html` with `reveal`. No toolbar or rail
 * button (D9), and a workspace `.html` file's tab never touches it (that
 * page shows in the tab, {@link HTML_PAGE_PANEL}); Quick Find's "Page"
 * brings it back while the server holds a page an agent showed. Its title
 * bar holds a select of those pages when there is more than one, a quiet
 * error badge, Reload, and — for a file an agent showed — Open source.
 */
export const HTML_PANEL: PanelSpec = {
  id: 'html-view',
  title: 'Page',
  slot: 'split',
  commands: [
    RELOAD_COMMAND,
    { id: 'open-source', title: 'Open the page\'s file in its tab, with its code', label: 'Open source', icon: ICON_FILE_CODE, keywords: ['html', 'code', 'edit'] },
  ],
  closeTitle: 'Close the page',
  splitterTitle: 'Drag to share the room between the model and the page',
  // Views live on the server and go with it: a page reloaded does not open
  // the panel on its own, and never takes the split slot back from the flat pane.
  remember: false,
};

/**
 * A workspace `.html` / `.htm` file's tab (WP H.3, plan 2.10): its page in
 * the model's place, the full slot, while the tab is active. The `html`
 * file kind names it as its panel. Its code is the rail's Code editor
 * button away, in the code column beside the page, so the title bar holds
 * only the page's title and the error badge, and Reload is all the page's
 * toolbar shows while the tab is active (in the title bar on a page with
 * no toolbar); and no close button, the tab being what closes it.
 */
export const HTML_PAGE_PANEL: PanelSpec = {
  id: 'html-page',
  title: 'HTML page',
  slot: 'full',
  commands: [RELOAD_COMMAND],
  remember: false,
};

/**
 * What both Page panels share: one view at a time in an `<iframe>` built
 * here — `sandbox="allow-scripts allow-forms"` (no `allow-same-origin`: an
 * opaque origin, which the server's policy says again), `referrerpolicy=
 * "no-referrer"`, and `src` the view's own URL, never `srcdoc`, so the
 * document never runs with the page's origin. What the frame says comes
 * through a {@link FrameBridge} and is passed to the server; its errors
 * show as a badge, their text set as text.
 *
 * A frame loads once. A second `load` of the same frame is the page
 * navigating itself away (no policy stops that): the frame is taken down
 * and a notice says so, with a Reload button. The panel's own reloads build
 * a new frame. A page off screen runs nothing.
 */
abstract class HtmlViewBase implements PanelInstance {
  /** The view the panel is on, open or not. */
  protected current: HtmlViewEntry | null = null;
  protected frame: HTMLIFrameElement | null = null;
  /** The version of the view the current frame shows. */
  protected frameVersion = 0;
  private bridge: FrameBridge | null = null;
  /** `load` events of the current frame: the second is the page leaving. */
  private loads = 0;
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

  protected readonly select: HTMLSelectElement;
  private readonly viewTitle: HTMLElement;
  private readonly badge: HTMLButtonElement;
  private readonly errorList: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly empty: HTMLElement;

  constructor(protected readonly panel: PanelContext, protected readonly deps: HtmlViewBaseDeps) {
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

    this.badge.addEventListener('click', () => this.errorList.classList.toggle('hidden'));
    ref<HTMLButtonElement>('notice-reload').addEventListener('click', () => this.reload());
    panel.command('reload').onRun(() => this.reload());
  }

  /** The id of the view the panel is on; null when none. */
  get shownId(): string | null {
    return this.current?.id ?? null;
  }

  onHide(): void {
    // A page off screen runs nothing.
    this.unload();
    this.notice.classList.add('hidden');
  }

  dispose(): void {
    this.unload();
  }

  /** The views the title bar's select offers, the newest first; none in a tab. */
  protected abstract listed(): readonly HtmlViewEntry[];

  /** What the panel says where the page would be while it shows none. */
  protected abstract emptyText(): string;

  /** At the end of every render: what a panel shows of its own. */
  protected rendered(): void {}

  /** Reload, the title bar's or the notice's: the view on screen in a new frame, the user's doing. */
  protected reload(): void {
    this.load();
  }

  /**
   * A new frame for the view on screen. `quiet`: not the user's doing (a
   * view arriving, a file changed on disk), so the keyboard stays where it
   * is while the page loads.
   */
  protected load(quiet = false): void {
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
    frame.setAttribute('src', this.deps.url?.(view.id) ?? HtmlViewBase.urlOf(view.id));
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

  /** Take the frame down, and the notice with it: the page is about to show something else. */
  protected clear(): void {
    this.unload();
    this.notice.classList.add('hidden');
    this.errors = [];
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
   * Loaded by no doing of the user's, the panel never takes the keyboard:
   * focus the page moves into its frame while it loads, and just after,
   * goes back where it was.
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

  protected render(): void {
    const listed = this.listed();
    const many = listed.length > 1;
    this.select.classList.toggle('hidden', !many);
    if (many) {
      this.select.replaceChildren(...listed.map((view) => {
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
    // As text: a refusal's sentence comes from the server.
    this.empty.textContent = this.emptyText();
    this.rendered();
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

  /** Whether a value from the socket or the server is a view entry a panel can show. */
  static isEntry(value: unknown): value is HtmlViewEntry {
    if (value === null || typeof value !== 'object') {
      return false;
    }
    const view = value as Record<string, unknown>;
    return typeof view.id === 'string' && view.id !== '' && typeof view.title === 'string'
      && (view.source === 'inline' || view.source === 'file')
      && typeof view.version === 'number' && typeof view.updatedAt === 'number';
  }

  /** A view's fields and nothing else: a message's `type` and `reveal` stay behind. */
  protected static entryOf(view: HtmlViewEntry): HtmlViewEntry {
    return {
      id: view.id,
      title: view.title,
      source: view.source,
      ...(view.path !== undefined ? { path: view.path } : {}),
      ...(view.absPath !== undefined ? { absPath: view.absPath } : {}),
      updatedAt: view.updatedAt,
      version: view.version,
      ...(view.tab === true ? { tab: true } : {}),
    };
  }

  /** `/ws/reports/sweep.html` → `sweep.html`. */
  protected static nameOf(absPath: string): string {
    return absPath.split(/[\\/]/).pop() || absPath;
  }
}

/**
 * The Page panel's code ({@link HTML_PANEL}): the pages agents show, beside
 * the model. It lists the views the server holds that an agent showed —
 * never a file tab's ({@link HtmlViewEntry.tab}) — and shows one at a time.
 * A file view an agent showed reloads when its file changes on disk.
 */
export class HtmlViewPanel extends HtmlViewBase {
  /** Quick Find's "Page": the panel on the page shown last, listed only while the server holds a page an agent showed. */
  static readonly QUICK_FIND: CommandSpec = {
    id: 'workspace:html-view',
    title: 'Page',
    tip: 'Show the page an agent put beside the model',
    icon: ICON_PAGE,
    bench: 'Workspace',
    keywords: ['html', 'view', 'report', 'agent', 'web page'],
  };

  /** The pages agents showed, the newest first. */
  private views: HtmlViewEntry[] = [];

  static module(deps: HtmlViewPanelDeps): PanelModule<HtmlViewPanel> {
    return { mount: context => new HtmlViewPanel(context, deps) };
  }

  /**
   * A view shown or gone, as the server says it over the socket: the panel
   * lists an agent's page, and one shown with `reveal` opens the panel on
   * it, quietly. A file tab's view is none of its business.
   */
  static receive(handle: PanelHandle<HtmlViewPanel>, message: HtmlViewShown | HtmlViewClosed): void {
    if (message.type === 'html-view') {
      handle.instance.handleShown(message);
      if (message.reveal && message.tab !== true) {
        handle.open({ id: message.id, quiet: true } satisfies HtmlViewOpenArgs);
      }
    } else if (message.type === 'html-view-closed') {
      handle.instance.handleClosed(message.id);
    }
  }

  /** Put "Page" in Quick Find (through the page's commands): it opens the panel, while there is a page to open it on. */
  static registerQuickFind(registry: CommandRegistry, handle: PanelHandle<HtmlViewPanel>): CommandHandle {
    return registry.register(HtmlViewPanel.QUICK_FIND, {
      run: () => handle.open(),
      isAvailable: () => handle.instance.hasViews,
    });
  }

  constructor(panel: PanelContext, private readonly pageDeps: HtmlViewPanelDeps) {
    super(panel, pageDeps);
    this.select.addEventListener('change', () => this.show(this.select.value));
    panel.command('open-source').onRun(() => {
      const file = this.sourceFile();
      if (file !== null) {
        this.pageDeps.openSource(file);
      }
    });
    this.render();
  }

  /** The server holds a page an agent showed: Quick Find offers "Page". */
  get hasViews(): boolean {
    return this.views.length > 0;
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
    const before = this.current;
    this.views = HtmlViewPanel.newestFirst(views.filter(HtmlViewPanel.isListed).map(view => HtmlViewBase.entryOf(view)));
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

  /**
   * A view shown or replaced: an agent's page is listed, and loaded again
   * when it is the one on screen — unless its frame shows this very version
   * already. A file tab's view is passed over.
   */
  handleShown(view: HtmlViewEntry): void {
    if (!HtmlViewPanel.isListed(view)) {
      return;
    }
    const entry = HtmlViewBase.entryOf(view);
    this.views = HtmlViewPanel.newestFirst([entry, ...this.views.filter(other => other.id !== entry.id)]);
    if (this.current?.id === entry.id) {
      const onScreen = this.frame !== null && this.frameVersion === entry.version;
      this.current = entry;
      if (this.panel.isOpen && !onScreen) {
        this.load(true);
        return;
      }
    }
    this.render();
  }

  /** A view gone: the one on screen gives way to the newest, and the panel closes when none is left. */
  handleClosed(id: string): void {
    if (!this.viewOf(id)) {
      return;
    }
    this.views = this.views.filter(view => view.id !== id);
    if (this.current?.id === id) {
      this.lost();
      return;
    }
    this.render();
  }

  /** A workspace file changed on disk: a file view on screen of it loads again. */
  handleFileEvent(event: { type: string; absPath?: string }): void {
    const view = this.current;
    if (!this.panel.isOpen || view?.source !== 'file' || !event.absPath || event.absPath !== view.absPath) {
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
      this.clear();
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

  protected listed(): readonly HtmlViewEntry[] {
    return this.views;
  }

  protected emptyText(): string {
    return 'No page to show.';
  }

  protected rendered(): void {
    this.panel.command('open-source').setHidden(this.sourceFile() === null);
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

  /** The file Open source opens: the file view's on screen; null for an inline page. */
  private sourceFile(): string | null {
    const view = this.current;
    return view?.source === 'file' ? view.absPath ?? null : null;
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
    this.clear();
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

  /** A view this panel lists: a well-formed one an agent showed, not a file tab's. */
  private static isListed(value: unknown): value is HtmlViewEntry {
    return HtmlViewBase.isEntry(value) && value.tab !== true;
  }

  private static newestFirst(views: HtmlViewEntry[]): HtmlViewEntry[] {
    return [...views].sort((a, b) => b.updatedAt - a.updatedAt);
  }
}

/**
 * A file tab's page ({@link HTML_PAGE_PANEL}): the workspace `.html` /
 * `.htm` file whose tab is active, in the model's place. The tab opens it
 * on the file ({@link PanelDocumentArgs}); it asks the server to show the
 * file as the tab's view (`showFile`, one view per file, replaced in place)
 * and shows the view once the server answers, saying "Opening …" until
 * then and why if the server refuses. The view loads again when its file
 * changes on disk (the server's watcher's `file-changed`, a save in the
 * page's own editor included), and is asked for again when the server
 * forgot it (a restart, an agent closing every page).
 */
export class HtmlPagePanel extends HtmlViewBase {
  /** The file the tab names, which may differ from the server's resolved `absPath` (a workspace reached through a link). */
  private file: string | null = null;
  /** While the server is asked to show {@link file}: `ticket` tells one ask from the next. */
  private opening: { absPath: string; ticket: number } | null = null;
  private tickets = 0;
  /** Why the file could not be shown: said where the page would be. */
  private failure: { absPath: string; message: string } | null = null;

  static module(deps: HtmlPagePanelDeps): PanelModule<HtmlPagePanel> {
    return { mount: context => new HtmlPagePanel(context, deps) };
  }

  /** A view shown or gone, as the server says it over the socket: only the tab's own view matters here, and nothing opens the panel. */
  static receive(handle: PanelHandle<HtmlPagePanel>, message: HtmlViewShown | HtmlViewClosed): void {
    if (message.type === 'html-view') {
      handle.instance.handleShown(message);
    } else if (message.type === 'html-view-closed') {
      handle.instance.handleClosed(message.id);
    }
  }

  constructor(panel: PanelContext, private readonly pageDeps: HtmlPagePanelDeps) {
    super(panel, pageDeps);
    this.render();
  }

  /** The tab became active: its file is shown, or stays on screen if it is there already. */
  onShow(args?: unknown): void {
    const open = (args ?? {}) as Partial<PanelDocumentArgs>;
    const absPath = typeof open.document === 'string' ? open.document : this.file;
    if (absPath === null) {
      this.render();
      return;
    }
    if (absPath === this.file && this.current && this.frame && this.frameVersion === this.current.version) {
      return;
    }
    this.ask(absPath);
  }

  onHide(): void {
    super.onHide();
    // A file still being asked for is not shown when the answer comes.
    this.opening = null;
    this.failure = null;
  }

  /**
   * Read the server's views again (the page connected): the tab's view the
   * server no longer holds is asked for again; one it replaced meanwhile
   * loads again.
   */
  async refresh(): Promise<void> {
    const before = this.current;
    if (!before) {
      return;
    }
    let views: HtmlViewEntry[];
    try {
      views = await this.deps.list();
    } catch {
      return;
    }
    if (this.current !== before) {
      return;
    }
    const now = views.find(view => HtmlViewBase.isEntry(view) && view.id === before.id);
    if (!now) {
      this.lost();
      return;
    }
    if (now.version !== before.version) {
      this.current = HtmlViewBase.entryOf(now);
      if (this.panel.isOpen) {
        this.load(true);
        return;
      }
    }
    this.render();
  }

  /** The tab's view replaced (its own show answered twice, another page opening the same file): loaded again unless its frame shows that version. */
  handleShown(view: HtmlViewEntry): void {
    if (!HtmlViewBase.isEntry(view) || view.id !== this.current?.id) {
      return;
    }
    const onScreen = this.frame !== null && this.frameVersion === view.version;
    this.current = HtmlViewBase.entryOf(view);
    if (this.panel.isOpen && !onScreen) {
      this.load(true);
      return;
    }
    this.render();
  }

  /** The tab's view gone (an agent closing it, the oldest let go): the file is asked for again while the tab shows it. */
  handleClosed(id: string): void {
    if (id === this.current?.id) {
      this.lost();
    }
  }

  /**
   * A workspace file changed on disk: the tab's file on screen loads again,
   * matched by the path its tab names it by and by the server's. A file
   * that could not be shown is asked for again once it appears.
   */
  handleFileEvent(event: { type: string; absPath?: string }): void {
    const file = this.file;
    if (!this.panel.isOpen || file === null || !event.absPath) {
      return;
    }
    if (event.absPath !== file && event.absPath !== this.current?.absPath) {
      return;
    }
    if (event.type !== 'file-changed' && event.type !== 'file-added') {
      return;
    }
    // Quiet: the user may be typing that very file in the editor.
    if (this.current) {
      this.load(true);
    } else if (this.failure) {
      this.ask(file, true);
    }
  }

  protected listed(): readonly HtmlViewEntry[] {
    return [];
  }

  protected emptyText(): string {
    if (this.failure) {
      return `${HtmlViewBase.nameOf(this.failure.absPath)} could not be shown: ${this.failure.message}`;
    }
    if (this.opening) {
      return `Opening ${HtmlViewBase.nameOf(this.opening.absPath)}…`;
    }
    return 'No page to show.';
  }

  /** Reload: the page on screen again, or the file asked for again when it could not be shown. */
  protected reload(): void {
    if (!this.current && this.file !== null && this.panel.isOpen) {
      this.ask(this.file);
      return;
    }
    this.load();
  }

  /** The tab's view is gone from the server: asked for again while the tab shows the file. */
  private lost(): void {
    this.current = null;
    this.clear();
    if (this.panel.isOpen && this.file !== null) {
      this.ask(this.file, true);
      return;
    }
    this.render();
  }

  /**
   * Ask the server to show `absPath` as the tab's view, and show the view it
   * answers — unless the tab was left or turned to another file meanwhile.
   * `quiet`: not the user's doing, so the keyboard stays where it is.
   */
  private ask(absPath: string, quiet = false): void {
    const ticket = ++this.tickets;
    this.file = absPath;
    this.opening = { absPath, ticket };
    this.failure = null;
    this.current = null;
    this.clear();
    this.render();
    const request: HtmlViewFileRequest = { path: absPath, tab: true, reveal: false };
    let asked: Promise<HtmlViewEntry>;
    try {
      asked = this.pageDeps.showFile(request);
    } catch (err) {
      asked = Promise.reject(err);
    }
    asked.then(
      view => this.answered(ticket, view, quiet),
      err => this.refused(ticket, err),
    );
  }

  /** The server showed the file: its view on screen, if it is still the one wanted. */
  private answered(ticket: number, view: HtmlViewEntry, quiet: boolean): void {
    if (this.opening?.ticket !== ticket) {
      return;
    }
    if (!HtmlViewBase.isEntry(view)) {
      this.refused(ticket, new Error('The server answered with no page.'));
      return;
    }
    this.opening = null;
    this.current = HtmlViewBase.entryOf(view);
    this.load(quiet);
  }

  private refused(ticket: number, err: unknown): void {
    if (this.opening?.ticket !== ticket) {
      return;
    }
    const { absPath } = this.opening;
    this.opening = null;
    this.failure = { absPath, message: err instanceof Error ? err.message : String(err) };
    this.render();
  }
}
