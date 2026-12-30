// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { CommandRegistry } from '../src/workspace/commands';
import { FrameBridge, FRAME_CHANNEL } from '../src/workspace/frame-bridge';
import { FileKinds } from '../src/editor/file-kinds';
import {
  HTML_PAGE_WORKSPACE, HTML_WORKSPACE, HtmlPageWorkspace, HtmlViewWorkspace,
  type HtmlViewAgainRequest, type HtmlViewEntry, type HtmlViewFileRequest, type HtmlViewWorkspaceDeps, type HtmlViewReport, type HtmlViewShown,
} from '../src/workspace/html-view-workspace';
import type { WorkspaceHandle, WorkspaceSpec } from '../src/workspace/workspace';
import { WorkspaceHost } from '../src/workspace/workspace-host';

// The Page workspace (docs/workspace-panels-plan.md, 2.9, WP H.1): an agent's
// HTML view beside the model in a sandboxed frame of its own, what the frame
// says coming in by the frame bridge alone; and an `.html` file tab's page
// (WP H.3, 2.10), the same frame in the model's place. The workspaces run on a
// real workspace host with the page's commands and a Quick Find index of its
// own; the server is a fake that lists views, records reports and answers
// a tab's asks when the test says.

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

/** Another workspace of the split slot: the flat pattern pane's place. */
const FLAT: WorkspaceSpec = { id: 'flat-pattern', title: 'Flat pattern', slot: 'split', remember: false };

let served: HtmlViewEntry[];
let reports: { id: string; report: HtmlViewReport }[];
let opened: string[];
/** What the workspace asked the server to show a file with, and the answer each ask waits on. */
let asked: { request: HtmlViewFileRequest; answer: (view: HtmlViewEntry) => void; refuse: (err: Error) => void }[];
/** What the workspace asked the server to show again, for a chat card's eye; `refuseAgain` set, the server refuses with it. */
let again: HtmlViewAgainRequest[];
let refuseAgain: string | null;
let index: ToolIndex;
let registry: CommandRegistry;
let host: WorkspaceHost;
let workspace: WorkspaceHandle<HtmlViewWorkspace>;

function view(id: string, updatedAt: number, extra: Partial<HtmlViewEntry> = {}): HtmlViewEntry {
  return { id, title: `View ${id}`, source: 'inline', updatedAt, version: 1, ...extra };
}

function shown(entry: HtmlViewEntry, reveal = true): HtmlViewShown {
  return { type: 'html-view', ...entry, reveal };
}

const frame = () => workspace.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]');
const ref = <T extends HTMLElement>(name: string) => workspace.surface.root.querySelector<T>(`[data-ref="${name}"]`)!;
const hidden = (element: Element) => element.classList.contains('hidden');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** A message as the frame's bridge sends it, from `source`. */
function say(source: Window | null, data: unknown): void {
  window.dispatchEvent(new MessageEvent('message', { data, source }));
}

const loaded = { channel: FRAME_CHANNEL, version: 1, type: 'loaded' };
const error = (message: unknown) => ({ channel: FRAME_CHANNEL, version: 1, type: 'error', message });

beforeEach(() => {
  served = [];
  reports = [];
  opened = [];
  asked = [];
  again = [];
  refuseAgain = null;
  document.body.innerHTML = '';
  const container = document.createElement('div');
  const scene = document.createElement('div');
  container.appendChild(scene);
  document.body.appendChild(container);
  index = new ToolIndex();
  registry = new CommandRegistry({ index });
  host = new WorkspaceHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => 'part',
    projectKey: async () => '/ws',
    commands: registry,
  });
  const deps: HtmlViewWorkspaceDeps = {
    list: async () => served,
    report: async (id, report) => {
      reports.push({ id, report });
    },
    openSource: absPath => opened.push(absPath),
    // The server holds the page as a new view, under an id of its own.
    showAgain: async (request) => {
      again.push(request);
      if (refuseAgain !== null) {
        throw new Error(refuseAgain);
      }
      const entry = view(`again-${again.length}`, 100 + again.length, {
        title: request.title ?? 'Page',
        ...('path' in request ? { source: 'file' as const, path: request.path, absPath: `/ws/${request.path}` } : {}),
      });
      served = [entry, ...served];
      return entry;
    },
  };
  workspace = host.register(HTML_WORKSPACE, HtmlViewWorkspace.module(deps));
  HtmlViewWorkspace.registerQuickFind(registry, workspace);
});

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('HTML_WORKSPACE', () => {
  it('is the Page workspace of the split slot, for every scene, with Reload and Open source and nothing remembered', () => {
    expect(HTML_WORKSPACE).toMatchObject({ id: 'html-view', title: 'Page', slot: 'split', remember: false });
    expect(HTML_WORKSPACE.scenes).toBeUndefined();
    expect(HTML_WORKSPACE.commands!.map(command => command.id)).toEqual(['reload', 'open-source']);
  });
});

describe('HtmlViewWorkspace', () => {
  it('shows a view in a sandboxed frame of its own URL: scripts and forms, no same origin, no referrer, never srcdoc', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    expect(workspace.isOpen).toBe(true);
    const built = frame()!;
    expect(built.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(built.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(built.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(built.getAttribute('src')).toBe('api/html-view/a1/');
    expect(built.hasAttribute('srcdoc')).toBe(false);
    expect(ref('view-title').textContent).toBe('View a1');
  });

  it('takes a message only from its own frame\'s window, and only in the bridge\'s shapes', async () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1, { version: 3 })));
    const other = document.createElement('iframe');
    document.body.appendChild(other);
    // Another frame, the page itself, nobody: ignored however well formed.
    say(other.contentWindow, error('from another frame'));
    say(window, error('from the page'));
    say(null, error('from nobody'));
    // Its own frame, malformed: ignored.
    const own = frame()!.contentWindow;
    for (const data of [
      'loaded', null, [loaded], { type: 'loaded' }, { ...loaded, channel: 'other' }, { ...loaded, version: 2 },
      { channel: FRAME_CHANNEL, version: 1, type: 'error' }, error(42), { channel: FRAME_CHANNEL, version: 1, type: 'navigate', url: 'https://example.com' },
    ]) {
      say(own, data);
    }
    await settle();
    expect(reports).toEqual([]);
    expect(hidden(ref('errors'))).toBe(true);
    expect(FrameBridge.parse(error('x'.repeat(5000)))).toEqual({ type: 'error', message: 'x'.repeat(1000) });
  });

  it('reports loaded and error to the server in order, with the version it showed, and badges the errors as text', async () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1, { version: 2 })));
    const own = frame()!.contentWindow;
    say(own, error('<img src=x onerror="window.pwned=1">ReferenceError: chart is not defined (line 3)'));
    say(own, loaded);
    await settle();
    expect(reports).toEqual([
      { id: 'a1', report: { version: 2, type: 'error', message: '<img src=x onerror="window.pwned=1">ReferenceError: chart is not defined (line 3)' } },
      { id: 'a1', report: { version: 2, type: 'loaded' } },
    ]);
    const badge = ref<HTMLButtonElement>('errors');
    expect(hidden(badge)).toBe(false);
    expect(badge.textContent).toBe('1 error');
    expect(badge.title).toContain('chart is not defined');
    badge.click();
    const list = ref('error-list');
    expect(hidden(list)).toBe(false);
    // Text, never markup.
    expect(list.querySelector('img')).toBeNull();
    expect(list.textContent).toContain('<img src=x');
    expect((window as any).pwned).toBeUndefined();
    // A new frame starts clean.
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="reload"]')!.click();
    expect(hidden(badge)).toBe(true);
  });

  it('lists the views newest first in a select when there is more than one, and shows the one picked', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    const select = ref<HTMLSelectElement>('views');
    expect(hidden(select)).toBe(true);
    HtmlViewWorkspace.receive(workspace, shown(view('b2', 2), false));
    HtmlViewWorkspace.receive(workspace, shown(view('c3', 3), false));
    expect(hidden(select)).toBe(false);
    expect([...select.options].map(option => [option.value, option.textContent])).toEqual([
      ['c3', 'View c3'], ['b2', 'View b2'], ['a1', 'View a1'],
    ]);
    // Added without reveal: the workspace stays on what it showed.
    expect(select.value).toBe('a1');
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
    select.value = 'b2';
    select.dispatchEvent(new Event('change'));
    expect(frame()!.getAttribute('src')).toBe('api/html-view/b2/');
    expect(workspace.instance.shownId).toBe('b2');
  });

  it('a view added with reveal: false opens nothing, and Quick Find\'s "Page" is offered and opens it', () => {
    const page = index.get('workspace:html-view')!;
    expect(page.label).toBe('Page');
    expect(page.isAvailable()).toBe(false);
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1), false));
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
    expect(page.isAvailable()).toBe(true);
    expect(index.search('page').map(match => match.tool.id)).toContain('workspace:html-view');
    page.run();
    expect(workspace.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 'a1' });
    expect(page.isAvailable()).toBe(false);
  });

  it('a second load of the same frame is the page leaving: the frame comes down, a notice and Reload stand in its place', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    const first = frame()!;
    first.dispatchEvent(new Event('load'));
    expect(hidden(ref('left'))).toBe(true);
    first.dispatchEvent(new Event('load'));
    expect(frame()).toBeNull();
    expect(hidden(ref('left'))).toBe(false);
    expect(ref('left').textContent).toContain('The page tried to leave');
    // What the gone frame says no longer counts.
    say(first.contentWindow, error('late'));
    ref<HTMLButtonElement>('notice-reload').click();
    const second = frame()!;
    expect(second).not.toBe(first);
    expect(hidden(ref('left'))).toBe(true);
    second.dispatchEvent(new Event('load'));
    expect(frame()).toBe(second);
  });

  it('holds the split slot: opening closes the flat pane, and the frame goes when the workspace closes', () => {
    const flat = host.register(FLAT, { mount: () => ({}) });
    flat.setOpen(true);
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    expect(flat.isOpen).toBe(false);
    expect(workspace.isOpen).toBe(true);
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
  });

  it('offers Open source for a file view only, and reloads a file view when its file changes', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    expect(registry.get('html-view.open-source')!.hidden).toBe(true);
    HtmlViewWorkspace.receive(workspace, shown(view('f1', 2, { source: 'file', path: 'r/report.html', absPath: '/ws/r/report.html' })));
    expect(registry.get('html-view.open-source')!.hidden).toBe(false);
    registry.get('html-view.open-source')!.run();
    expect(opened).toEqual(['/ws/r/report.html']);
    const before = frame()!;
    workspace.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r/other.html' });
    expect(frame()).toBe(before);
    workspace.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r/report.html' });
    expect(frame()).not.toBe(before);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/f1/');
  });

  it('a replaced view on screen loads again; a closed one gives way to the newest, and the last one closes the workspace', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    HtmlViewWorkspace.receive(workspace, shown(view('b2', 2)));
    const before = frame()!;
    HtmlViewWorkspace.receive(workspace, shown(view('b2', 3, { version: 2, title: 'Sweep' }), false));
    expect(frame()).not.toBe(before);
    expect(frame()!.title).toBe('Sweep');
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 'b2' });
    expect(workspace.instance.shownId).toBe('a1');
    expect(workspace.isOpen).toBe(true);
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 'a1' });
    expect(workspace.isOpen).toBe(false);
  });

  it('never takes the keyboard when a view arriving opens it', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    expect(document.activeElement).toBe(input);
    // The page moves focus into its frame as it loads: it goes back.
    frame()!.focus();
    frame()!.dispatchEvent(new Event('load'));
    expect(document.activeElement).toBe(input);
  });

  it('a file view reloaded because its file changed leaves the keyboard in the editor', () => {
    HtmlViewWorkspace.receive(workspace, shown(view('f1', 1, { source: 'file', absPath: '/ws/report.html' })));
    frame()!.dispatchEvent(new Event('load'));
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    editor.focus();
    workspace.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/report.html' });
    frame()!.focus();
    expect(document.activeElement).toBe(editor);
    // The user's own Reload is theirs: the page may take focus then.
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="reload"]')!.click();
    frame()!.focus();
    expect(document.activeElement).toBe(frame());
  });

  it('lists only the pages agents showed: a file tab\'s view is never offered, opened or closed here', async () => {
    const tabView = view('t1', 5, { source: 'file', absPath: '/ws/a.html', tab: true });
    // Even announced with reveal.
    HtmlViewWorkspace.receive(workspace, shown(tabView, true));
    expect(workspace.isOpen).toBe(false);
    expect(workspace.instance.hasViews).toBe(false);
    expect(index.get('workspace:html-view')!.isAvailable()).toBe(false);
    served = [tabView, view('a1', 1)];
    await workspace.instance.refresh();
    expect(workspace.instance.hasViews).toBe(true);
    workspace.open();
    expect(workspace.instance.shownId).toBe('a1');
    expect(hidden(ref('views'))).toBe(true);
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 't1' });
    expect(workspace.isOpen).toBe(true);
    expect(workspace.instance.shownId).toBe('a1');
  });

  // WP 5.9: the Page workspace is a split workspace like the others, belonging to the model it was opened beside.
  it('belongs to the model it was opened beside: another model takes it, its page off screen; its model back brings the page back, quietly', () => {
    const render = (filePath: string) => host.handleSceneRendered({ rows: [], filePath, complete: true });
    const input = document.createElement('input');
    document.body.appendChild(input);
    render('/ws/a.part.js');
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    expect(workspace.isOpen).toBe(true);
    render('/ws/b.part.js');
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
    // A page shown meanwhile without reveal is listed, and opens nothing here.
    HtmlViewWorkspace.receive(workspace, shown(view('b2', 2), false));
    expect(workspace.isOpen).toBe(false);
    input.focus();
    render('/ws/a.part.js');
    expect(workspace.isOpen).toBe(true);
    expect(workspace.instance.shownId).toBe('a1');
    frame()!.focus();
    frame()!.dispatchEvent(new Event('load'));
    expect(document.activeElement).toBe(input);
    // Opened from Quick Find on B, on the page it showed last: back on B, that page again, quietly too.
    render('/ws/b.part.js');
    index.get('workspace:html-view')!.run();
    expect(workspace.instance.shownId).toBe('a1');
    render('/ws/c.part.js');
    input.focus();
    render('/ws/b.part.js');
    expect(workspace.isOpen).toBe(true);
    frame()!.focus();
    frame()!.dispatchEvent(new Event('load'));
    expect(document.activeElement).toBe(input);
    // Its page closed while it was away: it comes back on the newest left.
    render('/ws/c.part.js');
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 'a1' });
    render('/ws/a.part.js');
    expect(workspace.isOpen).toBe(true);
    expect(workspace.instance.shownId).toBe('b2');
    expect(frame()!.getAttribute('src')).toBe('api/html-view/b2/');
  });

  it('a chat card brings its page back: the page the server holds as it is, quietly, without asking the server for anything', async () => {
    served = [view('a1', 1)];
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(workspace.isOpen).toBe(false);
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>', title: 'BOM' });
    expect(workspace.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
    expect(again).toEqual([]);
    // The user asked from the chat: the page does not take the keyboard as it loads.
    frame()!.focus();
    frame()!.dispatchEvent(new Event('load'));
    expect(document.activeElement).toBe(input);
    // Of several pages, the card's own; one already on screen stays as it is.
    HtmlViewWorkspace.receive(workspace, shown(view('b2', 2)));
    expect(workspace.instance.shownId).toBe('b2');
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>' });
    expect(workspace.instance.shownId).toBe('a1');
    const before = frame()!;
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>' });
    expect(frame()).toBe(before);
    expect(again).toEqual([]);
  });

  it('a page the server let go is shown again from what its card kept, without reveal, and once however often it is asked for', async () => {
    HtmlViewWorkspace.receive(workspace, shown(view('a1', 1)));
    HtmlViewWorkspace.receive(workspace, { type: 'html-view-closed', id: 'a1' });
    expect(workspace.isOpen).toBe(false);
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>', title: 'BOM' });
    expect(again).toEqual([{ html: '<p>BOM</p>', title: 'BOM', reveal: false }]);
    expect(workspace.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/again-1/');
    expect(frame()!.title).toBe('BOM');
    expect(workspace.instance.hasViews).toBe(true);
    // The server's own announcement of it, after the answer, changes nothing.
    const before = frame()!;
    HtmlViewWorkspace.receive(workspace, shown(served[0], false));
    expect(frame()).toBe(before);
    // Closed and asked for again: the view it was shown again under, not one more.
    workspace.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>', title: 'BOM' });
    expect(again).toHaveLength(1);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/again-1/');
    // Another card's page is its own, a file by its path; a card with no id left is shown from its page too.
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-2', id: 'gone', path: 'reports/sweep.html' });
    expect(again[1]).toEqual({ path: 'reports/sweep.html', reveal: false });
    expect(frame()!.getAttribute('src')).toBe('api/html-view/again-2/');
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-3', id: null, html: '<p>Cut list</p>', title: '  ' });
    expect(again[2]).toEqual({ html: '<p>Cut list</p>', reveal: false });
    expect(workspace.instance.shownId).toBe('again-3');
  });

  it('reads the server\'s views before showing a page again: one it holds that this page missed is opened, not doubled', async () => {
    served = [view('a1', 1)];
    expect(workspace.instance.hasViews).toBe(false);
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'a1', html: '<p>BOM</p>' });
    expect(again).toEqual([]);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
  });

  it('a page that cannot be shown again says why and opens nothing', async () => {
    refuseAgain = 'reports/sweep.html is not in the project.';
    await expect(HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'gone', path: 'reports/sweep.html' }))
      .rejects.toThrow('reports/sweep.html is not in the project.');
    // A card that kept neither an id the server holds nor the page.
    await expect(HtmlViewWorkspace.reopen(workspace, { key: 'card-2', id: 'gone' })).rejects.toThrow('no longer kept');
    expect(again).toHaveLength(1);
    expect(workspace.isOpen).toBe(false);
    expect(frame()).toBeNull();
    // Refused once is not refused for good.
    refuseAgain = null;
    await HtmlViewWorkspace.reopen(workspace, { key: 'card-1', id: 'gone', path: 'reports/sweep.html' });
    expect(workspace.instance.shownId).toBe('again-2');
  });

  it('reads the server\'s views again on connect: a view the server lost closes the workspace', async () => {
    served = [view('a1', 1)];
    await workspace.instance.refresh();
    expect(workspace.instance.hasViews).toBe(true);
    expect(workspace.isOpen).toBe(false);
    workspace.open();
    expect(workspace.instance.shownId).toBe('a1');
    served = [];
    await workspace.instance.refresh();
    expect(workspace.instance.hasViews).toBe(false);
    expect(workspace.isOpen).toBe(false);
  });
});

// Project `.html` / `.htm` files (WP H.3, plan 2.10): the `html` file kind
// names the tab's page, a workspace of the full slot, so the file's tab opens it
// through the host's `openForDocument`, as main.ts's `onOpenDocument` does,
// and the page has the server show the file as the tab's view.
describe('HtmlPageWorkspace: an .html file\'s tab', () => {
  /** The core kind of an HTML page, as the editor knows it before asking the server. */
  const HTML_KIND = FileKinds.of('/ws/r/report.html')!;
  let page: WorkspaceHandle<HtmlPageWorkspace>;

  beforeEach(() => {
    page = host.register(HTML_PAGE_WORKSPACE, HtmlPageWorkspace.module({
      list: async () => served,
      report: async (id, report) => {
        reports.push({ id, report });
      },
      showFile: request => new Promise((answer, refuse) => {
        asked.push({ request, answer, refuse });
      }),
    }));
  });

  /** A file tab's view as the server answers one. */
  function fileView(id: string, absPath: string, extra: Partial<HtmlViewEntry> = {}): HtmlViewEntry {
    return view(id, 10, { source: 'file', absPath, path: absPath.replace(/^\/ws\//, ''), title: absPath.split('/').pop(), tab: true, ...extra });
  }

  const pageFrame = () => page.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]');
  const pageRef = <T extends HTMLElement>(name: string) => page.surface.root.querySelector<T>(`[data-ref="${name}"]`)!;
  const ask = (path: string): HtmlViewFileRequest => ({ path, tab: true, reveal: false });

  it('is the page kind of the editor: .html and .htm, a document whose workspace is the tab\'s page in the full slot, with Reload and no Open source or close', () => {
    expect(HTML_PAGE_WORKSPACE).toMatchObject({ id: 'html-page', slot: 'full', remember: false });
    expect(HTML_PAGE_WORKSPACE.commands!.map(command => command.id)).toEqual(['reload']);
    expect(HTML_KIND).toMatchObject({ id: 'html', role: 'document', workspace: HTML_PAGE_WORKSPACE.id, subject: 'none', template: false });
    expect(FileKinds.documentOf('/ws/old.htm')).toBe(HTML_KIND);
    expect(FileKinds.documentOf('/ws/REPORT.HTML')).toBeNull();
    expect(page.surface.root.querySelector('[data-ref="reload"]')).not.toBeNull();
    expect(page.surface.root.querySelector('[data-ref="open-source"], [data-ref="close"]')).toBeNull();
  });

  it('a file\'s tab shows its page in the model\'s place: "Opening…", the tab\'s view asked for without reveal, then a sandboxed frame; the Page workspace beside the model untouched', async () => {
    expect(host.openForDocument(HTML_KIND, '/ws/r/report.html')).toBe(true);
    expect(page.isOpen).toBe(true);
    expect(workspace.isOpen).toBe(false);
    expect(pageFrame()).toBeNull();
    expect(hidden(pageRef('empty'))).toBe(false);
    expect(pageRef('empty').textContent).toBe('Opening report.html…');
    expect(asked.map(entry => entry.request)).toEqual([ask('/ws/r/report.html')]);
    asked[0].answer(fileView('f1', '/ws/r/report.html'));
    await settle();
    const built = pageFrame()!;
    expect(built.getAttribute('src')).toBe('api/html-view/f1/');
    expect(built.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(built.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(hidden(pageRef('empty'))).toBe(true);
    expect(pageRef('view-title').textContent).toBe('report.html');
    // The server's broadcast of that show: the frame stays, and the Page workspace neither lists it nor opens.
    HtmlPageWorkspace.receive(page, shown(fileView('f1', '/ws/r/report.html'), false));
    HtmlViewWorkspace.receive(workspace, shown(fileView('f1', '/ws/r/report.html'), false));
    expect(pageFrame()).toBe(built);
    expect(workspace.isOpen).toBe(false);
    expect(workspace.instance.hasViews).toBe(false);
    expect(index.get('workspace:html-view')!.isAvailable()).toBe(false);
    // What the frame says goes to the server as the Page workspace's does, the badge with it.
    say(built.contentWindow, error('boom'));
    say(built.contentWindow, loaded);
    await settle();
    expect(reports).toEqual([
      { id: 'f1', report: { version: 1, type: 'error', message: 'boom' } },
      { id: 'f1', report: { version: 1, type: 'loaded' } },
    ]);
    expect(pageRef('errors').textContent).toBe('1 error');
    // Its tab clicked again: nothing asked, the frame stays.
    host.openForDocument(HTML_KIND, '/ws/r/report.html');
    expect(asked).toHaveLength(1);
    expect(pageFrame()).toBe(built);
    // Another tab: the page goes.
    host.leaveDocument();
    expect(page.isOpen).toBe(false);
    expect(pageFrame()).toBeNull();
  });

  it('coming back asks for the tab\'s view again, which the server keeps one of per file; from one file\'s tab to the next the page turns without closing', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    host.leaveDocument();
    host.openForDocument(HTML_KIND, '/ws/a.html');
    expect(asked[1].request).toEqual(ask('/ws/a.html'));
    asked[1].answer(fileView('fa', '/ws/a.html', { version: 2 }));
    await settle();
    expect(page.instance.shownId).toBe('fa');
    expect(pageFrame()!.getAttribute('src')).toBe('api/html-view/fa/');
    host.openForDocument(HTML_KIND, '/ws/b.htm');
    expect(page.isOpen).toBe(true);
    expect(pageFrame()).toBeNull();
    expect(pageRef('empty').textContent).toBe('Opening b.htm…');
    asked[2].answer(fileView('fb', '/ws/b.htm'));
    await settle();
    expect(page.instance.shownId).toBe('fb');
    // A tab shows its own file: no select of views.
    expect(hidden(pageRef('views'))).toBe(true);
  });

  it('a file left before the server answers is not shown, nor one passed over; a refusal is said as text, and the file appearing or Reload asks again', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    host.leaveDocument();
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    expect(page.isOpen).toBe(false);
    expect(pageFrame()).toBeNull();
    host.openForDocument(HTML_KIND, '/ws/b.html');
    host.openForDocument(HTML_KIND, '/ws/c.html');
    asked[1].answer(fileView('fb', '/ws/b.html'));
    await settle();
    expect(pageFrame()).toBeNull();
    expect(pageRef('empty').textContent).toBe('Opening c.html…');
    asked[2].refuse(new Error('<b>c.html</b> does not exist.'));
    await settle();
    expect(pageFrame()).toBeNull();
    expect(pageRef('empty').textContent).toBe('c.html could not be shown: <b>c.html</b> does not exist.');
    expect(pageRef('empty').querySelector('b')).toBeNull();
    page.instance.handleFileEvent({ type: 'file-added', absPath: '/ws/c.html' });
    expect(asked[3].request).toEqual(ask('/ws/c.html'));
    asked[3].refuse(new Error('Still missing.'));
    await settle();
    page.surface.root.querySelector<HTMLButtonElement>('[data-ref="reload"]')!.click();
    expect(asked[4].request).toEqual(ask('/ws/c.html'));
  });

  it('loads again when its file changes on disk, by the path its tab names it by or the server\'s, leaving the keyboard where it is', async () => {
    host.openForDocument(HTML_KIND, '/ws/r.html');
    asked[0].answer(fileView('fr', '/real/ws/r.html'));
    await settle();
    pageFrame()!.dispatchEvent(new Event('load'));
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    editor.focus();
    const before = pageFrame()!;
    page.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/other.html' });
    expect(pageFrame()).toBe(before);
    page.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r.html' });
    expect(pageFrame()).not.toBe(before);
    expect(pageFrame()!.getAttribute('src')).toBe('api/html-view/fr/');
    pageFrame()!.focus();
    expect(document.activeElement).toBe(editor);
    const second = pageFrame()!;
    page.instance.handleFileEvent({ type: 'file-changed', absPath: '/real/ws/r.html' });
    expect(pageFrame()).not.toBe(second);
    // A reload is no new ask.
    expect(asked).toHaveLength(1);
  });

  it('its view replaced elsewhere loads again; its view gone (an agent closing it, a restart) is asked for again; an agent\'s page changes nothing here', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    const before = pageFrame()!;
    // Another window opening the same file's tab replaced the view.
    HtmlPageWorkspace.receive(page, shown(fileView('fa', '/ws/a.html', { version: 2 }), false));
    expect(pageFrame()).not.toBe(before);
    const now = pageFrame()!;
    HtmlPageWorkspace.receive(page, shown(view('bom', 20)));
    HtmlPageWorkspace.receive(page, { type: 'html-view-closed', id: 'bom' });
    expect(pageFrame()).toBe(now);
    expect(asked).toHaveLength(1);
    HtmlPageWorkspace.receive(page, { type: 'html-view-closed', id: 'fa' });
    expect(asked[1].request).toEqual(ask('/ws/a.html'));
    asked[1].answer(fileView('fa2', '/ws/a.html'));
    await settle();
    expect(page.instance.shownId).toBe('fa2');
    // The server restarted: the page connecting finds the view gone, and asks again.
    served = [];
    await page.instance.refresh();
    expect(asked[2].request).toEqual(ask('/ws/a.html'));
    asked[2].answer(fileView('fa3', '/ws/a.html'));
    await settle();
    // Still held, a newer version: loaded again, nothing asked.
    served = [fileView('fa3', '/ws/a.html', { version: 2 })];
    const shownBefore = pageFrame()!;
    await page.instance.refresh();
    expect(pageFrame()).not.toBe(shownBefore);
    expect(asked).toHaveLength(3);
    // Left: a view that goes is asked for no more.
    host.leaveDocument();
    HtmlPageWorkspace.receive(page, { type: 'html-view-closed', id: 'fa3' });
    expect(asked).toHaveLength(3);
  });

  it('the split slot is left as it is: the flat pane stays beside the page, an agent\'s page shown meanwhile opens beside it, and leaving the tab leaves that open', async () => {
    const flat = host.register(FLAT, { mount: () => ({}) });
    flat.setOpen(true);
    host.openForDocument(HTML_KIND, '/ws/a.html');
    expect(flat.isOpen).toBe(true);
    expect(page.isOpen).toBe(true);
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    HtmlViewWorkspace.receive(workspace, shown(view('bom', 20, { title: 'Bill of materials' })));
    expect(workspace.isOpen).toBe(true);
    expect(flat.isOpen).toBe(false);
    expect(page.isOpen).toBe(true);
    expect(workspace.instance.shownId).toBe('bom');
    host.leaveDocument();
    expect(page.isOpen).toBe(false);
    expect(workspace.isOpen).toBe(true);
    expect(workspace.instance.shownId).toBe('bom');
  });
});
