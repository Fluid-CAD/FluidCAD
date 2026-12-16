// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolIndex } from '../src/ui/quick-find/tool-index';
import { CommandRegistry } from '../src/workspace/commands';
import { FrameBridge, FRAME_CHANNEL } from '../src/workspace/frame-bridge';
import { FileKinds } from '../src/editor/file-kinds';
import {
  HTML_PANEL, HtmlViewPanel, type HtmlViewEntry, type HtmlViewFileRequest, type HtmlViewPanelDeps, type HtmlViewReport, type HtmlViewShown,
} from '../src/workspace/html-view-panel';
import type { PanelHandle, PanelSpec } from '../src/workspace/panel';
import { PanelHost } from '../src/workspace/panel-host';

// The Page panel (docs/workspace-panels-plan.md, 2.9, WP H.1): an HTML view
// beside the model in a sandboxed frame of its own, what the frame says
// coming in by the frame bridge alone. The panel runs on a real panel host
// with the page's commands and a Quick Find index of its own; the server is
// a fake that lists views and records reports.

beforeAll(() => {
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

/** Another panel of the split slot: the flat pattern pane's place. */
const FLAT: PanelSpec = { id: 'flat-pattern', title: 'Flat pattern', slot: 'split', remember: false };

let served: HtmlViewEntry[];
let reports: { id: string; report: HtmlViewReport }[];
let opened: string[];
/** What the panel asked the server to show a file with, and the answer each ask waits on. */
let asked: { request: HtmlViewFileRequest; answer: (view: HtmlViewEntry) => void; refuse: (err: Error) => void }[];
let index: ToolIndex;
let registry: CommandRegistry;
let host: PanelHost;
let panel: PanelHandle<HtmlViewPanel>;

function view(id: string, updatedAt: number, extra: Partial<HtmlViewEntry> = {}): HtmlViewEntry {
  return { id, title: `View ${id}`, source: 'inline', updatedAt, version: 1, ...extra };
}

function shown(entry: HtmlViewEntry, reveal = true): HtmlViewShown {
  return { type: 'html-view', ...entry, reveal };
}

const frame = () => panel.surface.root.querySelector<HTMLIFrameElement>('[data-ref="frame"]');
const ref = <T extends HTMLElement>(name: string) => panel.surface.root.querySelector<T>(`[data-ref="${name}"]`)!;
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
  document.body.innerHTML = '';
  const container = document.createElement('div');
  const scene = document.createElement('div');
  container.appendChild(scene);
  document.body.appendChild(container);
  index = new ToolIndex();
  registry = new CommandRegistry({ index });
  host = new PanelHost({
    container,
    scene,
    highlight: { draw: () => {} },
    sceneKind: () => 'part',
    workspaceKey: async () => '/ws',
    commands: registry,
  });
  const deps: HtmlViewPanelDeps = {
    list: async () => served,
    report: async (id, report) => {
      reports.push({ id, report });
    },
    openSource: absPath => opened.push(absPath),
    showFile: request => new Promise((answer, refuse) => {
      asked.push({ request, answer, refuse });
    }),
  };
  panel = host.register(HTML_PANEL, HtmlViewPanel.module(deps));
  HtmlViewPanel.registerQuickFind(registry, panel);
});

afterEach(() => {
  document.body.innerHTML = '';
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('HTML_PANEL', () => {
  it('is the Page panel of the split slot, for every scene, with Reload and Open source and nothing remembered', () => {
    expect(HTML_PANEL).toMatchObject({ id: 'html-view', title: 'Page', slot: 'split', remember: false });
    expect(HTML_PANEL.scenes).toBeUndefined();
    expect(HTML_PANEL.commands!.map(command => command.id)).toEqual(['reload', 'open-source']);
  });
});

describe('HtmlViewPanel', () => {
  it('shows a view in a sandboxed frame of its own URL: scripts and forms, no same origin, no referrer, never srcdoc', () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    expect(panel.isOpen).toBe(true);
    const built = frame()!;
    expect(built.getAttribute('sandbox')).toBe('allow-scripts allow-forms');
    expect(built.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(built.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(built.getAttribute('src')).toBe('api/html-view/a1/');
    expect(built.hasAttribute('srcdoc')).toBe(false);
    expect(ref('view-title').textContent).toBe('View a1');
  });

  it('takes a message only from its own frame\'s window, and only in the bridge\'s shapes', async () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1, { version: 3 })));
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
    HtmlViewPanel.receive(panel, shown(view('a1', 1, { version: 2 })));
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
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="reload"]')!.click();
    expect(hidden(badge)).toBe(true);
  });

  it('lists the views newest first in a select when there is more than one, and shows the one picked', () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    const select = ref<HTMLSelectElement>('views');
    expect(hidden(select)).toBe(true);
    HtmlViewPanel.receive(panel, shown(view('b2', 2), false));
    HtmlViewPanel.receive(panel, shown(view('c3', 3), false));
    expect(hidden(select)).toBe(false);
    expect([...select.options].map(option => [option.value, option.textContent])).toEqual([
      ['c3', 'View c3'], ['b2', 'View b2'], ['a1', 'View a1'],
    ]);
    // Added without reveal: the panel stays on what it showed.
    expect(select.value).toBe('a1');
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
    select.value = 'b2';
    select.dispatchEvent(new Event('change'));
    expect(frame()!.getAttribute('src')).toBe('api/html-view/b2/');
    expect(panel.instance.shownId).toBe('b2');
  });

  it('a view added with reveal: false opens nothing, and Quick Find\'s "Page" is offered and opens it', () => {
    const page = index.get('workspace:html-view')!;
    expect(page.label).toBe('Page');
    expect(page.isAvailable()).toBe(false);
    HtmlViewPanel.receive(panel, shown(view('a1', 1), false));
    expect(panel.isOpen).toBe(false);
    expect(frame()).toBeNull();
    expect(page.isAvailable()).toBe(true);
    expect(index.search('page').map(match => match.tool.id)).toContain('workspace:html-view');
    page.run();
    expect(panel.isOpen).toBe(true);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/a1/');
    HtmlViewPanel.receive(panel, { type: 'html-view-closed', id: 'a1' });
    expect(page.isAvailable()).toBe(false);
  });

  it('a second load of the same frame is the page leaving: the frame comes down, a notice and Reload stand in its place', () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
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

  it('holds the split slot: opening closes the flat pane, and the frame goes when the panel closes', () => {
    const flat = host.register(FLAT, { mount: () => ({}) });
    flat.setOpen(true);
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    expect(flat.isOpen).toBe(false);
    expect(panel.isOpen).toBe(true);
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(panel.isOpen).toBe(false);
    expect(frame()).toBeNull();
  });

  it('offers Open source for a file view only, and reloads a file view when its file changes', () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    expect(registry.get('html-view.open-source')!.hidden).toBe(true);
    HtmlViewPanel.receive(panel, shown(view('f1', 2, { source: 'file', path: 'r/report.html', absPath: '/ws/r/report.html' })));
    expect(registry.get('html-view.open-source')!.hidden).toBe(false);
    registry.get('html-view.open-source')!.run();
    expect(opened).toEqual(['/ws/r/report.html']);
    const before = frame()!;
    panel.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r/other.html' });
    expect(frame()).toBe(before);
    panel.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r/report.html' });
    expect(frame()).not.toBe(before);
    expect(frame()!.getAttribute('src')).toBe('api/html-view/f1/');
  });

  it('a replaced view on screen loads again; a closed one gives way to the newest, and the last one closes the panel', () => {
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    HtmlViewPanel.receive(panel, shown(view('b2', 2)));
    const before = frame()!;
    HtmlViewPanel.receive(panel, shown(view('b2', 3, { version: 2, title: 'Sweep' }), false));
    expect(frame()).not.toBe(before);
    expect(frame()!.title).toBe('Sweep');
    HtmlViewPanel.receive(panel, { type: 'html-view-closed', id: 'b2' });
    expect(panel.instance.shownId).toBe('a1');
    expect(panel.isOpen).toBe(true);
    HtmlViewPanel.receive(panel, { type: 'html-view-closed', id: 'a1' });
    expect(panel.isOpen).toBe(false);
  });

  it('never takes the keyboard when a view arriving opens it', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    HtmlViewPanel.receive(panel, shown(view('a1', 1)));
    expect(document.activeElement).toBe(input);
    // The page moves focus into its frame as it loads: it goes back.
    frame()!.focus();
    frame()!.dispatchEvent(new Event('load'));
    expect(document.activeElement).toBe(input);
  });

  it('a file view reloaded because its file changed leaves the keyboard in the editor', () => {
    HtmlViewPanel.receive(panel, shown(view('f1', 1, { source: 'file', absPath: '/ws/report.html' })));
    frame()!.dispatchEvent(new Event('load'));
    const editor = document.createElement('textarea');
    document.body.appendChild(editor);
    editor.focus();
    panel.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/report.html' });
    frame()!.focus();
    expect(document.activeElement).toBe(editor);
    // The user's own Reload is theirs: the page may take focus then.
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="reload"]')!.click();
    frame()!.focus();
    expect(document.activeElement).toBe(frame());
  });

  it('reads the server\'s views again on connect: a view the server lost closes the panel', async () => {
    served = [view('a1', 1)];
    await panel.instance.refresh();
    expect(panel.instance.hasViews).toBe(true);
    expect(panel.isOpen).toBe(false);
    panel.open();
    expect(panel.instance.shownId).toBe('a1');
    served = [];
    await panel.instance.refresh();
    expect(panel.instance.hasViews).toBe(false);
    expect(panel.isOpen).toBe(false);
  });
});

// Workspace `.html` / `.htm` files (WP H.3): the `html` file kind names the
// Page panel, so the file's tab opens it through the host's
// `openForDocument`, as main.ts's `onOpenDocument` does, and the panel has the
// server show the file.
describe('HtmlViewPanel opening a workspace file', () => {
  /** The core kind of an HTML page, as the editor knows it before asking the server. */
  const HTML_KIND = FileKinds.of('/ws/r/report.html')!;

  /** A file view as the server answers one. */
  function fileView(id: string, absPath: string, extra: Partial<HtmlViewEntry> = {}): HtmlViewEntry {
    return view(id, 10, { source: 'file', absPath, path: absPath.replace(/^\/ws\//, ''), title: absPath.split('/').pop(), ...extra });
  }

  const openSource = () => registry.get('html-view.open-source')!;

  it('is the page kind of the editor: .html and .htm, a document whose panel is the Page panel', () => {
    expect(HTML_KIND).toMatchObject({ id: 'html', role: 'document', panel: HTML_PANEL.id, subject: 'none', template: false });
    expect(FileKinds.documentOf('/ws/old.htm')).toBe(HTML_KIND);
    expect(FileKinds.documentOf('/ws/REPORT.HTML')).toBeNull();
  });

  it('a file\'s tab opens the panel at once, asks the server to show the file without revealing it on other pages, and shows the view it answers', async () => {
    expect(host.openForDocument(HTML_KIND, '/ws/r/report.html')).toBe(true);
    expect(panel.isOpen).toBe(true);
    expect(frame()).toBeNull();
    expect(hidden(ref('empty'))).toBe(false);
    expect(ref('empty').textContent).toBe('Opening report.html…');
    expect(asked.map(ask => ask.request)).toEqual([{ path: '/ws/r/report.html', reveal: false }]);
    // Open source works before the page is there.
    expect(openSource().hidden).toBe(false);
    asked[0].answer(fileView('f1', '/ws/r/report.html'));
    await settle();
    expect(panel.instance.shownId).toBe('f1');
    expect(frame()!.getAttribute('src')).toBe('api/html-view/f1/');
    expect(hidden(ref('empty'))).toBe(true);
    expect(ref('view-title').textContent).toBe('report.html');
    // The server's broadcast of that same show lists it, and the frame stays.
    const before = frame()!;
    HtmlViewPanel.receive(panel, shown(fileView('f1', '/ws/r/report.html'), false));
    expect(frame()).toBe(before);
    // Saved, in the page's editor or anywhere: the watcher's file-changed loads it again.
    panel.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r/report.html' });
    expect(frame()).not.toBe(before);
    openSource().run();
    expect(opened).toEqual(['/ws/r/report.html']);
    // Its tab clicked again while it stays active: nothing new asked, the frame stays.
    const now = frame()!;
    host.openForDocument(HTML_KIND, '/ws/r/report.html');
    expect(asked).toHaveLength(1);
    expect(frame()).toBe(now);
    // Another tab: the panel the tab opened closes, and the page with it.
    host.leaveDocument();
    expect(panel.isOpen).toBe(false);
    expect(frame()).toBeNull();
  });

  it('a file opened again is shown under its view\'s id, replaced in place, not piled up; another file is another view; an agent\'s view of the file is reused', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    host.leaveDocument();
    host.openForDocument(HTML_KIND, '/ws/a.html');
    expect(asked[1].request).toEqual({ path: '/ws/a.html', id: 'fa', reveal: false });
    asked[1].answer(fileView('fa', '/ws/a.html', { version: 2 }));
    await settle();
    expect(panel.instance.shownId).toBe('fa');
    expect(hidden(ref('views'))).toBe(true);
    // From one file to the next.
    host.openForDocument(HTML_KIND, '/ws/b.htm');
    expect(asked[2].request).toEqual({ path: '/ws/b.htm', reveal: false });
    asked[2].answer(fileView('fb', '/ws/b.htm'));
    await settle();
    expect(panel.instance.shownId).toBe('fb');
    expect([...ref<HTMLSelectElement>('views').options].map(option => option.value).sort()).toEqual(['fa', 'fb']);
    // A file view an agent showed of a file is that file's view.
    HtmlViewPanel.receive(panel, shown(fileView('agent', '/ws/c.html'), false));
    host.openForDocument(HTML_KIND, '/ws/c.html');
    expect(asked[3].request).toEqual({ path: '/ws/c.html', id: 'agent', reveal: false });
  });

  it('a file left before the server answers is not shown, an answer for a file passed over is not shown, and a refusal is said as text', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    host.leaveDocument();
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    expect(panel.isOpen).toBe(false);
    expect(frame()).toBeNull();
    // Listed all the same: Quick Find's "Page" offers it.
    expect(panel.instance.hasViews).toBe(true);
    // From one file to the next before the first answer.
    host.openForDocument(HTML_KIND, '/ws/b.html');
    host.openForDocument(HTML_KIND, '/ws/c.html');
    asked[1].answer(fileView('fb', '/ws/b.html'));
    await settle();
    expect(frame()).toBeNull();
    expect(ref('empty').textContent).toBe('Opening c.html…');
    asked[2].refuse(new Error('<b>c.html</b> does not exist.'));
    await settle();
    expect(frame()).toBeNull();
    expect(ref('empty').textContent).toBe('c.html could not be shown: <b>c.html</b> does not exist.');
    expect(ref('empty').querySelector('b')).toBeNull();
    // Its code is still a click away.
    openSource().run();
    expect(opened).toEqual(['/ws/c.html']);
  });

  it('goes by the path the tab names the file by, when the server resolves it elsewhere (a workspace reached through a link)', async () => {
    host.openForDocument(HTML_KIND, '/ws/r.html');
    asked[0].answer(fileView('fr', '/real/ws/r.html'));
    await settle();
    const before = frame()!;
    panel.instance.handleFileEvent({ type: 'file-changed', absPath: '/ws/r.html' });
    expect(frame()).not.toBe(before);
    openSource().run();
    expect(opened).toEqual(['/ws/r.html']);
    host.leaveDocument();
    host.openForDocument(HTML_KIND, '/ws/r.html');
    expect(asked[1].request).toEqual({ path: '/ws/r.html', id: 'fr', reveal: false });
  });

  it('a file\'s view the server lost by restarting is shown again when the page connects, where an agent\'s page lost so closes the panel as before', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    served = [];
    await panel.instance.refresh();
    expect(panel.isOpen).toBe(true);
    expect(asked[1].request).toEqual({ path: '/ws/a.html', reveal: false });
    asked[1].answer(fileView('fa2', '/ws/a.html'));
    await settle();
    expect(panel.instance.shownId).toBe('fa2');
    expect(frame()!.getAttribute('src')).toBe('api/html-view/fa2/');
    // Still the file's: leaving it closes the panel.
    host.leaveDocument();
    expect(panel.isOpen).toBe(false);
    HtmlViewPanel.receive(panel, shown(view('bom', 30)));
    await panel.instance.refresh();
    expect(panel.isOpen).toBe(false);
    expect(asked).toHaveLength(2);
  });

  it('takes the split slot from the flat pane for as long as the file is active, and the user\'s close holds until the file is opened again', async () => {
    const flat = host.register(FLAT, { mount: () => ({}) });
    flat.setOpen(true);
    host.openForDocument(HTML_KIND, '/ws/a.html');
    expect(flat.isOpen).toBe(false);
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    host.leaveDocument();
    expect(panel.isOpen).toBe(false);
    expect(flat.isOpen).toBe(true);
    host.openForDocument(HTML_KIND, '/ws/a.html');
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    expect(panel.isOpen).toBe(false);
    host.openForDocument(HTML_KIND, '/ws/a.html');
    expect(panel.isOpen).toBe(false);
    // A late answer for the file closed meanwhile opens nothing.
    asked[1].answer(fileView('fa', '/ws/a.html', { version: 2 }));
    await settle();
    expect(panel.isOpen).toBe(false);
  });

  it('an agent\'s page shown while a file holds the panel makes the panel the user\'s: leaving the file leaves the agent\'s page open', async () => {
    host.openForDocument(HTML_KIND, '/ws/a.html');
    asked[0].answer(fileView('fa', '/ws/a.html'));
    await settle();
    HtmlViewPanel.receive(panel, shown(view('bom', 20, { title: 'Bill of materials' })));
    expect(panel.instance.shownId).toBe('bom');
    host.leaveDocument();
    expect(panel.isOpen).toBe(true);
    expect(panel.instance.shownId).toBe('bom');
    // Closed by hand, then opened by a file again: the file's, which leaving it closes.
    panel.surface.root.querySelector<HTMLButtonElement>('[data-ref="close"]')!.click();
    host.openForDocument(HTML_KIND, '/ws/b.html');
    expect(panel.isOpen).toBe(true);
    asked[1].answer(fileView('fb', '/ws/b.html'));
    await settle();
    expect(panel.instance.shownId).toBe('fb');
    host.leaveDocument();
    expect(panel.isOpen).toBe(false);
  });
});
