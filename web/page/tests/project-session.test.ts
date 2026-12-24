// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { PickedFolders, type PickedFolderRecord } from '../../../server/src/project-store/picked-folders.ts';
import { ProjectArchive } from '../../../server/src/project-store/project-archive.ts';
import { ProjectDrafts, type DraftRecord } from '../../../server/src/project-store/project-drafts.ts';
import { ProjectThumbnails, type ThumbnailRecord } from '../../../server/src/project-store/project-thumbnails.ts';
import { StoredProjects, type StoredProjectRecord } from '../../../server/src/project-store/stored-projects.ts';
import { FakeDisk } from '../../../server/tests/fixtures/fake-directory.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import type { PageToWorker } from '../../worker/messages.ts';
import { KnownProjects, type KnownProject } from '../known-project.ts';
import { ProjectSession } from '../project-session.ts';

/** A tab with a project open, and the browser and disk around it. */
class Tab {
  readonly disk = new FakeDisk();
  readonly files = new MemoryFiles();
  readonly drafts = new MemoryTable<DraftRecord>();
  readonly toEngine: PageToWorker[] = [];
  readonly told: string[] = [];
  wentToStart = false;
  /** How often the browser was to give something else up. */
  madeRoom = 0;
  /** The browser's quota once it did. */
  roomToMake = Infinity;
  project: KnownProject;
  session: ProjectSession;

  static async withFolder(contents: Record<string, string>): Promise<Tab> {
    const tab = new Tab();
    Object.entries(contents).forEach(([path, text]) => tab.disk.outside.write(`Bench/${path}`, text));
    const folders = new PickedFolders(new MemoryTable<PickedFolderRecord>());
    const { id } = await folders.remember(await tab.disk.handle().getDirectoryHandle('Bench'));
    tab.project = await new KnownProjects(null, folders).find(id);
    return tab.open();
  }

  static async inBrowser(contents: Record<string, string>): Promise<Tab> {
    const tab = new Tab();
    const stored = new StoredProjects(tab.disk.handle(), new MemoryTable<StoredProjectRecord>());
    const files = new Map(Object.entries(contents).map(([path, text]) => [path, new TextEncoder().encode(text)]));
    const { id } = await stored.create('Lamp', { files, directories: new Set() });
    tab.project = await new KnownProjects(stored, null).find(id);
    return tab.open();
  }

  private async open(): Promise<Tab> {
    installPlatform({ ...nodePlatform, files: this.files });
    this.session = new ProjectSession({
      project: this.project,
      files: this.files,
      drafts: new ProjectDrafts(this.drafts),
      thumbnails: new ProjectThumbnails(new MemoryTable<ThumbnailRecord>()),
      preferences: new AppPreferences(new MemoryTable<PreferenceRecord>()),
      makeRoom: async () => {
        this.madeRoom += 1;
        this.disk.quota = this.roomToMake;
      },
      goToStart: () => { this.wentToStart = true; },
    });
    this.session.onTell((message) => this.told.push(message));
    expect(await this.session.open()).toBe(true);
    this.session.mirror.copyFor((message) => this.toEngine.push(message));
    return this;
  }

  /** `text` in the file at `path`, as the engine writes it. */
  write(path: string, text: string): void {
    this.files.write(`${this.session.mirror.root}/${path}`, text);
  }

  read(path: string): string {
    return this.files.readText(`${this.session.mirror.root}/${path}`);
  }
}

const POLL = { timeout: 3_000 };

describe('a project open in a tab', () => {
  let tab: Tab;

  beforeEach(() => {
    vi.stubGlobal('BroadcastChannel', class { postMessage() {} });
    // One tab alone, in a browser that keeps what it is asked to.
    vi.stubGlobal('navigator', {
      locks: { request: async (_name: string, ...rest: unknown[]) => (rest.at(-1) as (lock: object) => unknown)({}), query: async () => ({ held: [] }) },
      storage: { persisted: async () => true, persist: async () => true },
    });
  });

  afterEach(() => {
    tab.session.stop();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    installPlatform(nodePlatform);
  });

  it('has the user\'s name for it, and says where it is and that it is saved', async () => {
    tab = await Tab.withFolder({ 'a.js': 'a' });
    expect(tab.session.name).toBe('Bench');
    expect(tab.session.state).toEqual({ place: { kind: 'folder', name: 'Bench' }, status: 'saved', waiting: 0, unsaved: [], blocked: null, copy: null, isReminderDue: false });
  });

  it('stores what the engine writes, and tells the engine what another program wrote, whatever its own clock says', async () => {
    tab = await Tab.withFolder({ 'a.js': 'a' });
    tab.write('b.js', 'b');
    await expect.poll(() => tab.disk.outside.tree()['Bench/b.js'], POLL).toBe('b');
    expect(tab.toEngine).toEqual([]);
    tab.disk.outside.write('Bench/a.js', 'theirs');
    window.dispatchEvent(new Event('focus'));
    await expect.poll(() => tab.toEngine.length, POLL).toBe(2);
    expect(tab.toEngine).toMatchObject([{ type: 'adopted', adopted: { path: 'a.js' } }, { type: 'file-event', event: { type: 'file-changed', path: 'a.js' } }]);
    expect((tab.toEngine[1] as { event: object }).event).not.toHaveProperty('mtimeMs');
    expect(tab.read('a.js')).toBe('theirs');
  });

  it('asks about a file another program changed too, but not about the editor\'s own', async () => {
    tab = await Tab.withFolder({ 'a.js': 'a', '.fluidcad/editor-state.json': '{}' });
    for (const path of ['a.js', '.fluidcad/editor-state.json']) {
      tab.disk.outside.write(`Bench/${path}`, 'their longer text');
      tab.write(path, 'mine');
    }
    await expect.poll(() => tab.disk.outside.tree()['Bench/.fluidcad/editor-state.json'], POLL).toBe('mine');
    await expect.poll(() => tab.session.state.unsaved.map(({ path, conflict }) => [path, conflict !== null]), POLL).toEqual([['a.js', true]]);
    expect(tab.session.state).toMatchObject({ status: 'failed', unsaved: [{ why: expect.stringContaining('another program changed it') }] });
    await tab.session.settle('a.js', 'theirs');
    expect(tab.session.state.status).toBe('saved');
    expect(tab.read('a.js')).toBe('their longer text');
  });

  it('asks for permission that lapsed, stores what waited, and looks at what was missed meanwhile', async () => {
    tab = await Tab.withFolder({ 'a.js': 'a', 'b.js': 'b' });
    tab.disk.permission = 'prompt';
    tab.write('a.js', 'mine');
    await expect.poll(() => tab.session.state.blocked, POLL).toMatchObject({ why: expect.stringContaining('“Bench”'), action: 'Allow again' });
    tab.disk.outside.write('Bench/b.js', 'their b');
    tab.disk.answer = 'denied';
    await tab.session.retry();
    expect(tab.session.state.status).toBe('failed');
    tab.disk.answer = 'granted';
    await tab.session.retry();
    expect(tab.session.state).toMatchObject({ status: 'saved', blocked: null });
    expect(tab.disk.outside.tree()).toMatchObject({ 'Bench/a.js': 'mine' });
    expect(tab.read('b.js')).toBe('their b');
  });

  it('keeps the tab from closing while anything is not stored, and only then', async () => {
    tab = await Tab.withFolder({ 'a.js': 'a' });
    const leaving = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leaving()).toBe(false);
    tab.disk.fails = (operation, path) => (path.endsWith('full.js') ? new DOMException('', 'QuotaExceededError') : null);
    tab.write('full.js', 'x');
    await expect.poll(() => tab.session.state.status, POLL).toBe('failed');
    expect(leaving()).toBe(true);
    tab.disk.fails = () => null;
    await tab.session.retry();
    expect(leaving()).toBe(false);
    let isBehind = true;
    tab.session.drafts.beforeLeaving({ isBehind: () => isBehind, flush: async () => { isBehind = false; } });
    expect(leaving()).toBe(true);
    expect(leaving()).toBe(false);
  });

  it('notes a download, and the work that came after it', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    // The bytes of jsdom are not JSZip's.
    vi.spyOn(ProjectArchive, 'pack').mockResolvedValue(new Blob());
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    tab.write('a.js', 'more');
    await expect.poll(() => tab.session.state.copy, POLL).toEqual({ downloadedAt: null, hasUndownloadedWork: true });
    await tab.session.download();
    expect(tab.session.state.copy).toEqual({ downloadedAt: expect.any(String), hasUndownloadedWork: false });
    await new Promise((resolve) => setTimeout(resolve, 5));
    tab.write('a.js', 'and more');
    await expect.poll(() => tab.session.state.copy?.hasUndownloadedWork, POLL).toBe(true);
  });

  it('says a file is stored only when it is, with the text that is asked about', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    const { drafts } = tab.session;
    let stored = 0;
    drafts.onStored(() => stored++);
    expect([drafts.isStored('a.js', 'a'), drafts.isStored('a.js', 'b'), drafts.isStored('none.js', '')]).toEqual([true, false, false]);
    tab.write('a.js', 'b');
    expect(drafts.isStored('a.js', 'b')).toBe(false);
    await expect.poll(() => drafts.isStored('a.js', 'b'), POLL).toBe(true);
    expect(stored).toBeGreaterThan(0);
  });

  it('says that a change is stored only once it is, or why it is not', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    const { mirror } = tab.session;
    const stored = `projects/${tab.session.id}`;
    tab.write('a.js', 'b');
    expect(await mirror.whyNotStored('a.js')).toBeNull();
    expect(tab.disk.outside.tree()[`${stored}/a.js`]).toBe('b');
    tab.disk.fails = (operation, path) => (path.endsWith('full.js') ? new DOMException('', 'QuotaExceededError') : null);
    tab.write('full.js', 'x');
    tab.write('a.js', 'c');
    expect(await mirror.whyNotStored('full.js')).toContain('no room left');
    expect(await mirror.whyNotStored('a.js')).toBeNull();
    tab.session.stop();
    tab.write('a.js', 'd');
    expect(await mirror.whyNotStored('a.js')).toContain('another tab');
  });

  it('has room made in a full browser, once, and stores what had none', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    tab.disk.quota = 0;
    tab.write('b.js', 'b');
    await expect.poll(() => tab.madeRoom, POLL).toBe(1);
    await expect.poll(() => tab.session.state.status, POLL).toBe('saved');
    tab.disk.quota = 0;
    tab.write('c.js', 'c');
    await expect.poll(() => tab.session.state.unsaved.map(({ path }) => path), POLL).toEqual(['c.js']);
    expect(tab.madeRoom).toBe(1);
  });

  it('gives the project up whole, and touches neither its files nor its drafts afterwards', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    const { drafts } = tab.session;
    drafts.beforeLeaving({ isBehind: () => true, flush: () => drafts.keep({ path: 'a.js', text: 'typed', base: 'a' }) });
    tab.write('b.js', 'the last change');
    await tab.session.giveUp();
    const tree = tab.disk.outside.tree();
    expect(tree[`projects/${tab.session.id}/b.js`]).toBe('the last change');
    expect(tab.session.unsavedPaths).toEqual([]);
    tab.write('b.js', 'too late');
    await drafts.keep({ path: 'a.js', text: 'too late', base: 'a' });
    await drafts.drop('a.js');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(tab.disk.outside.tree()).toEqual(tree);
    expect((await tab.drafts.all()).map(({ text }) => text)).toEqual(['typed']);
  });

  it('knows what it could not store when it lost the project unasked, for the user to take along', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    tab.disk.fails = (operation, path) => (path.endsWith('full.js') ? new DOMException('', 'QuotaExceededError') : null);
    tab.write('full.js', 'x');
    await expect.poll(() => tab.session.state.status, POLL).toBe('failed');
    tab.session.stop();
    expect(tab.session.unsavedPaths).toEqual(['full.js']);
  });

  it('moves the pin of the project, stored, and leaves it as it was when it cannot be', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a', 'fluidcad.json': '{ "engine": "0.3.0", "unit": "in" }' });
    expect(await tab.session.pin()).toBe('0.3.0');
    await tab.session.moveTo('0.4.0');
    const stored = () => Object.entries(tab.disk.outside.tree()).find(([path]) => path.endsWith('fluidcad.json'))![1];
    expect(JSON.parse(stored())).toEqual({ engine: '0.4.0', unit: 'in' });
    tab.roomToMake = tab.disk.quota = 0;
    await expect(tab.session.moveTo('0.5.0')).rejects.toThrow('stays with its version');
    expect(await tab.session.pin()).toBe('0.4.0');
    expect(JSON.parse(stored())).toMatchObject({ engine: '0.4.0' });
    tab.disk.quota = Infinity;
    tab.write('fluidcad.json', '{ oops');
    await expect(tab.session.moveTo('0.5.0')).rejects.toThrow('not valid JSON');
  });

  it('leaves for the start page once all is stored', async () => {
    tab = await Tab.inBrowser({ 'a.js': 'a' });
    tab.write('a.js', 'last');
    await tab.session.leave();
    expect(tab.wentToStart).toBe(true);
    expect(tab.disk.outside.tree()[`projects/${tab.session.id}/a.js`]).toBe('last');
  });
});
