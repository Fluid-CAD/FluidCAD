import { holdsProject } from '../../launcher/src/projects/folder-kind.ts';
import { PROJECT_CONFIG_FILENAME, parseProjectUnit } from '../../server/src/project-config.ts';
import type { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { PickedFolders, type PickedFolderRecord } from '../../server/src/project-store/picked-folders.ts';
import { ProjectArchive, type ProjectContents } from '../../server/src/project-store/project-archive.ts';
import type { ProjectDrafts } from '../../server/src/project-store/project-drafts.ts';
import type { ProjectThumbnails, ThumbnailRecord } from '../../server/src/project-store/project-thumbnails.ts';
import { StorageUnavailableError, StoredProjects, type StoredProjectRecord } from '../../server/src/project-store/stored-projects.ts';
import { WriterLock } from '../../server/src/project-store/writer-lock.ts';
import {
  START_SCREEN_PROTOCOL,
  type ActionResult,
  type ApplyPinResult,
  type Appearance,
  type HelloReply,
  type EngineOptions,
  type HostLack,
  type OpeningStatus,
  type ProjectDialogs,
  type ProjectFileOpener,
  type ProjectSamples,
  type ProjectStorage,
  type Question,
  type StartFeed,
  type StartProject,
  type StartProjectList,
  type StartScreenHost,
  type WindowState,
} from '../../ui/src/start/host';
import { Refusal } from '../../ui/src/start/problem';
import { SAMPLES, SampleAddresses } from '../samples/catalog.ts';
import { EngineVersions } from './engine-versions.ts';
import { Persistence } from './persistence.ts';
import { readConfigFile, sampleProject, scaffold, type ProjectConfigFile } from './project-config-file.ts';
import { ProjectFolder } from './project-folder.ts';
import { START_CHANNEL } from './start-channel.ts';
import { UpgradeOffers } from './upgrade-offers.ts';
import { Words } from './words.ts';

/** What the host needs of the browser and its page. */
export interface WebStartParts {
  /** The projects in the browser's own storage, or why there are none. */
  stored: StoredProjects | StorageUnavailableError;
  /** The folders the user picked, null where a browser has no folder picker. */
  folders: PickedFolders | null;
  thumbnails: ProjectThumbnails;
  drafts: ProjectDrafts;
  preferences: AppPreferences;
  versions: EngineVersions;
  /** The texts of a sample's files by path, from the site. */
  sampleFiles(id: string): Promise<Record<string, string>>;
  /** Rejects with an `AbortError` when the user picks none. */
  pickFolder(): Promise<FileSystemDirectoryHandle>;
  /** Leaves the page for this address, relative to it. */
  go(address: string): void;
  /** Hands the user a file. */
  save(file: Blob, name: string): void;
  persistence: Pick<StorageManager, 'persist' | 'persisted'>;
  /** The page leaves for a project, which it had from there. */
  opened(origin: ProjectOrigin): void;
}

/** How the user came by a project they open; `sample` is the id of one of ours. */
export type ProjectOrigin = { from: 'recent' | 'new' | 'folder' | 'zip' } | { from: 'sample'; sample: string };

/** A project, wherever it is kept, as far as opening it goes. */
interface Openable {
  id: string;
  name: string;
  read(path: string): Promise<Uint8Array | null>;
  files(): Promise<string[]>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}

const THEMES = ['fluidcad-dark', 'fluidcad-light'];
const NOT_PERSISTENT_NOTICE = 'browser-storage-not-persistent';
const isText = (value: unknown): value is string => typeof value === 'string';
const isIds = (value: unknown): value is Record<string, string> => typeof value === 'object' && value !== null && Object.values(value).every(isText);

/**
 * The web app's side of the start screen, with no server behind it: projects
 * are folders the user picks where the browser can, and are kept in the
 * browser's own storage elsewhere. Projects that are in that storage are
 * listed in any case. A project's {@link StartProject.path} is its id.
 */
export class WebStartHost implements StartScreenHost {
  readonly lacks: ReadonlySet<HostLack>;
  readonly dialogs: ProjectDialogs;
  readonly projectFiles: ProjectFileOpener = { accept: `${ProjectArchive.EXTENSION},application/zip`, open: (file) => this.openFile(file) };
  readonly storage: ProjectStorage = {
    download: (id) => this.download(id),
    rename: (id, name) => this.withStored(id, async (stored) => void await stored.rename(id, name)),
    delete: (id) => this.withStored(id, async (stored) => {
      await stored.delete(id);
      await this.dropWhatWasKeptOf(id);
    }),
  };

  /** Their copies are kept in the browser, so there are none where it keeps nothing. */
  readonly samples?: ProjectSamples;

  readonly links = [
    { label: 'Documentation', url: 'https://fluidcad.io/docs/introduction/' },
    { label: 'Privacy', url: 'privacy/' },
    // The engine's kernel, whose licence asks that its source can be had.
    { label: 'OpenCascade source', url: 'https://github.com/Fluid-CAD/opencascade.js' },
  ];

  /** Null where the browser keeps none; the page says so when there are no folders either. */
  private readonly stored: StoredProjects | null;
  /** Other tabs with this page, and those with a project open. */
  private readonly channel = new BroadcastChannel(START_CHANNEL);
  private readonly persistence: Persistence;
  /** The addresses the pictures were given in this page, by project, with when each was taken. */
  private readonly pictures = new Map<string, { url: string; takenAt: number }>();
  /** Told by `onQuestion`, which the page calls first of all. */
  private ask: (question: Question) => Promise<boolean> = async () => false;
  private tellState: (state: WindowState) => void = () => {};
  private tellChanged: () => void = () => {};
  /** Ends the opening under way. */
  private opening = new AbortController();

  constructor(private readonly parts: WebStartParts) {
    this.stored = parts.stored instanceof StoredProjects ? parts.stored : null;
    this.lacks = new Set<HostLack>(['engine-comparison', 'packages', 'closing', ...(parts.versions.all.length > 1 ? [] : ['engine-choice' as const])]);
    this.samples = this.stored ? {
      all: SAMPLES.map(({ id, title, description }) => ({ id, title, description, picture: SampleAddresses.pictureOf(id) })),
      open: (id) => this.openSample(id),
    } : undefined;
    this.persistence = new Persistence(parts.persistence, parts.preferences);
    this.dialogs = parts.folders
      ? { kind: 'native', open: () => this.pickAndOpen(), create: () => this.createInFolder() }
      : { kind: 'name', create: (name) => this.createStored(name) };
  }

  async hello(protocol: number): Promise<HelloReply> {
    return { ok: protocol === START_SCREEN_PROTOCOL, appVersion: this.parts.versions.latest, platform: 'web', projectsRoot: null, home: '' };
  }

  async windowState(): Promise<WindowState> {
    return { phase: 'home' };
  }

  onWindowState(handler: (state: WindowState) => void): void {
    this.tellState = handler;
  }

  onChanged(handler: () => void): void {
    this.tellChanged = handler;
    this.channel.onmessage = () => handler();
  }

  onQuestion(ask: (question: Question) => Promise<boolean>): void {
    this.ask = ask;
  }

  // No launcher is there to ask for anything, or to compare engines.
  onCommand(): void {}
  onUpgradeProgress(): void {}

  async cancelOpen(): Promise<void> {
    this.opening.abort();
    this.tellState({ phase: 'home' });
  }

  async retryOpen(): Promise<void> {
    await this.cancelOpen();
  }

  /** The user came back to this very page, which left while it said that a project opens. */
  returned(): void {
    this.tellState({ phase: 'home' });
    this.tellChanged();
  }

  async appearance(): Promise<Appearance> {
    const theme = await this.parts.preferences.get('theme', isText);
    return { theme: THEMES.includes(theme) ? theme : THEMES[0] };
  }

  async feed(): Promise<StartFeed> {
    const notifications: StartFeed['notifications'] = [];
    if (await this.mayLoseProjects() && !(await this.parts.preferences.dismissedNotices()).includes(NOT_PERSISTENT_NOTICE)) {
      notifications.push({ id: NOT_PERSISTENT_NOTICE, body: Words.NOT_PERSISTENT, expiresAt: null, minVersion: null });
    }
    return { tutorials: [], notifications };
  }

  dismissNotification(id: string): Promise<void> {
    return this.parts.preferences.dismissNotice(id);
  }

  async openLink(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener');
  }

  async close(): Promise<ActionResult> {
    return { ok: false, error: 'Close the tab the project is open in.' };
  }

  async engineOptions(id: string): Promise<EngineOptions> {
    const { versions } = this.parts;
    const project = await this.openable(id);
    const { engine } = await this.worded(project.name, () => readConfigFile((path) => project.read(path)));
    return {
      current: engine,
      currentSource: engine === null ? null : 'pin',
      latest: versions.latest,
      choices: versions.all.map((version) => ({ version, builtin: version === versions.latest, installed: true })),
    };
  }

  async previewUpgrade(): Promise<never> {
    throw new Refusal('Engine versions are compared in the desktop app.');
  }

  async applyPin(id: string, version: string): Promise<ApplyPinResult> {
    const project = await this.openable(id);
    await this.worded(project.name, async () => this.moveTo(project, await readConfigFile((path) => project.read(path)), version));
    this.changed();
    return { ok: true };
  }

  async list(): Promise<StartProjectList> {
    const { stored, folders } = this.parts;
    if (stored instanceof StorageUnavailableError && folders === null) {
      return { projects: [], unavailable: Words.unavailable(stored.reason) };
    }
    const [inBrowser, picked, open, thumbnails] = await Promise.all([
      this.stored?.list() ?? [], folders?.list() ?? [], WriterLock.taken(), this.parts.thumbnails.all(),
    ]);
    if (inBrowser.length > 0) {
      void this.persistence.seeTo();
    }
    const projects = await Promise.all([
      ...inBrowser.map((record) => this.storedProject(record, open.has(record.id))),
      ...picked.map((record) => this.pickedProject(record, open.has(record.id))),
    ]);
    return { projects: projects.map((project) => ({ ...project, thumbnail: this.pictureOf(thumbnails.get(project.path)) })) };
  }

  /** The versions the projects here are on, of which a copy is to stay. A folder the browser asks about first is as it was last seen. */
  async pinnedVersions(): Promise<string[]> {
    const seen = await this.seenPins();
    const pins: Record<string, string> = {};
    for (const { path, engine, folder } of (await this.list()).projects) {
      const pin = folder === 'locked' ? seen[path] : engine;
      if (pin) {
        pins[path] = pin;
      }
    }
    await this.parts.preferences.set('project-pins', pins);
    return [...new Set(Object.values(pins))];
  }

  private async seenPins(): Promise<Record<string, string>> {
    return await this.parts.preferences.get('project-pins', isIds) ?? {};
  }

  private pictureOf(record: ThumbnailRecord | undefined): string | null {
    if (record === undefined) {
      return null;
    }
    const known = this.pictures.get(record.id);
    if (known?.takenAt === record.takenAt) {
      return known.url;
    }
    if (known) {
      URL.revokeObjectURL(known.url);
    }
    const url = URL.createObjectURL(record.picture);
    this.pictures.set(record.id, { url, takenAt: record.takenAt });
    return url;
  }

  private async storedProject(record: StoredProjectRecord, isOpen: boolean): Promise<StartProject> {
    const config = await readConfigFile((path) => this.stored.readFile(record.id, path)).catch((): null => null);
    return {
      ...this.project(record, config, isOpen),
      stored: {
        downloadedAt: record.downloadedAt === null ? null : new Date(record.downloadedAt).toISOString(),
        hasUndownloadedWork: StoredProjects.hasUndownloadedWork(record),
      },
    };
  }

  private async pickedProject(record: PickedFolderRecord, isOpen: boolean): Promise<StartProject> {
    const permission = await PickedFolders.permissionOf(record.handle).catch((): PermissionState => 'prompt');
    if (permission !== 'granted') {
      return { ...this.project(record, null, isOpen), folder: 'locked' };
    }
    const folder = new ProjectFolder(record.handle);
    const isThere = await folder.isThere().catch(() => true);
    const config = isThere ? await readConfigFile((path) => folder.read(path)).catch((): null => null) : null;
    return { ...this.project(record, config, isOpen), folder: isThere ? 'ready' : 'gone' };
  }

  private project({ id, name, openedAt }: { id: string; name: string; openedAt: number }, config: ProjectConfigFile | null, isOpen: boolean): StartProject {
    const engine = config?.engine ?? null;
    return {
      path: id,
      name,
      engine,
      engineSource: engine === null ? null : 'pin',
      latest: engine === this.parts.versions.latest,
      upgradeTo: this.parts.versions.upgradeFor(engine),
      lastOpenedAt: new Date(openedAt).toISOString(),
      open: isOpen,
      thumbnail: null,
      package: config?.package ?? null,
    };
  }

  async open(id: string, origin: ProjectOrigin = { from: 'recent' }): Promise<void> {
    const picked = await this.pickedRecord(id);
    await (picked ? this.openPicked(picked, origin) : this.openIn(await this.storedOpenable(id), origin));
  }

  private async openPicked(record: PickedFolderRecord, origin: ProjectOrigin): Promise<void> {
    const { id, name, handle } = record;
    await this.allow(record);
    if (!await this.worded(name, () => new ProjectFolder(handle).isThere())) {
      if (await this.ask(Words.folderGone(name))) {
        await this.forget(id);
      }
      this.changed();
      return;
    }
    await this.openIn(WebStartHost.pickedOpenable(record), origin);
  }

  /** The project with this id, wherever it is; a browser that has to ask the user for its folder does so now. */
  private async openable(id: string): Promise<Openable> {
    const picked = await this.pickedRecord(id);
    if (!picked) {
      return this.storedOpenable(id);
    }
    await this.allow(picked);
    return WebStartHost.pickedOpenable(picked);
  }

  private async pickedRecord(id: string): Promise<PickedFolderRecord | undefined> {
    return (await this.parts.folders?.list() ?? []).find((record) => record.id === id);
  }

  private async allow({ name, handle }: PickedFolderRecord): Promise<void> {
    const isAllowed = await this.worded(name, async () => (await PickedFolders.askPermission(handle)) === 'granted');
    if (!isAllowed) {
      throw new Refusal(`“${name}” stays closed until you allow this page to use its folder. Open it again to be asked once more.`);
    }
  }

  private static pickedOpenable({ id, name, handle }: PickedFolderRecord): Openable {
    const folder = new ProjectFolder(handle);
    return {
      id,
      name,
      read: (path) => folder.read(path),
      files: () => folder.files(),
      write: (path, bytes) => WriterLock.whileFree(id, () => folder.write(path, bytes)),
    };
  }

  private async storedOpenable(id: string): Promise<Openable> {
    const record = (await this.stored?.list() ?? []).find((candidate) => candidate.id === id);
    if (!record) {
      this.changed();
      throw new Refusal('That project is no longer in this browser. It was deleted in another tab.');
    }
    return {
      id,
      name: record.name,
      read: (path) => this.stored.readFile(id, path),
      files: () => this.stored.listTop(id),
      write: (path, bytes) => this.stored.writeFile(id, path, bytes),
    };
  }

  /** Goes to the editor of the version the project is pinned to, pinning one that has no pin as every launcher does. */
  private async openIn(project: Openable, origin: ProjectOrigin): Promise<void> {
    const { name } = project;
    const version = await this.worded(name, async () => {
      const config = await readConfigFile((path) => project.read(path));
      const { versions } = this.parts;
      const route = versions.route(config.engine);
      if (route.kind === 'too-new') {
        throw Words.tooNew(name, config.engine, versions.latest);
      }
      if (route.kind === 'move') {
        if (!await this.ask(Words.moveEngine(name, config.engine, route.version))) {
          return null;
        }
        await this.moveTo(project, config, route.version);
      } else if (config.engine === null) {
        await this.pin(project, config, route.version);
      }
      return route.version;
    });
    if (version !== null) {
      await this.parts.preferences.set('project-pins', { ...await this.seenPins(), [project.id]: version });
      this.show(name, { step: 'starting', version, source: 'builtin' });
      this.parts.opened(origin);
      this.parts.go(EngineVersions.addressOf(version, project.id));
    }
  }

  private async moveTo(project: Openable, config: ProjectConfigFile, version: string): Promise<void> {
    const moved = config.pinnedTo(version);
    if (moved === null) {
      throw Words.brokenConfig(project.name);
    }
    await project.write(PROJECT_CONFIG_FILENAME, moved);
  }

  /** A folder with no model at its top may be anything, and gets no file of ours. */
  private async pin(project: Openable, config: ProjectConfigFile, version: string): Promise<void> {
    const pinned = config.pinnedTo(version);
    if (pinned === null || !holdsModel(await project.files())) {
      return;
    }
    try {
      await project.write(PROJECT_CONFIG_FILENAME, pinned);
    } catch {
      // It is open elsewhere, or read-only: it opens without a pin.
    }
  }

  async forget(id: string): Promise<void> {
    await this.parts.folders?.forget(id);
    await this.dropWhatWasKeptOf(id);
  }

  /** What this browser had of a project beside its files. */
  private async dropWhatWasKeptOf(id: string): Promise<void> {
    await Promise.all([this.parts.thumbnails.drop(id), this.parts.drafts.dropAll(id), new UpgradeOffers(this.parts.preferences).forget(id)]);
  }

  /** Open Project, where there is a folder picker. */
  private async pickAndOpen(): Promise<void> {
    const handle = await this.pick();
    if (handle === null) {
      return;
    }
    const kind = await this.worded(handle.name, () => new ProjectFolder(handle).kind());
    if (kind !== 'project') {
      throw Words.notAProjectFolder(handle.name, kind === 'empty');
    }
    await this.rememberAndOpen(handle, { from: 'folder' });
  }

  /** New Project, where there is a folder picker. */
  private async createInFolder(): Promise<void> {
    const handle = await this.pick();
    if (handle === null) {
      return;
    }
    const folder = new ProjectFolder(handle);
    const kind = await this.worded(handle.name, () => folder.kind());
    if (kind === 'not-empty') {
      throw Words.newNeedsEmptyFolder(handle.name);
    }
    if (kind === 'project') {
      if (!await this.ask(Words.alreadyAProject(handle.name))) {
        return;
      }
    } else {
      const contents = await this.scaffold();
      await this.worded(handle.name, () => this.alone(handle, () => folder.fill(contents)));
    }
    await this.rememberAndOpen(handle, { from: kind === 'project' ? 'folder' : 'new' });
  }

  /** New Project in the browser's own storage. */
  private async createStored(name: string): Promise<void> {
    const contents = await this.scaffold();
    const { id } = await this.worded(name, () => this.stored.create(name, contents));
    this.changed();
    await this.open(id, { from: 'new' });
  }

  /** Opens the copy the user has of the sample, and makes one when they have none, or deleted it. */
  private async openSample(id: string): Promise<void> {
    const { title, main } = SAMPLES.find((sample) => sample.id === id);
    const { preferences, versions } = this.parts;
    const { signal } = (this.opening = new AbortController());
    this.show(title, { step: 'creating' });
    try {
      const copies = await preferences.get('sample-projects', isIds) ?? {};
      let copy = (await this.stored.list()).find((record) => record.id === copies[id])?.id;
      if (copy === undefined) {
        const models = await this.parts.sampleFiles(id).catch((error) => {
          throw Words.sampleNotLoaded(title, error);
        });
        if (signal.aborted) {
          return;
        }
        copy = (await this.worded(title, () => this.stored.create(title, sampleProject(models, main, versions.latest)))).id;
        await preferences.set('sample-projects', { ...copies, [id]: copy });
        this.changed();
      }
      if (!signal.aborted) {
        // The page is as before should the project not open: it is among the others.
        this.tellState({ phase: 'home' });
        await this.open(copy, { from: 'sample', sample: id });
      }
    } catch (error) {
      if (!signal.aborted) {
        this.tellState({ phase: 'home' });
        throw error;
      }
    }
  }

  private async scaffold(): Promise<ProjectContents> {
    const unit = parseProjectUnit(await this.parts.preferences.get('new-project-unit', isText));
    // Millimetres go without saying, as `fluidcad init` has it.
    return scaffold({ unit: unit === 'mm' ? null : unit, engineVersion: this.parts.versions.latest });
  }

  private async openFile(file: File): Promise<void> {
    const name = projectNameOf(file.name);
    const { signal } = (this.opening = new AbortController());
    this.show(name, { step: 'unpacking', written: 0, total: null });
    try {
      await this.worded(file.name, () => (this.parts.folders ? this.unpackToFolder(name, file, signal) : this.unpackToStorage(name, file, signal)));
    } catch (error) {
      if (!signal.aborted) {
        this.tellState({ phase: 'home' });
        throw error;
      }
    }
  }

  private async unpackToStorage(name: string, file: File, signal: AbortSignal): Promise<void> {
    const { id } = await this.stored.import(name, file, (contents) => checkProject(file.name, contents));
    if (signal.aborted) {
      await this.stored.delete(id);
      return;
    }
    this.changed();
    // The page is as before should the project not open: it is among the others.
    this.tellState({ phase: 'home' });
    await this.open(id, { from: 'zip' });
  }

  private async unpackToFolder(name: string, file: File, signal: AbortSignal): Promise<void> {
    const contents = await ProjectArchive.read(file);
    signal.throwIfAborted();
    checkProject(file.name, contents);
    // The question also gives the browser the click it wants before it shows its picker.
    this.tellState({ phase: 'home' });
    const handle = await this.ask(Words.folderForFile(name)) ? await this.pick() : null;
    if (handle === null) {
      return;
    }
    this.show(name, { step: 'unpacking', written: 0, total: contents.files.size });
    await this.worded(handle.name, () => this.alone(handle, () => new ProjectFolder(handle).fill(contents, {
      signal,
      onWritten: (written, total) => !signal.aborted && this.show(name, { step: 'unpacking', written, total }),
    })));
    this.tellState({ phase: 'home' });
    await this.rememberAndOpen(handle, { from: 'zip' });
  }

  private async download(id: string): Promise<void> {
    await this.withStored(id, async (stored, name) => {
      const { archive, at } = await stored.pack(id);
      this.parts.save(archive, ProjectArchive.fileNameOf(name));
      await stored.noteDownloaded(id, at);
    });
  }

  private async withStored(id: string, action: (stored: StoredProjects, name: string) => Promise<void>): Promise<void> {
    const name = (await this.stored.list()).find((record) => record.id === id)?.name ?? 'This project';
    await this.worded(name, () => action(this.stored, name));
    this.changed();
  }

  private async rememberAndOpen(handle: FileSystemDirectoryHandle, origin: ProjectOrigin): Promise<void> {
    const record = await this.worded(handle.name, () => this.parts.folders.remember(handle));
    this.changed();
    await this.openPicked(record, origin);
  }

  /** Writes to a folder that may be known, and then be open in another tab. */
  private async alone<T>(handle: FileSystemDirectoryHandle, write: () => Promise<T>): Promise<T> {
    const known = await this.parts.folders.recordOf(handle);
    return known ? WriterLock.whileFree(known.id, write) : write();
  }

  /** The folder the user picks, null when they pick none. */
  private async pick(): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await this.parts.pickFolder();
    } catch (error) {
      if ((error as DOMException).name === 'AbortError') {
        return null;
      }
      throw error;
    }
  }

  private async worded<T>(name: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      throw Words.of(error, name);
    }
  }

  private show(name: string, status: OpeningStatus): void {
    this.tellState({ phase: 'opening', project: { path: '', name }, status });
  }

  /** Tells this page and the ones in other tabs. */
  private changed(): void {
    this.tellChanged();
    this.channel.postMessage(null);
  }

  /** Whether there are projects the browser was asked to keep, and did not say it would. */
  private async mayLoseProjects(): Promise<boolean> {
    return this.stored !== null && await this.persistence.isRefused() && (await this.stored.list()).length > 0;
  }
}

/** Whether a launcher would pin the project: it has a model file at its top. */
function holdsModel(files: string[]): boolean {
  return holdsProject(files.filter((name) => name !== 'init.js'));
}

/** A project file is of any project the page could have packed: one whose models are all in folders has its config. */
function checkProject(fileName: string, { files }: ProjectContents): void {
  if (!files.has(PROJECT_CONFIG_FILENAME) && !holdsProject([...files.keys()].filter((path) => !path.includes('/')))) {
    throw Words.notAProjectFile(fileName);
  }
}

/** "Lamp" for `Lamp.zip`, and for the `Lamp (1).zip` of a second download. */
function projectNameOf(fileName: string): string {
  return fileName.replace(/\.zip$/i, '').replace(/ ?\(\d+\)$/, '').trim().slice(0, 200) || 'Project';
}
