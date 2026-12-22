// @vitest-environment jsdom
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HtmlDocuments } from '../src/html-view/html-document.ts';

// The workspace client (docs/workspace-panels-plan.md, 2.11, WP 5.3a): the script
// the server puts in a package workspace's page, which gives the page
// `window.fluidcad.workspace`. It is run here as it is served — on one line — in
// the window of a real frame, whose parent is this test's page: what the
// client posts lands on a spy of the parent's postMessage, and the host's
// side is played by messages dispatched on the frame's window.

const CHANNEL = 'fluidcad-frame';
const source = HtmlDocuments.workspaceClientScript();

type Workspace = {
  ready: Promise<any>;
  request(method: string, params?: unknown): Promise<any>;
  on(name: string, listener: (data: any) => void): () => void;
  close(): Promise<any>;
  state: { get(key: string, fallback?: unknown): any; set(key: string, value: unknown): Promise<any> };
  files: {
    list(scope: string, dir?: string): Promise<any>;
    read(scope: string, path: string, options?: { as?: string }): Promise<any>;
    write(scope: string, path: string, content: unknown): Promise<any>;
    delete(scope: string, path: string): Promise<any>;
    url(scope: string, path: string): Promise<any>;
  };
  session: { get(key: string, fallback?: unknown): any; set(key: string, value: unknown): Promise<any> };
  command(id: string): { set(look: { pressed?: boolean; hidden?: boolean }): Promise<any> };
  outputs: { open(id: unknown, options?: unknown): Promise<any> };
  files: { save(options: unknown): Promise<any> };
  clipboard: { write(text: unknown): Promise<any> };
  print(options: unknown): Promise<any>;
  document: { read(): Promise<{ text: string }>; write(text: string): Promise<any> };
  documents: { create(options: unknown): Promise<any> };
  parts: { pick(options?: unknown): Promise<any>; describe(part: unknown): Promise<any>; picked(): Promise<any>; forget(parts?: unknown): Promise<any> };
  model: { open(part: unknown): Promise<any>; screenshot(options?: unknown): Promise<any>; parameters(options?: unknown): Promise<any>; build(options?: unknown): Promise<any> };
  theme: any;
  layout: any;
};

let frame: HTMLIFrameElement;
let page: Window & { fluidcad?: { workspace: Workspace } };
/** The frame's parent, as the frame's window names it: the host. */
let host: Window;
/** What the client posted to its parent, in order. */
let posted: any[];

/** Run the client in `inWindow`, as a script of that window's document would. */
function run(inWindow: Window): void {
  new Function('window', 'document', source)(inWindow, inWindow.document);
}

/** A message to the page, from `from` (default its parent: the host). */
function tell(data: unknown, from: unknown = host): void {
  page.dispatchEvent(new MessageEvent('message', { data, source: from as Window }));
}

const envelope = (fields: object) => ({ channel: CHANNEL, version: 1, ...fields });

const THEME = { name: 'fluidcad-light', scheme: 'light', vars: { '--color-base-100': '#fafafa', '--color-primary': '#0969da' } };

function init(extra: object = {}): object {
  return envelope({
    type: 'init', api: 1, token: 'tok-1', workspace: { id: '@acme/nest:sheets', title: 'Sheets' }, permissions: [],
    theme: THEME, layout: { stacked: true }, state: { fold: true }, sessionValues: { zoom: 2 }, show: { args: { part: 'p1' } },
    ...extra,
  });
}

const requests = () => posted.filter(message => message.type === 'request');
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  posted = [];
  document.body.innerHTML = '';
  frame = document.createElement('iframe');
  document.body.appendChild(frame);
  page = frame.contentWindow as typeof page;
  host = page.parent;
  vi.spyOn(host, 'postMessage').mockImplementation(((data: unknown, target: unknown) => {
    posted.push({ ...(data as object), target });
  }) as typeof window.postMessage);
  run(page);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('workspace-client.js', () => {
  it('is read from workspace-client.js, on one line, parses, and cannot close the script element it is put in', () => {
    expect(source).toBe(HtmlDocuments.compact(fs.readFileSync(path.join(import.meta.dirname, '../src/html-view/workspace-client.js'), 'utf8')));
    expect(source).toBe(HtmlDocuments.script('workspace-client.js'));
    expect(source).not.toContain('\n');
    expect(source.toLowerCase()).not.toContain('</script');
    expect(source).not.toContain('<!--');
    expect(() => new Function(source)).not.toThrow();
  });

  it('posts hello first, to its parent with target *, before anything else', () => {
    expect(host === page).toBe(false);
    expect(posted).toEqual([{ channel: CHANNEL, version: 1, type: 'hello', api: 1, target: '*' }]);
    expect(typeof page.fluidcad!.workspace.request).toBe('function');
  });

  it('resolves ready on init, with what the host said, and holds the state, the session values, the theme and the layout', async () => {
    const workspace = page.fluidcad!.workspace;
    let ready: any = null;
    void workspace.ready.then((value) => {
      ready = value;
    });
    await settle();
    expect(ready).toBeNull();
    expect(workspace.state.get('fold', 'unset')).toBe('unset');
    tell(init());
    await settle();
    expect(ready).toEqual({
      api: 1, workspace: { id: '@acme/nest:sheets', title: 'Sheets' }, permissions: [],
      theme: THEME, layout: { stacked: true }, show: { args: { part: 'p1' } },
      // No scene:read: the host said nothing of the scene.
      scene: null,
    });
    expect(workspace.state.get('fold', false)).toBe(true);
    expect(workspace.state.get('other', 'fallback')).toBe('fallback');
    expect(workspace.session.get('zoom', 1)).toBe(2);
    expect(workspace.theme).toEqual(THEME);
    expect(workspace.layout).toEqual({ stacked: true });
  });

  it('hands on the last render init carries, for a workspace with scene:read', async () => {
    const scene = { filePath: 'parts/bracket.fluid.js', kind: 'part', facts: ['sheetMetal'], complete: true, activeRow: null, rows: [{ id: 'r1', type: 'extrude', name: 'Base', parentId: null }] };
    tell(init({ permissions: ['scene:read'], scene }));
    expect((await page.fluidcad!.workspace.ready).scene).toEqual(scene);
  });

  it('takes the first init only: a second cannot change the token', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    tell(init({ token: 'tok-2', state: { fold: false } }));
    void workspace.request('workspace.close').catch(() => undefined);
    await settle();
    expect(requests()[0].token).toBe('tok-1');
    expect(workspace.state.get('fold', null)).toBe(true);
  });

  it('sets the theme\'s variables and color-scheme on its root, on init and on every theme event', async () => {
    const root = page.document.documentElement;
    tell(init());
    expect(root.style.getPropertyValue('--color-base-100')).toBe('#fafafa');
    expect(root.style.getPropertyValue('--color-primary')).toBe('#0969da');
    expect(root.style.getPropertyValue('color-scheme')).toBe('light');
    const dark = { name: 'fluidcad-dark', scheme: 'dark', vars: { '--color-base-100': '#1e1e1e', color: 'red', '--color-primary': 7 } };
    const seen: any[] = [];
    page.fluidcad!.workspace.on('theme', theme => seen.push(theme));
    tell(envelope({ type: 'event', name: 'theme', data: dark }));
    expect(root.style.getPropertyValue('--color-base-100')).toBe('#1e1e1e');
    expect(root.style.getPropertyValue('color-scheme')).toBe('dark');
    // Only custom properties with a string value are set.
    expect(root.style.getPropertyValue('color')).toBe('');
    expect(root.style.getPropertyValue('--color-primary')).toBe('#0969da');
    expect(page.fluidcad!.workspace.theme).toEqual(dark);
    expect(seen).toEqual([dark]);
  });

  it('sends a request with a new id and the token, resolves it on its response and rejects it on a refusal', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    const first = workspace.request('state.set', { key: 'a', value: 1 });
    const second = workspace.request('data.query', { provider: 'flat' });
    await settle();
    const [one, two] = requests();
    expect(one).toMatchObject({ channel: CHANNEL, version: 1, type: 'request', token: 'tok-1', method: 'state.set', params: { key: 'a', value: 1 }, target: '*' });
    expect(two).toMatchObject({ method: 'data.query', token: 'tok-1' });
    expect(two.id).not.toBe(one.id);
    tell(envelope({ type: 'response', id: two.id, ok: false, error: { code: 'denied', message: 'No.' } }));
    tell(envelope({ type: 'response', id: one.id, ok: true, result: { fine: true } }));
    await expect(first).resolves.toEqual({ fine: true });
    await expect(second).rejects.toMatchObject({ code: 'denied', message: 'No.' });
    // An answer to nothing, and a second answer to the same request, change nothing.
    tell(envelope({ type: 'response', id: 999, ok: true, result: 1 }));
    tell(envelope({ type: 'response', id: one.id, ok: false, error: { code: 'failed', message: 'late' } }));
    await expect(first).resolves.toEqual({ fine: true });
  });

  it('sends a request made before init once init came, with its token', async () => {
    const workspace = page.fluidcad!.workspace;
    const early = workspace.state.set('fold', false);
    await settle();
    expect(requests()).toEqual([]);
    // What the page set before init stays over what init brings.
    expect(workspace.state.get('fold', null)).toBe(false);
    tell(init());
    await settle();
    expect(workspace.state.get('fold', null)).toBe(false);
    const [sent] = requests();
    expect(sent).toMatchObject({ token: 'tok-1', method: 'state.set', params: { key: 'fold', value: false } });
    tell(envelope({ type: 'response', id: sent.id, ok: true, result: null }));
    await expect(early).resolves.toBeNull();
  });

  it('rejects a request the host does not answer in 30 seconds with timeout', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    await settle();
    vi.useFakeTimers();
    const asked = workspace.request('workspace.close');
    const outcome = asked.then(() => 'answered', (error: any) => error.code);
    await vi.advanceTimersByTimeAsync(29_000);
    expect(requests()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(outcome).resolves.toBe('timeout');
  });

  it('rejects what is pending when the page goes away', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    const asked = workspace.request('state.set', { key: 'a', value: 1 });
    await settle();
    page.dispatchEvent(new Event('pagehide'));
    await expect(asked).rejects.toMatchObject({ code: 'timeout' });
  });

  it('ignores a message that is not from its parent, and one outside the envelope', async () => {
    const workspace = page.fluidcad!.workspace;
    const other = document.createElement('iframe');
    document.body.appendChild(other);
    let ready = false;
    void workspace.ready.then(() => {
      ready = true;
    });
    // From another frame, from the page itself, from nobody: no init.
    tell(init(), other.contentWindow);
    tell(init(), page);
    tell(init(), null);
    // From the parent, in no known shape.
    for (const data of [null, 'init', [init()], { ...init(), channel: 'other' }, { ...init(), version: 2 }, { ...init(), token: 7 }]) {
      tell(data);
    }
    await settle();
    expect(ready).toBe(false);
    tell(init());
    await settle();
    expect(ready).toBe(true);
    // A response and an event from another window do nothing either.
    const asked = workspace.request('workspace.close');
    await settle();
    const [sent] = requests();
    const seen: unknown[] = [];
    workspace.on('layout', data => seen.push(data));
    tell(envelope({ type: 'response', id: sent.id, ok: false, error: { code: 'failed', message: 'forged' } }), other.contentWindow);
    tell(envelope({ type: 'event', name: 'layout', data: { stacked: false } }), other.contentWindow);
    expect(seen).toEqual([]);
    expect(workspace.layout).toEqual({ stacked: true });
    tell(envelope({ type: 'response', id: sent.id, ok: true, result: null }));
    await expect(asked).resolves.toBeNull();
  });

  it('hands events to their listeners until they are removed, and keeps the layout and the state as last told', () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    const commands: any[] = [];
    const again: any[] = [];
    const off = workspace.on('command', data => commands.push(data));
    const offThrower = workspace.on('command', () => {
      throw new Error('a listener that throws');
    });
    workspace.on('command', data => again.push(data));
    vi.useFakeTimers();
    tell(envelope({ type: 'event', name: 'command', data: { id: 'fit' } }));
    // The listener after the one that threw still ran; the error is thrown on its own turn, for the page's handlers.
    expect(commands).toEqual([{ id: 'fit' }]);
    expect(again).toEqual([{ id: 'fit' }]);
    expect(() => vi.runAllTimers()).toThrow('a listener that throws');
    vi.useRealTimers();
    off();
    offThrower();
    tell(envelope({ type: 'event', name: 'command', data: { id: 'fit' } }));
    expect(commands).toHaveLength(1);
    expect(again).toHaveLength(2);
    // The host's maximize button pressed: the page hears only how it is seated.
    tell(envelope({ type: 'event', name: 'layout', data: { stacked: false, maximized: true } }));
    expect(workspace.layout).toEqual({ stacked: false, maximized: true });
    tell(envelope({ type: 'event', name: 'state', data: { state: { fold: false, side: 'left' } } }));
    expect(workspace.state.get('side', null)).toBe('left');
    expect(workspace.state.get('fold', null)).toBe(false);
    // Another model file on screen: the session values are that file's from then on.
    const sessions: any[] = [];
    workspace.on('session', data => sessions.push(data));
    expect(workspace.session.get('zoom', null)).toBe(2);
    tell(envelope({ type: 'event', name: 'session', data: { sessionValues: { side: 'top' } } }));
    expect(workspace.session.get('zoom', null)).toBeNull();
    expect(workspace.session.get('side', null)).toBe('top');
    expect(sessions).toEqual([{ sessionValues: { side: 'top' } }]);
    // An event with no name is nothing.
    tell(envelope({ type: 'event', name: 7, data: {} }));
  });

  it('turns close, state.set, session.set and command(id).set into requests, and keeps what it set', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    void workspace.state.set('fold', false);
    void workspace.session.set('zoom', 3);
    void workspace.command('fit').set({ pressed: true });
    void workspace.command('grid').set({ hidden: true, pressed: 'yes' as any });
    void workspace.close();
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'state.set', params: { key: 'fold', value: false } },
      { method: 'session.set', params: { key: 'zoom', value: 3 } },
      { method: 'command.set', params: { id: 'fit', pressed: true } },
      { method: 'command.set', params: { id: 'grid', hidden: true } },
      { method: 'workspace.close', params: undefined },
    ]);
    expect(workspace.state.get('fold', null)).toBe(false);
    expect(workspace.session.get('zoom', null)).toBe(3);
  });

  it('opens the Export dialog on an output with its args and the input the page computed, sending only what was given (WP C3)', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    const opened = workspace.outputs.open('@acme/kerf:cut-list', { input: { rows: [['Shelf', 600, 2]] }, label: 'ignored' });
    void workspace.outputs.open('flat-pattern', { args: { part: 'Tray' } });
    void workspace.outputs.open('@acme/kerf:quote', { args: { sheet: 1 }, input: null });
    void workspace.outputs.open('flat-pattern');
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'outputs.open', params: { id: '@acme/kerf:cut-list', input: { rows: [['Shelf', 600, 2]] } } },
      { method: 'outputs.open', params: { id: 'flat-pattern', args: { part: 'Tray' } } },
      { method: 'outputs.open', params: { id: '@acme/kerf:quote', args: { sheet: 1 }, input: null } },
      { method: 'outputs.open', params: { id: 'flat-pattern' } },
    ]);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: null }));
    await expect(opened).resolves.toBeNull();
  });

  it('lists, reads, writes and deletes files of the package\'s own folders, naming no package; hears files-changed (WP D2)', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init({ permissions: ['files'] }));
    const changes: unknown[] = [];
    workspace.on('files-changed', (data) => changes.push(data));
    const listed = workspace.files.list('user');
    void workspace.files.list('project', 'quotes');
    void workspace.files.list('project', '');
    const read = workspace.files.read('user', 'materials.json');
    void workspace.files.read('project', 'thumbs/desk.png', { as: 'base64' });
    void workspace.files.write('user', 'materials.json', '{"pom":1.41}');
    void workspace.files.write('project', 'thumbs/desk.png', { base64: 'iVBORw0K' });
    void workspace.files.write('project', 'notes.md', { text: '# Desk', more: 1 });
    void workspace.files.delete('project', 'quotes/old.json');
    const url = workspace.files.url('project', 'thumbs/desk.png');
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'files.list', params: { scope: 'user' } },
      { method: 'files.list', params: { scope: 'project', dir: 'quotes' } },
      { method: 'files.list', params: { scope: 'project' } },
      { method: 'files.read', params: { scope: 'user', path: 'materials.json' } },
      { method: 'files.read', params: { scope: 'project', path: 'thumbs/desk.png', as: 'base64' } },
      { method: 'files.write', params: { scope: 'user', path: 'materials.json', text: '{"pom":1.41}' } },
      { method: 'files.write', params: { scope: 'project', path: 'thumbs/desk.png', base64: 'iVBORw0K' } },
      // What else the object holds goes too: the host refuses a field it does not read.
      { method: 'files.write', params: { scope: 'project', path: 'notes.md', text: '# Desk', more: 1 } },
      { method: 'files.delete', params: { scope: 'project', path: 'quotes/old.json' } },
      { method: 'files.url', params: { scope: 'project', path: 'thumbs/desk.png' } },
    ]);
    const [list, , , readOne] = requests();
    const last = requests().at(-1);
    tell(envelope({ type: 'response', id: list.id, ok: true, result: { entries: [{ path: 'materials.json', size: 12, mtimeMs: 1, dir: false }] } }));
    tell(envelope({ type: 'response', id: readOne.id, ok: false, error: { code: 'failed', message: 'There is no file materials.json in the package\'s folder.' } }));
    tell(envelope({ type: 'response', id: last.id, ok: true, result: { url: 'data:image/png;base64,iVBORw0K' } }));
    await expect(listed).resolves.toEqual({ entries: [{ path: 'materials.json', size: 12, mtimeMs: 1, dir: false }] });
    await expect(read).rejects.toMatchObject({ code: 'failed', message: 'There is no file materials.json in the package\'s folder.' });
    await expect(url).resolves.toEqual({ url: 'data:image/png;base64,iVBORw0K' });
    tell(envelope({ type: 'event', name: 'files-changed', data: { scope: 'user', paths: ['materials.json'] } }));
    expect(changes).toEqual([{ scope: 'user', paths: ['materials.json'] }]);
  });

  it('reads and writes the document whose tab opened the workspace, naming no file', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init({ show: { args: { document: 'cuts/a.job.json', subject: 'parts/bracket.part.js' } } }));
    const read = workspace.document.read();
    const written = workspace.document.write('{"model":"parts/plate.part.js"}');
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'document.read', params: undefined },
      { method: 'document.write', params: { text: '{"model":"parts/plate.part.js"}' } },
    ]);
    const [one, two] = requests();
    tell(envelope({ type: 'response', id: one.id, ok: true, result: { text: '{}' } }));
    tell(envelope({ type: 'response', id: two.id, ok: false, error: { code: 'failed', message: 'This workspace was not opened on a document.' } }));
    await expect(read).resolves.toEqual({ text: '{}' });
    await expect(written).rejects.toMatchObject({ code: 'failed' });
  });

  it('makes a document of the package\'s own kinds with documents.create, naming no package nor folder (WP D3)', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init({ permissions: ['files'] }));
    const made = workspace.documents.create({ id: 'quote', name: 'bench', text: '{"total":42}', open: true });
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'documents.create', params: { id: 'quote', name: 'bench', text: '{"total":42}', open: true } },
    ]);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: { path: 'shop/bench-2.quote.json' } }));
    await expect(made).resolves.toEqual({ path: 'shop/bench-2.quote.json' });
  });

  it('opens the part picker with the options given, and waits for the user with no time limit', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    await settle();
    vi.useFakeTimers();
    const picked = workspace.parts.pick({ kinds: ['part'], multiple: true, quantities: true, hint: 'Parts to nest' });
    const none = workspace.parts.pick();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'parts.pick', params: { kinds: ['part'], multiple: true, quantities: true, hint: 'Parts to nest' } },
      { method: 'parts.pick', params: {} },
    ]);
    // The user takes their time: a minute later the request still waits.
    const outcome = picked.then(value => value, (error: any) => error.code);
    await vi.advanceTimersByTimeAsync(60_000);
    const [first, second] = requests();
    tell(envelope({ type: 'response', id: first.id, ok: true, result: { picked: [{ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A', quantity: 2 }] } }));
    tell(envelope({ type: 'response', id: second.id, ok: true, result: null }));
    await expect(outcome).resolves.toEqual({ picked: [{ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A', quantity: 2 }] });
    await expect(none).resolves.toBeNull();
  });

  it('refuses parts.pick made without user activation, sending nothing; a browser that cannot tell is left to the host', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await expect(workspace.parts.pick({})).rejects.toMatchObject({ code: 'denied', message: 'parts.pick opens the picker only from a click: call it in the click\'s handler.' });
    await settle();
    expect(requests()).toEqual([]);
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    void workspace.parts.pick({}).catch(() => undefined);
    await settle();
    expect(requests().map(({ method }) => method)).toEqual(['parts.pick']);
    delete (page.navigator as any).userActivation;
  });

  it('saves a file and copies text from a click only, sending nothing without user activation; a Save dialog waits with no time limit', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await expect(workspace.files.save({ name: 'a.csv', text: 'a' }))
      .rejects.toMatchObject({ code: 'denied', message: 'files.save saves only from a click: call it in the click\'s handler.' });
    await expect(workspace.clipboard.write('a'))
      .rejects.toMatchObject({ code: 'denied', message: 'clipboard.write copies only from a click: call it in the click\'s handler.' });
    await settle();
    expect(requests()).toEqual([]);
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    vi.useFakeTimers();
    const filters = [{ name: 'Spreadsheets', extensions: ['csv'] }];
    const saved = workspace.files.save({ name: 'cuts.csv', mime: 'text/csv', text: 'a,b', filters });
    const copied = workspace.clipboard.write('a,b');
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'files.save', params: { name: 'cuts.csv', mime: 'text/csv', text: 'a,b', filters } },
      { method: 'clipboard.write', params: { text: 'a,b' } },
    ]);
    const [save, copy] = requests();
    tell(envelope({ type: 'response', id: copy.id, ok: true, result: null }));
    await expect(copied).resolves.toBeNull();
    // The user takes their time in the Save dialog: a minute later the request still waits.
    const outcome = saved.then(value => value, (error: any) => error.code);
    await vi.advanceTimersByTimeAsync(60_000);
    tell(envelope({ type: 'response', id: save.id, ok: true, result: { result: 'saved' } }));
    await expect(outcome).resolves.toEqual({ result: 'saved' });
    delete (page.navigator as any).userActivation;
  });

  it('prints a document from a click only, sending nothing without user activation; the print dialog waits with no time limit', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await expect(workspace.print({ html: '<p>Quote</p>' }))
      .rejects.toMatchObject({ code: 'denied', message: 'page.print prints only from a click: call it in the click\'s handler.' });
    await settle();
    expect(requests()).toEqual([]);
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    vi.useFakeTimers();
    const printed = workspace.print({ html: '<p>Quote</p>', title: 'Quote', pdf: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'page.print', params: { html: '<p>Quote</p>', title: 'Quote', pdf: true } },
    ]);
    // The user takes their time in the print dialog: a minute later the request still waits.
    const outcome = printed.then(value => value, (error: any) => error.code);
    await vi.advanceTimersByTimeAsync(60_000);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: { result: 'closed' } }));
    await expect(outcome).resolves.toEqual({ result: 'closed' });
    delete (page.navigator as any).userActivation;
  });

  it('describes a part by the path and the export it was told, whatever else the object holds; hears parts-picked', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    void workspace.parts.describe({ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A', quantity: 2 });
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'parts.describe', params: { path: 'parts/a.part.js', exportName: 'a' } },
    ]);
    const heard: any[] = [];
    workspace.on('parts-picked', data => heard.push(data));
    const data = { button: 'add', picked: [{ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A' }] };
    tell(envelope({ type: 'event', name: 'parts-picked', data }));
    expect(heard).toEqual([data]);
  });

  it('puts the assembly back as it opens, every instance or the ones named, only from a click', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await expect(workspace.model.resetPose())
      .rejects.toMatchObject({ code: 'denied', message: 'model.resetPose moves the parts only from a click: call it in the click\'s handler.' });
    await settle();
    expect(requests()).toEqual([]);
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    const reset = workspace.model.resetPose();
    void workspace.model.resetPose({ instances: ['inst-0'] });
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.resetPose', params: {} },
      { method: 'model.resetPose', params: { instances: ['inst-0'] } },
    ]);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: null }));
    await expect(reset).resolves.toBeNull();
    delete (page.navigator as any).userActivation;
  });

  it('opens a picked file\'s tab by its path and its export, whatever else the object holds, only from a click (WP F2)', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    await expect(workspace.model.open({ path: 'parts/a.part.js', exportName: 'a' }))
      .rejects.toMatchObject({ code: 'denied', message: 'model.open opens a file only from a click: call it in the click\'s handler.' });
    await settle();
    expect(requests()).toEqual([]);
    Object.defineProperty(page.navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    const opened = workspace.model.open({ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A', quantity: 2 });
    void workspace.model.open({ path: 'parts/b.part.js' });
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.open', params: { path: 'parts/a.part.js', exportName: 'a' } },
      { method: 'model.open', params: { path: 'parts/b.part.js' } },
    ]);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: null }));
    await expect(opened).resolves.toBeNull();
    delete (page.navigator as any).userActivation;
  });

  it('lists the parts the workspace may use and forgets some or all, each by its path and export; hears picks-changed (WP 5.12)', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    const picked = workspace.parts.picked();
    void workspace.parts.forget([{ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A', quantity: 2 }, { path: 'parts/b.part.js', exportName: 'b' }]);
    void workspace.parts.forget();
    void workspace.parts.forget(null);
    // Anything but a list goes as it is: the host refuses it.
    void workspace.parts.forget('all');
    await settle();
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'parts.picked', params: undefined },
      { method: 'parts.forget', params: { picks: [{ path: 'parts/a.part.js', exportName: 'a' }, { path: 'parts/b.part.js', exportName: 'b' }] } },
      { method: 'parts.forget', params: {} },
      { method: 'parts.forget', params: {} },
      { method: 'parts.forget', params: { picks: 'all' } },
    ]);
    const answer = { picked: [{ path: 'parts/a.part.js', exportName: 'a', kind: 'part', name: 'A' }] };
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: answer }));
    await expect(picked).resolves.toEqual(answer);
    const heard: any[] = [];
    workspace.on('picks-changed', data => heard.push(data));
    tell(envelope({ type: 'event', name: 'picks-changed', data: { picked: [] } }));
    expect(heard).toEqual([{ picked: [] }]);
  });

  it('takes a picture of the model on screen with the options given, and reads its parameters, each in 30 seconds', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init({ permissions: ['scene:read'] }));
    await settle();
    vi.useFakeTimers();
    const picture = workspace.model.screenshot({ width: 640, height: 480, view: 'iso-ftr', transparent: true, fitToModel: true });
    const bare = workspace.model.screenshot();
    const parameters = workspace.model.parameters();
    const materials = workspace.model.materials();
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.screenshot', params: { width: 640, height: 480, view: 'iso-ftr', transparent: true, fitToModel: true } },
      { method: 'model.screenshot', params: {} },
      { method: 'model.parameters', params: undefined },
      { method: 'model.materials', params: undefined },
    ]);
    const [first, second, third, fourth] = requests();
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    tell(envelope({ type: 'response', id: first.id, ok: true, result: { png } }));
    tell(envelope({ type: 'response', id: second.id, ok: false, error: { code: 'bad-params', message: 'model.screenshot: "width" and "height" are whole numbers of pixels, 16 to 2048.' } }));
    const told = { file: 'parts/a.part.js', kind: 'part', unit: 'mm', parameters: [], configuration: 'Default', configurations: [], globals: null };
    tell(envelope({ type: 'response', id: third.id, ok: true, result: told }));
    await expect(picture).resolves.toEqual({ png });
    await expect(bare).rejects.toMatchObject({ code: 'bad-params' });
    await expect(parameters).resolves.toEqual(told);
    const table = { materials: [{ id: 'walnut', name: 'Walnut', density: 640, densityUnit: 'kg/m³', source: 'global' }] };
    tell(envelope({ type: 'response', id: fourth.id, ok: true, result: table }));
    await expect(materials).resolves.toEqual(table);
    // A picture not answered in time is a timeout, as any request.
    const late = workspace.model.screenshot({ width: 64, height: 64 }).catch((error: any) => error.code);
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(late).resolves.toBe('timeout');
  });

  it('takes several pictures of the model on screen in one request, with what each is about, and waits for them with no time limit', async () => {
    // The batch's member, beside the members the type above lists.
    const workspace = page.fluidcad!.workspace as Workspace & { model: { screenshots(options?: unknown): Promise<any> } };
    tell(init({ permissions: ['scene:read'] }));
    await settle();
    vi.useFakeTimers();
    const options = {
      width: 128, height: 96, view: 'iso-ftr', transparent: true,
      shots: [{ key: 'leg', focus: ['inst-0'], fitTo: { shapes: ['inst-0'], margin: 1.5 } }, { key: 'top', hide: ['s1'] }],
    };
    const batch = workspace.model.screenshots(options);
    const bare = workspace.model.screenshots();
    const single = workspace.model.screenshot({ width: 64, height: 64, focus: ['inst-0'], fitTo: { shapes: ['inst-0'] } }).catch((error: any) => error.code);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.screenshots', params: options },
      { method: 'model.screenshots', params: {} },
      { method: 'model.screenshot', params: { width: 64, height: 64, focus: ['inst-0'], fitTo: { shapes: ['inst-0'] } } },
    ]);
    const [first, second] = requests();
    // Fifty pictures can take longer than a request's 30 seconds.
    await vi.advanceTimersByTimeAsync(120_000);
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const pictures = [{ key: 'leg', png }, { key: 'top', error: 'model.screenshots: none of the shapes to frame is in the model on screen.' }];
    tell(envelope({ type: 'response', id: first.id, ok: true, result: { pictures } }));
    tell(envelope({ type: 'response', id: second.id, ok: false, error: { code: 'bad-params', message: 'model.screenshots: "width" and "height" are whole numbers of pixels, 16 to 512.' } }));
    await expect(batch).resolves.toEqual({ pictures });
    await expect(bare).rejects.toMatchObject({ code: 'bad-params' });
    // The single picture kept its time limit.
    await expect(single).resolves.toBe('timeout');
  });

  it('builds a model off screen: the number answered at once, the outcome waited for with no time limit, then what can be asked of it', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init());
    await settle();
    vi.useFakeTimers();
    const options = { model: { path: 'parts/a.part.js', exportName: 'a' }, params: { Length: 80 }, configuration: 'Long', queries: [{ provider: 'flat-patterns' }] };
    let model: any = null;
    const building = workspace.model.build(options).then((value) => {
      model = value;
      return value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().map(({ method, params }) => ({ method, params }))).toEqual([{ method: 'model.build', params: options }]);
    tell(envelope({ type: 'response', id: requests()[0].id, ok: true, result: { model: 3 } }));
    // Builds wait one at a time behind the user's work: a minute later it still waits, and the outcome of another model settles nothing.
    await vi.advanceTimersByTimeAsync(60_000);
    tell(envelope({ type: 'event', name: 'model-built', data: { model: 4, state: 'rendered' } }));
    await vi.advanceTimersByTimeAsync(0);
    expect(model).toBeNull();
    const outcome = {
      model: 3, state: 'rendered', kind: 'part', unit: 'mm', facts: ['sheetMetal'], complete: true, configuration: 'Long', unusedParams: [],
      bounds: { min: [0, 0, 0], max: [80, 40, 2] }, solidCount: 1, durationMs: 42, errors: [],
    };
    const heard: any[] = [];
    workspace.on('model-built', data => heard.push(data));
    tell(envelope({ type: 'event', name: 'model-built', data: outcome }));
    await building;
    expect(model).toMatchObject(outcome);
    // The page's own listeners hear it too.
    expect(heard).toEqual([outcome]);

    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const shot = model.screenshot({ width: 64, height: 48, view: 'top' }).catch((error: any) => error.code);
    const shots = model.screenshots({ width: 64, height: 64, shots: [{ key: 'leg', fitTo: { shapes: ['inst-1'] } }] }).catch((error: any) => error.code);
    void model.parameters();
    void model.query('flat-patterns', { part: 'A' });
    void model.query('bend-table');
    const released = model.release().catch((error: any) => error.code);
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().slice(1).map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.screenshot', params: { width: 64, height: 48, view: 'top', model: 3 } },
      { method: 'model.screenshots', params: { width: 64, height: 64, shots: [{ key: 'leg', fitTo: { shapes: ['inst-1'] } }], model: 3 } },
      { method: 'model.parameters', params: { model: 3 } },
      { method: 'data.query', params: { provider: 'flat-patterns', model: 3, args: { part: 'A' } } },
      { method: 'data.query', params: { provider: 'bend-table', model: 3 } },
      { method: 'model.release', params: { model: 3 } },
    ]);
    // What is asked of a model may build it again: no time limit. A release is answered at once: it has one.
    await vi.advanceTimersByTimeAsync(45_000);
    await expect(released).resolves.toBe('timeout');
    tell(envelope({ type: 'response', id: requests()[1].id, ok: true, result: { png } }));
    await expect(shot).resolves.toEqual({ png });
    tell(envelope({ type: 'response', id: requests()[2].id, ok: true, result: { pictures: [{ key: 'leg', png }] } }));
    await expect(shots).resolves.toEqual({ pictures: [{ key: 'leg', png }] });

    // The same through workspace.model, the model named by its number; the screen's picture keeps its time limit.
    const named = workspace.model.screenshot({ width: 64, height: 64, model: 3 }).catch((error: any) => error.code);
    const screen = workspace.model.screenshot({ width: 64, height: 64 }).catch((error: any) => error.code);
    void workspace.model.parameters({ model: 3 });
    await vi.advanceTimersByTimeAsync(0);
    expect(requests().slice(-3).map(({ method, params }) => ({ method, params }))).toEqual([
      { method: 'model.screenshot', params: { width: 64, height: 64, model: 3 } },
      { method: 'model.screenshot', params: { width: 64, height: 64 } },
      { method: 'model.parameters', params: { model: 3 } },
    ]);
    const namedRequest = requests().at(-3);
    await vi.advanceTimersByTimeAsync(45_000);
    await expect(screen).resolves.toBe('timeout');
    tell(envelope({ type: 'response', id: namedRequest.id, ok: true, result: { png } }));
    await expect(named).resolves.toEqual({ png });
  });

  it('rejects a build the host refused or cancelled, and a request it refused; a compile error resolves with its message; hears model-changed', async () => {
    const workspace = page.fluidcad!.workspace;
    tell(init({ permissions: ['scene:read'] }));
    await settle();
    const refused = workspace.model.build().catch((error: any) => error);
    const denied = workspace.model.build({ model: { path: 'parts/b.part.js', exportName: 'b' } }).catch((error: any) => error);
    const broken = workspace.model.build({ model: { path: 'parts/a.part.js', exportName: 'a' } });
    const dropped = workspace.model.build({ configuration: 'Long' }).catch((error: any) => error);
    await settle();
    const [one, two, three, four] = requests();
    expect(one.params).toEqual({});
    tell(envelope({ type: 'response', id: one.id, ok: true, result: { model: 1 } }));
    tell(envelope({ type: 'response', id: two.id, ok: false, error: { code: 'denied', message: 'model.build: that model was not chosen for this workspace in the part picker.' } }));
    tell(envelope({ type: 'response', id: three.id, ok: true, result: { model: 2 } }));
    tell(envelope({ type: 'response', id: four.id, ok: true, result: { model: 3 } }));
    await settle();
    tell(envelope({ type: 'event', name: 'model-built', data: { model: 1, state: 'refused', message: 'No model is on screen to build.' } }));
    tell(envelope({ type: 'event', name: 'model-built', data: { model: 2, state: 'compile-error', message: 'Unexpected token' } }));
    tell(envelope({ type: 'event', name: 'model-built', data: { model: 3, state: 'cancelled' } }));
    expect(await refused).toMatchObject({ code: 'refused', message: 'No model is on screen to build.', model: 1 });
    expect(await denied).toMatchObject({ code: 'denied', message: 'model.build: that model was not chosen for this workspace in the part picker.' });
    expect(await broken).toMatchObject({ model: 2, state: 'compile-error', message: 'Unexpected token' });
    expect(await dropped).toMatchObject({ code: 'cancelled', model: 3 });
    const changed: any[] = [];
    workspace.on('model-changed', data => changed.push(data));
    tell(envelope({ type: 'event', name: 'model-changed', data: { model: 2 } }));
    expect(changed).toEqual([{ model: 2 }]);
  });

  it('opened on its own, with no parent, posts nothing and refuses requests', async () => {
    posted = [];
    const alone = { parent: null as unknown, addEventListener: vi.fn(), document: page.document } as any;
    alone.parent = alone;
    run(alone);
    expect(posted).toEqual([]);
    expect(alone.addEventListener).not.toHaveBeenCalled();
    await expect(alone.fluidcad.workspace.request('workspace.close')).rejects.toMatchObject({ code: 'failed' });
  });
});
