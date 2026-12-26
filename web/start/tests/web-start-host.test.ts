import JSZip from 'jszip';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPlatform } from '../../../lib/dist/platform/index.js';
import { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { nodePlatform } from '../../../lib/dist/platform/node.js';
import { AppPreferences, type PreferenceRecord } from '../../../server/src/project-store/app-preferences.ts';
import { PickedFolders, type PickedFolderRecord } from '../../../server/src/project-store/picked-folders.ts';
import { ProjectArchive } from '../../../server/src/project-store/project-archive.ts';
import { ProjectDrafts, type DraftRecord } from '../../../server/src/project-store/project-drafts.ts';
import { ProjectThumbnails, type ThumbnailRecord } from '../../../server/src/project-store/project-thumbnails.ts';
import { StorageUnavailableError, StoredProjects, type StoredProjectRecord } from '../../../server/src/project-store/stored-projects.ts';
import { WriterLock } from '../../../server/src/project-store/writer-lock.ts';
import { FakeDisk } from '../../../server/tests/fixtures/fake-directory.ts';
import { MemoryTable } from '../../../server/tests/fixtures/memory-table.ts';
import { START_SCREEN_PROTOCOL, type Question, type StartProject } from '../../../ui/src/start/host';
import { EngineVersions } from '../engine-versions.ts';
import { WebStartHost, type ProjectOrigin, type WebStartParts } from '../web-start-host.ts';

const LATEST = '0.3.0';
const bytes = (text: string) => new TextEncoder().encode(text);

/** What the tabs of one browser share. */
class FakeBrowser {
  readonly storage = new FakeDisk();
  readonly computer = new FakeDisk();
  readonly projects = new MemoryTable<StoredProjectRecord>();
  readonly folders = new MemoryTable<PickedFolderRecord>();
  readonly preferences = new MemoryTable<PreferenceRecord>();
  readonly thumbnails = new MemoryTable<ThumbnailRecord>();
  readonly drafts = new MemoryTable<DraftRecord>();
  isPersisted = false;
  asked = 0;

  constructor(readonly hasPicker: boolean) {}
}

/** One tab with the start page, and what it did. */
class Tab {
  readonly host: WebStartHost;
  readonly went: string[] = [];
  /** Where the projects it left for came from. */
  readonly origins: ProjectOrigin[] = [];
  readonly saved: { file: Blob; name: string }[] = [];
  readonly questions: Question[] = [];
  readonly states: string[] = [];
  changes = 0;
  /** What the user answers. */
  agrees = true;
  /** The folder the user picks next; none is a picker that was dismissed. */
  picks: string | null = null;

  constructor(readonly browser: FakeBrowser, parts: Partial<WebStartParts> = {}) {
    this.host = new WebStartHost({
      stored: new StoredProjects(browser.storage.handle(), browser.projects),
      folders: browser.hasPicker ? new PickedFolders(browser.folders) : null,
      thumbnails: new ProjectThumbnails(browser.thumbnails),
      drafts: new ProjectDrafts(browser.drafts),
      preferences: new AppPreferences(browser.preferences),
      versions: new EngineVersions([LATEST]),
      sampleFiles: async (id) => ({ 'main.assembly.js': `// ${id}` }),
      pickFolder: async () => {
        if (this.picks === null) {
          throw new DOMException('dismissed', 'AbortError');
        }
        return browser.computer.handle().getDirectoryHandle(this.picks);
      },
      go: (address) => this.went.push(address),
      save: (file, name) => this.saved.push({ file, name }),
      persistence: {
        persisted: async () => browser.isPersisted,
        persist: async () => {
          browser.asked++;
          return browser.isPersisted;
        },
      },
      opened: (origin) => this.origins.push(origin),
      ...parts,
    });
    this.host.onQuestion(async (question) => {
      this.questions.push(question);
      return this.agrees;
    });
    this.host.onWindowState((state) => this.states.push(state.phase === 'opening' ? state.status.step : state.phase));
    this.host.onChanged(() => this.changes++);
  }

  async projects(): Promise<StartProject[]> {
    return (await this.host.list()).projects;
  }

  get dialogs() {
    return this.host.dialogs as Extract<WebStartHost['dialogs'], { kind: 'native' }>;
  }

  async create(name: string): Promise<StartProject> {
    await (this.host.dialogs as Extract<WebStartHost['dialogs'], { kind: 'name' }>).create(name);
    return (await this.projects()).find((project) => project.name === name);
  }
}

async function fileOf(name: string, contents: Record<string, string>): Promise<File> {
  const zip = new JSZip();
  Object.entries(contents).forEach(([path, text]) => zip.file(path, text));
  return new File([await zip.generateAsync({ type: 'uint8array' }) as Uint8Array<ArrayBuffer>], name);
}

// Node has the locks from version 24.5.
describe.skipIf(!globalThis.navigator?.locks)('the start screen of the web app', () => {
  let browser: FakeBrowser;
  let tab: Tab;

  beforeEach(() => {
    installPlatform({ ...nodePlatform, files: new MemoryFiles() });
  });

  afterEach(() => installPlatform(nodePlatform));

  describe('where the browser keeps the projects', () => {
    beforeEach(() => {
      browser = new FakeBrowser(false);
      tab = new Tab(browser);
    });

    const stored = (id: string) => Object.fromEntries(Object.entries(browser.storage.outside.tree())
      .flatMap(([path, text]) => (path.startsWith(`projects/${id}/`) ? [[path.slice(`projects/${id}/`.length), text]] : [])));

    it('says what it can do', async () => {
      expect(await tab.host.hello(START_SCREEN_PROTOCOL)).toMatchObject({ ok: true, appVersion: LATEST });
      expect((await tab.host.hello(START_SCREEN_PROTOCOL + 1)).ok).toBe(false);
      expect(tab.host.dialogs.kind).toBe('name');
      expect(await tab.host.list()).toEqual({ projects: [] });
      expect(await tab.host.feed()).toEqual({ tutorials: [], notifications: [] });
    });

    it('makes a project by name, pinned to this version, and goes to its editor', async () => {
      const project = await tab.create('Lamp');
      expect(project).toMatchObject({ name: 'Lamp', engine: LATEST, latest: true, open: false, stored: { downloadedAt: null, hasUndownloadedWork: false } });
      expect(tab.went).toEqual([`v${LATEST}/?project=${project.path}`]);
      expect(tab.origins).toEqual([{ from: 'new' }]);
      expect(Object.keys(stored(project.path)).sort()).toEqual(['.gitignore', 'fluidcad.json', 'init.js', 'jsconfig.json', 'part1.part.js']);
      expect(tab.states.at(-1)).toBe('starting');
    });

    it('makes it in the unit the user prefers', async () => {
      await new AppPreferences(browser.preferences).set('new-project-unit', 'in');
      expect(JSON.parse(stored((await tab.create('Lamp')).path)['fluidcad.json'])).toEqual({ engine: LATEST, unit: 'in' });
    });

    it('makes a copy of a sample to open on its model, and opens that one from then on', async () => {
      await new AppPreferences(browser.preferences).set('new-project-unit', 'in');
      await tab.host.samples.open('toggle-clamp');
      const [copy, ...others] = await tab.projects();
      expect(others).toEqual([]);
      expect(copy).toMatchObject({ name: 'Toggle clamp', engine: LATEST });
      expect(tab.went).toEqual([`v${LATEST}/?project=${copy.path}`]);
      expect(tab.origins).toEqual([{ from: 'sample', sample: 'toggle-clamp' }]);
      const files = stored(copy.path);
      expect(Object.keys(files).sort()).toEqual(['.fluidcad/editor-state.json', '.gitignore', 'fluidcad.json', 'init.js', 'jsconfig.json', 'main.assembly.js']);
      expect(files['main.assembly.js']).toBe('// toggle-clamp');
      expect(JSON.parse(files['.fluidcad/editor-state.json'])).toEqual({ openTabs: ['main.assembly.js'], activeTab: 'main.assembly.js' });
      // A model in millimetres stays one.
      expect(JSON.parse(files['fluidcad.json'])).toEqual({ engine: LATEST });

      await tab.host.storage.rename(copy.path, 'My clamp');
      await new Tab(browser, { sampleFiles: () => Promise.reject(new Error('offline')) }).host.samples.open('toggle-clamp');
      expect(await tab.projects()).toMatchObject([{ name: 'My clamp' }]);

      await tab.host.storage.delete(copy.path);
      await tab.host.samples.open('toggle-clamp');
      expect(await tab.projects()).toMatchObject([{ name: 'Toggle clamp' }]);
    });

    it('says when a sample cannot be had, and makes nothing of one whose opening was cancelled', async () => {
      const offline = new Tab(browser, { sampleFiles: () => Promise.reject(new TypeError('Failed to fetch')) });
      await expect(offline.host.samples.open('lantern')).rejects.toThrow('“Lantern” could not be loaded. Check your internet connection, then try again.');
      expect(offline.states.at(-1)).toBe('home');
      const slow: Tab = new Tab(browser, { sampleFiles: async () => {
        await slow.host.cancelOpen();
        return {};
      } });
      await slow.host.samples.open('lantern');
      expect(slow.went).toEqual([]);
      expect(await tab.projects()).toEqual([]);
    });

    it('tells the other tabs, and which projects they have open', async () => {
      const other = new Tab(browser);
      const { path } = await tab.create('Lamp');
      await expect.poll(() => other.changes).toBeGreaterThan(0);
      const lock = await WriterLock.request(path);
      expect(await other.projects()).toMatchObject([{ name: 'Lamp', open: true }]);
      lock.release();
      await expect.poll(async () => (await other.projects())[0].open).toBe(false);
    });

    it('downloads a project another tab has open, and gives it back whole from the file', async () => {
      const { path } = await tab.create('Lamp: big/small');
      browser.storage.outside.write(`projects/${path}/parts/lid.part.js`, 'lid');
      const lock = await WriterLock.request(path);
      await tab.host.storage.download(path);
      lock.release();
      expect(tab.saved[0].name).toBe('Lamp- big-small.zip');
      expect((await tab.projects())[0].stored).toMatchObject({ downloadedAt: expect.any(String), hasUndownloadedWork: false });

      await tab.host.projectFiles.open(new File([tab.saved[0].file], 'Lamp (1).zip'));
      const copy = (await tab.projects()).find(({ name }) => name === 'Lamp');
      expect(tab.went.at(-1)).toBe(`v${LATEST}/?project=${copy.path}`);
      const packed = await ProjectArchive.read((await new StoredProjects(browser.storage.handle(), browser.projects).pack(copy.path)).archive);
      expect(Object.fromEntries([...packed.files].map(([name, content]) => [name, new TextDecoder().decode(content)]))).toEqual(stored(path));
    });

    it('does not note a download that was not made', async () => {
      const { path } = await tab.create('Lamp');
      const failing = new Tab(browser, { save: () => { throw new Error('no'); } });
      await expect(failing.host.storage.download(path)).rejects.toThrow('no');
      expect((await tab.projects())[0].stored.downloadedAt).toBeNull();
    });

    it('renames, and deletes for good, but never what another tab has open', async () => {
      const { path } = await tab.create('Lamp');
      await tab.host.storage.rename(path, ' Desk lamp ');
      expect((await tab.projects())[0].name).toBe('Desk lamp');

      const lock = await WriterLock.request(path);
      await expect(tab.host.storage.delete(path)).rejects.toMatchObject({ name: 'Refusal', message: '“Desk lamp” is open in another tab. Close it there first.' });
      expect(Object.keys(stored(path))).toHaveLength(5);
      lock.release();
      await expect.poll(() => tab.host.storage.delete(path).then(() => 'deleted', () => 'open')).toBe('deleted');
      expect(await tab.projects()).toEqual([]);
      expect(stored(path)).toEqual({});
    });

    it('shows the picture the editor took of a project, a new one as a new one, and drops all of a project with it', async () => {
      const urls: string[] = [];
      vi.stubGlobal('URL', Object.assign(class extends URL {}, {
        createObjectURL: () => `blob:${urls.push('made')}`,
        revokeObjectURL: (url: string) => urls.push(`dropped ${url}`),
      }));
      try {
        const { path } = await tab.create('Lamp');
        expect((await tab.projects())[0].thumbnail).toBeNull();
        await browser.thumbnails.update(path, () => ({ id: path, picture: new Blob(['1']), takenAt: 1 }));
        await new ProjectDrafts(browser.drafts).keep(path, { path: 'a.js', text: 'typed', base: '' });
        expect((await tab.projects())[0].thumbnail).toBe('blob:1');
        expect((await tab.projects())[0].thumbnail).toBe('blob:1');
        await browser.thumbnails.update(path, () => ({ id: path, picture: new Blob(['2']), takenAt: 2 }));
        expect((await tab.projects())[0].thumbnail).not.toBe('blob:1');
        expect(urls).toContain('dropped blob:1');
        await tab.host.storage.delete(path);
        expect([await browser.thumbnails.all(), await browser.drafts.all()]).toEqual([[], []]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('says that a project was deleted in another tab', async () => {
      const { path } = await tab.create('Lamp');
      await new Tab(browser).host.storage.delete(path);
      await expect(tab.host.open(path)).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('deleted in another tab') });
      expect(tab.went).toHaveLength(1);
    });

    it('leaves nothing of a project there is no room for', async () => {
      browser.storage.quota = 50;
      await expect(tab.create('Lamp')).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('no room left for “Lamp”') });
      expect(await tab.projects()).toEqual([]);
      expect(tab.went).toEqual([]);
    });

    it('tells a failure it has no words for as it is', async () => {
      const { path } = await tab.create('Lamp');
      browser.storage.fails = (operation) => (operation === 'read' ? new DOMException('The disk is broken.', 'UnknownError') : null);
      expect(await tab.projects()).toMatchObject([{ name: 'Lamp', engine: null }]);
      await expect(tab.host.storage.download(path)).rejects.toThrow('could not be read: .gitignore');
    });

    it.each([
      ['no archive', async () => new File(['solid'], 'part.stl'), 'is not a ZIP file'],
      ['no project', () => fileOf('photos.zip', { 'a.png': 'x' }), 'no FluidCAD project'],
      ['no project in its folder', () => fileOf('photos.zip', { 'Photos/a.jpg': 'x', 'Photos/notes.txt': 'x' }), 'no FluidCAD project'],
      ['no files', () => fileOf('nothing.zip', {}), 'has no files'],
      ['a file outside of it', async () => {
        const file = await fileOf('bad.zip', { 'init.js': '', 'xx/evil.js': '' });
        const packed = Buffer.from(await file.arrayBuffer());
        for (let at = packed.indexOf('xx/evil.js'); at !== -1; at = packed.indexOf('xx/evil.js', at + 1)) {
          packed.write('../evil.js', at);
        }
        return new File([packed], 'bad.zip');
      }, 'do not belong inside a project'],
      ['damage', async () => {
        const zip = await fileOf('torn.zip', { 'init.js': 'x'.repeat(1000) });
        const packed = new Uint8Array(await zip.arrayBuffer());
        packed[60] ^= 0xff;
        return new File([packed], 'torn.zip');
      }, 'is damaged'],
    ])('refuses a file with %s, in words, and keeps nothing of it', async (_what, make, words) => {
      const file = await make();
      await expect(tab.host.projectFiles.open(file)).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining(words) });
      expect(await tab.projects()).toEqual([]);
      expect(tab.states.at(-1)).toBe('home');
      expect(tab.went).toEqual([]);
    });

    it('forgets a file whose opening was cancelled', async () => {
      const file = await fileOf('Lamp.zip', { 'init.js': '' });
      const opening = tab.host.projectFiles.open(file);
      await tab.host.cancelOpen();
      await opening;
      expect(await tab.projects()).toEqual([]);
      expect(tab.went).toEqual([]);
    });

    it('pins a project without a pin, unless it has no model or a config that cannot be read', async () => {
      await tab.host.projectFiles.open(await fileOf('a.zip', { 'a.part.js': 'a' }));
      await tab.host.projectFiles.open(await fileOf('b.zip', { 'init.js': '' }));
      await tab.host.projectFiles.open(await fileOf('c.zip', { 'c.part.js': 'c', 'fluidcad.json': '{ oops' }));
      const idOf = async (name: string) => (await tab.projects()).find((project) => project.name === name).path;
      expect(stored(await idOf('a'))).toEqual({ 'fluidcad.json': `{\n  "engine": "${LATEST}"\n}\n` });
      expect(stored(await idOf('b'))).toEqual({});
      expect(stored(await idOf('c'))).toEqual({});
      expect(tab.went).toHaveLength(3);
      expect(tab.origins).toEqual(Array(3).fill({ from: 'zip' }));
    });

    it('moves a pin to a version it has only when the user agrees, and opens nothing newer than itself', async () => {
      const old = await fileOf('old.zip', { 'a.part.js': 'a', 'fluidcad.json': '{ "engine": "0.1.0", "unit": "in" }' });
      tab.agrees = false;
      await tab.host.projectFiles.open(old);
      expect(tab.questions[0]).toMatchObject({ title: `Open with FluidCAD ${LATEST}?`, text: expect.stringContaining('pinned to FluidCAD 0.1.0') });
      expect(tab.went).toEqual([]);
      const [{ path, engine }] = await tab.projects();
      expect(engine).toBe('0.1.0');

      tab.agrees = true;
      await tab.host.open(path);
      expect(tab.went).toEqual([`v${LATEST}/?project=${path}`]);
      expect(JSON.parse(stored(path)['fluidcad.json'])).toEqual({ engine: LATEST, unit: 'in' });

      const newer = await fileOf('newer.zip', { 'a.part.js': 'a', 'fluidcad.json': '{ "engine": "9.0.0" }' });
      await expect(tab.host.projectFiles.open(newer)).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('was made with FluidCAD 9.0.0') });
      expect(tab.went).toHaveLength(1);
    });

    it('offers a newer version, and moves a project there and back only when told to', async () => {
      const { path } = await tab.create('Lamp');
      expect([...tab.host.lacks]).toEqual(['engine-comparison', 'packages', 'closing', 'engine-choice']);
      expect((await tab.projects())[0].upgradeTo).toBeNull();

      const later = new Tab(browser, { versions: new EngineVersions([LATEST, '0.4.0']) });
      expect([...later.host.lacks]).toEqual(['engine-comparison', 'packages', 'closing']);
      expect((await later.projects())[0]).toMatchObject({ engine: LATEST, latest: false, upgradeTo: '0.4.0' });
      await later.host.open(path);
      expect(later.went).toEqual([`v${LATEST}/?project=${path}`]);
      expect(await later.host.engineOptions(path)).toEqual({
        current: LATEST,
        currentSource: 'pin',
        latest: '0.4.0',
        choices: [{ version: '0.4.0', builtin: true, installed: true }, { version: LATEST, builtin: false, installed: true }],
      });
      expect(await later.host.applyPin(path, '0.4.0')).toEqual({ ok: true });
      expect((await later.projects())[0]).toMatchObject({ engine: '0.4.0', latest: true, upgradeTo: null });
      expect(await later.host.pinnedVersions()).toEqual(['0.4.0']);

      const lock = await WriterLock.request(path);
      await expect(later.host.applyPin(path, LATEST)).rejects.toMatchObject({ name: 'Refusal', message: '“Lamp” is open in another tab. Close it there first.' });
      lock.release();
    });

    it('asks the browser to keep the projects once there are any, at most once a week, and says when it did not agree', async () => {
      await tab.host.list();
      expect(browser.asked).toBe(0);
      await tab.create('Lamp');
      await expect.poll(() => browser.asked).toBe(1);
      await expect.poll(async () => (await tab.host.feed()).notifications.length).toBe(1);

      const later = new Tab(browser);
      await later.projects();
      const { notifications: [notice] } = await later.host.feed();
      expect(notice.body).toContain('Download the ones you want to keep');
      await later.host.dismissNotification(notice.id);
      expect((await tab.host.feed()).notifications).toEqual([]);
      expect(browser.asked).toBe(1);
    });

    it('has the theme any version of the app set, if it knows it', async () => {
      const preferences = new AppPreferences(browser.preferences);
      expect(await tab.host.appearance()).toEqual({ theme: 'fluidcad-dark' });
      await preferences.set('theme', 'fluidcad-light');
      expect(await tab.host.appearance()).toEqual({ theme: 'fluidcad-light' });
      await preferences.set('theme', 'fluidcad-sepia');
      expect(await tab.host.appearance()).toEqual({ theme: 'fluidcad-dark' });
    });
  });

  it('says why it has no projects where the browser keeps none and has no folders', async () => {
    const list = async (reason: 'refused' | 'unsupported', hasPicker = false) =>
      new Tab(new FakeBrowser(hasPicker), { stored: new StorageUnavailableError(reason) }).host.list();
    expect((await list('refused')).unavailable).toMatchObject({ title: 'This window cannot keep projects', text: expect.stringContaining('normal window') });
    expect((await list('unsupported')).unavailable).toMatchObject({ title: 'This browser cannot keep projects', text: expect.stringContaining('Update your browser') });
    expect(await list('refused', true)).toEqual({ projects: [] });
  });

  describe('where the user picks folders', () => {
    beforeEach(() => {
      browser = new FakeBrowser(true);
      tab = new Tab(browser);
      browser.computer.outside.makeDirectory('empty');
      browser.computer.outside.write('lamp/a.part.js', 'a');
      browser.computer.outside.write('lamp/fluidcad.json', `{ "engine": "${LATEST}" }`);
      browser.computer.outside.write('photos/a.png', 'x');
    });

    it('opens one that is a project, remembers it once, and refuses any other', async () => {
      const before = browser.computer.outside.tree();
      for (const [folder, words] of [['photos', 'is not a FluidCAD project'], ['empty', 'is empty']]) {
        tab.picks = folder;
        await expect(tab.dialogs.open()).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining(words) });
      }
      expect(await tab.projects()).toEqual([]);

      tab.picks = 'lamp';
      await tab.dialogs.open();
      await tab.dialogs.open();
      const projects = await tab.projects();
      expect(projects).toMatchObject([{ name: 'lamp', engine: LATEST, folder: 'ready' }]);
      expect(projects[0].stored).toBeUndefined();
      expect(tab.went).toEqual(Array(2).fill(`v${LATEST}/?project=${projects[0].path}`));
      expect(tab.origins).toEqual(Array(2).fill({ from: 'folder' }));
      expect(browser.computer.outside.tree()).toEqual(before);

      tab.picks = null;
      await tab.dialogs.open();
      expect(tab.went).toHaveLength(2);
    });

    it('sets a project up in an empty one, offers to open one that is a project, and refuses any other', async () => {
      tab.picks = 'empty';
      await tab.dialogs.create();
      expect(Object.keys(browser.computer.outside.tree()).filter((path) => path.startsWith('empty/'))).toHaveLength(5);
      expect(tab.went).toHaveLength(1);

      tab.picks = 'photos';
      await expect(tab.dialogs.create()).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('is not empty') });
      tab.picks = 'lamp';
      tab.agrees = false;
      await tab.dialogs.create();
      expect(tab.questions.at(-1).title).toBe('This folder already holds a FluidCAD project');
      expect(tab.went).toHaveLength(1);
      tab.agrees = true;
      await tab.dialogs.create();
      expect(tab.went).toHaveLength(2);
      expect(browser.computer.outside.tree()['lamp/a.part.js']).toBe('a');
    });

    it('asks for one again whose permission is over', async () => {
      tab.picks = 'lamp';
      await tab.dialogs.open();
      const [{ path }] = await tab.projects();
      browser.computer.permission = 'prompt';
      expect(await tab.projects()).toMatchObject([{ name: 'lamp', folder: 'locked', engine: null }]);

      browser.computer.answer = 'denied';
      await expect(tab.host.open(path)).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('until you allow') });
      expect(tab.went).toHaveLength(1);
      browser.computer.permission = 'prompt';
      browser.computer.answer = 'granted';
      await tab.host.open(path);
      expect(tab.went).toHaveLength(2);
    });

    it('offers to forget one that is gone', async () => {
      tab.picks = 'lamp';
      await tab.dialogs.open();
      browser.computer.outside.rename('lamp', 'desk-lamp');
      const [project] = await tab.projects();
      expect(project).toMatchObject({ name: 'lamp', folder: 'gone' });
      tab.agrees = false;
      await tab.host.open(project.path);
      expect(tab.questions.at(-1).title).toBe('“lamp” was not found');
      expect(await tab.projects()).toHaveLength(1);
      tab.agrees = true;
      await tab.host.open(project.path);
      expect(await tab.projects()).toEqual([]);
      expect(tab.went).toHaveLength(1);
      expect(browser.computer.outside.exists('desk-lamp/a.part.js')).toBe(true);
    });

    it('unpacks a project file into an empty one', async () => {
      const file = await fileOf('Desk.zip', { 'init.js': 'i', 'parts/a.part.js': 'a' });
      tab.picks = 'empty';
      await tab.host.projectFiles.open(file);
      expect(tab.questions[0].title).toBe('Where should “Desk” go?');
      expect(browser.computer.outside.tree()).toMatchObject({ 'empty/init.js': 'i', 'empty/parts/a.part.js': 'a' });
      expect(await tab.projects()).toMatchObject([{ name: 'empty', folder: 'ready' }]);
      expect(browser.storage.outside.tree()).toEqual({});

      const before = browser.computer.outside.tree();
      tab.picks = 'photos';
      await expect(tab.host.projectFiles.open(file)).rejects.toMatchObject({ name: 'Refusal', message: expect.stringContaining('already has other files in it (a.png)') });
      tab.agrees = false;
      await tab.host.projectFiles.open(file);
      expect(browser.computer.outside.tree()).toEqual(before);
      expect(tab.went).toHaveLength(1);
      expect(tab.states.at(-1)).toBe('home');
    });

    it('still lists what is in the browser\'s storage', async () => {
      const { id } = await new StoredProjects(browser.storage.handle(), browser.projects).create('Older', { files: new Map([['init.js', bytes('')]]), directories: new Set() });
      expect(await tab.projects()).toMatchObject([{ name: 'Older', path: id, stored: { downloadedAt: null } }]);
      await tab.host.open(id);
      expect(tab.went).toEqual([`v${LATEST}/?project=${id}`]);
    });
  });
});
