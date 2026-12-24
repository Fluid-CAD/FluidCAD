import type { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import type { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { FolderWatcher } from '../../server/src/project-store/folder-watcher.ts';
import { ProjectArchive } from '../../server/src/project-store/project-archive.ts';
import type { ProjectDrafts } from '../../server/src/project-store/project-drafts.ts';
import { ProjectStore } from '../../server/src/project-store/project-store.ts';
import type { ProjectThumbnails } from '../../server/src/project-store/project-thumbnails.ts';
import { StorePath } from '../../server/src/project-store/store-path.ts';
import type { StoreState } from '../../server/src/project-store/store-state.ts';
import type { DeliveryResult, DesktopFileFilter } from '../../ui/src/desktop';
import type { Draft, DraftKeeper, KeepingState, KeptProject } from '../../ui/src/project/kept-project';
import { PROJECT_CONFIG_FILENAME } from '../../server/src/project-config.ts';
import { Persistence } from '../start/persistence.ts';
import { readConfigFile } from '../start/project-config-file.ts';
import { saveFile } from '../start/save-file.ts';
import { START_CHANNEL } from '../start/start-channel.ts';
import { Words } from '../start/words.ts';
import { DownloadReminder } from './download-reminder.ts';
import { FileDelivery } from './file-delivery.ts';
import { KeepingWords } from './keeping-words.ts';
import type { KnownProject } from './known-project.ts';
import { ProjectMirror } from './project-mirror.ts';
import { ThumbnailTaker } from './thumbnail-taker.ts';

export interface ProjectSessionParts {
  project: KnownProject;
  files: MemoryFiles;
  drafts: ProjectDrafts;
  thumbnails: ProjectThumbnails;
  preferences: AppPreferences;
  /** Has the browser give up what of the app it could download again. */
  makeRoom(): Promise<void>;
  /** Leaves for the start page. */
  goToStart(): void;
}

const SAVED: StoreState = { status: 'saved', waiting: 0, stored: 0, unsaved: [], blocked: null };
/** What of a project is the editor's own: which tabs are open, say. Another program's version of it is not worth a question. */
const OWN_FOLDER = '.fluidcad';
/** After the last change: the record of a project is written behind its files. */
const COPY_SETTLES_MS = 300;
const REMIND_EVERY_MS = 60_000;
/** The longest the way to the start page waits for what is still to be stored; the browser then asks the user. */
const LEAVE_PATIENCE_MS = 5_000;

/**
 * A project open in this tab, from its files to what the user is told of
 * them. It is the page that stores them, not the engine: an engine that is
 * busy, hangs or is gone keeps nothing from being stored, and only a page can
 * ask the user for a folder, or keep a tab from closing.
 */
export class ProjectSession implements KeptProject {
  readonly name: string;
  readonly mirror: ProjectMirror;
  readonly drafts: DraftKeeper;
  private readonly project: KnownProject;
  private readonly files: MemoryFiles;
  private readonly reminder: DownloadReminder;
  private readonly pictures: ThumbnailTaker;
  private readonly startPages = new BroadcastChannel(START_CHANNEL);
  private store: ProjectStore | null = null;
  private watcher: FolderWatcher | null = null;
  private stored: StoreState = SAVED;
  private copy: KeepingState['copy'] = null;
  private copyTimer = 0;
  private readonly settling = new Set<string>();
  private readonly listeners: (() => void)[] = [];
  private readonly storedListeners: (() => void)[] = [];
  private tell: ((message: string) => void) | null = null;
  private readonly untold: string[] = [];
  private unsavedText: Parameters<DraftKeeper['beforeLeaving']>[0] | null = null;
  private hasMadeRoom = false;
  private opening: Promise<void> | null = null;
  /** Another tab has the project: nothing of it is this one's to change, the drafts neither. */
  private isOver = false;

  constructor(private readonly parts: ProjectSessionParts) {
    this.project = parts.project;
    this.files = parts.files;
    this.name = parts.project.name;
    this.mirror = new ProjectMirror(parts.files, ProjectStore.rootOf(this.project.id), (path) => this.store?.distrust(path), (path) => this.whyNotStored(path));
    this.reminder = new DownloadReminder(parts.preferences);
    this.pictures = new ThumbnailTaker(async (picture) => {
      await parts.thumbnails.keep(this.project.id, picture);
      this.announce();
    });
    this.drafts = this.draftKeeper();
  }

  /** Reads the project. The caller has its `WriterLock`. Resolves with whether this tab still has it by then. */
  async open(): Promise<boolean> {
    this.opening = this.read();
    await this.opening;
    return !this.isOver;
  }

  private async read(): Promise<void> {
    this.store = await this.project.openStore({
      files: this.files,
      onState: (state) => this.noteState(state),
      onAdopted: (path) => this.mirror.adopted(path),
      onFileEvent: (event, origin) => origin === 'outside' && this.noteOutside(event),
      onFolderKept: (path) => this.say(`The folder ${path} is still there: it holds files this page is not shown.`),
    });
    this.noteState(this.store.state);
    const { unreadable } = this.store;
    if (unreadable.size > 0) {
      this.say(`These files could not be read, and are not shown: ${[...unreadable.keys()].slice(0, 5).join(', ')}.`);
    }
    if (this.project.place.kind === 'folder') {
      this.watcher = await FolderWatcher.start(this.store);
    } else {
      void new Persistence(navigator.storage, this.parts.preferences).seeTo();
    }
    this.watchPage();
    await this.reminder.begin();
    await this.refreshCopy();
    this.announce();
  }

  get id(): string {
    return this.project.id;
  }

  get state(): KeepingState {
    const { status, waiting, unsaved, blocked } = this.stored;
    const { place } = this.project;
    return {
      place,
      status,
      waiting,
      unsaved: unsaved.map(({ path, reason, message, conflict }) => ({ path, why: KeepingWords.whyNotStored(reason, message), conflict: conflict ?? null })),
      blocked: KeepingWords.blocked(blocked, place.kind === 'folder' ? place.name : this.name),
      copy: this.copy,
      isReminderDue: this.reminder.isDue(this.copy),
    };
  }

  /** Files the project does not have as this tab does. */
  get unsavedPaths(): string[] {
    return this.stored.unsaved.map(({ path }) => path);
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  onTell(listener: (message: string) => void): void {
    this.tell = listener;
    this.untold.splice(0).forEach(listener);
  }

  async retry(): Promise<void> {
    if (await this.project.askPermission()) {
      await this.store.retry();
      await this.watcher?.reconcile();
    }
  }

  async settle(path: string, keep: 'ours' | 'theirs'): Promise<void> {
    await this.store.resolveConflict(path, keep);
  }

  async download(): Promise<void> {
    await this.store.flush();
    // Also waits for the record of what was just stored, whose time must not be after this file's.
    await this.refreshCopy();
    const at = Date.now();
    // Of the page's files rather than the stored ones, which may lack some.
    saveFile(await ProjectArchive.pack(this.files, this.mirror.root), ProjectArchive.fileNameOf(this.name));
    if (this.isOver) {
      // The user has this tab's version now, which is not the project's.
      this.stored = SAVED;
      return;
    }
    await this.project.noteDownloaded(at);
    await this.refreshCopy();
    this.announce();
  }

  snooze(): void {
    this.reminder.snooze();
    this.changed();
  }

  async leave(): Promise<void> {
    await this.beforeLeaving();
    this.parts.goToStart();
  }

  private async beforeLeaving(): Promise<void> {
    await this.pictures.take();
    await Promise.race([
      Promise.all([this.unsavedText?.flush(), this.store.flush()]),
      new Promise((resolve) => setTimeout(resolve, LEAVE_PATIENCE_MS)),
    ]);
  }

  /** The version of the app the project is pinned to, null without a pin. */
  async pin(): Promise<string | null> {
    return (await readConfigFile(this.readFile)).engine;
  }

  /** Has the project pinned to `version`, for the caller to leave for that then. Rejects, with everything as it was, when that cannot be stored. */
  async moveTo(version: string): Promise<void> {
    const before = await this.readFile(PROJECT_CONFIG_FILENAME);
    const moved = (await readConfigFile(this.readFile)).pinnedTo(version);
    if (moved === null) {
      throw Words.brokenConfig(this.name);
    }
    const path = `${this.mirror.root}/${PROJECT_CONFIG_FILENAME}`;
    this.files.write(path, moved);
    await this.beforeLeaving();
    if (!this.isStored(PROJECT_CONFIG_FILENAME, new TextDecoder().decode(moved))) {
      if (before === null) {
        this.files.removeFile(path);
      } else {
        this.files.write(path, before);
      }
      throw Words.notMoved(this.name);
    }
  }

  private readonly readFile = async (path: string): Promise<Uint8Array | null> => {
    const absPath = `${this.mirror.root}/${path}`;
    return this.files.stat(absPath)?.kind === 'file' ? this.files.readBytes(absPath) : null;
  };

  deliver(file: Blob, name: string, filters: DesktopFileFilter[]): Promise<DeliveryResult> {
    return FileDelivery.deliver(file, name, filters);
  }

  shown(capture: () => Promise<Blob>): void {
    this.pictures.shown(capture);
  }

  /** Another tab asked for the project: stores what is left, for that tab to find, and does nothing to it from then on. */
  async giveUp(): Promise<void> {
    await this.opening?.catch(() => {});
    this.watcher?.stop();
    await this.unsavedText?.flush();
    this.isOver = true;
    this.stored = await this.store?.close() ?? SAVED;
  }

  /** Another tab took the project, as this one did not answer. */
  stop(): void {
    this.isOver = true;
    this.watcher?.stop();
    this.store?.stop();
    const { unsaved } = this.stored;
    this.stored = { ...this.stored, status: unsaved.length > 0 ? 'failed' : 'saved' };
  }

  /**
   * Without the file's time: by it the editor tells its own writes, and what
   * another program made may well be older than those, a checkout's or the
   * side of a conflict the user took.
   */
  private noteOutside({ mtimeMs: _, ...event }: ProjectFileEvent): void {
    this.mirror.event(event);
  }

  private noteState(state: StoreState): void {
    this.stored = state;
    this.settleOwn(state);
    void this.makeRoomFor(state);
    if (state.waiting === 0) {
      this.storedListeners.forEach((listener) => listener());
    }
    window.clearTimeout(this.copyTimer);
    this.copyTimer = window.setTimeout(() => void this.refreshCopy(), COPY_SETTLES_MS);
    this.changed();
  }

  private settleOwn({ unsaved }: StoreState): void {
    for (const { path, reason } of unsaved) {
      if (reason === 'conflict' && StorePath.isIn(OWN_FOLDER, path) && !this.settling.has(path)) {
        this.settling.add(path);
        // Once the store is done telling of its state.
        queueMicrotask(() => void this.store.resolveConflict(path, 'ours').finally(() => this.settling.delete(path)));
      }
    }
  }

  /** The browser is full: what it holds of the app goes before anything of the user's stays unsaved. */
  private async makeRoomFor({ unsaved }: StoreState): Promise<void> {
    if (this.hasMadeRoom || !unsaved.some(({ reason }) => reason === 'quota')) {
      return;
    }
    this.hasMadeRoom = true;
    await this.parts.makeRoom();
    await this.store?.retry();
  }

  private async refreshCopy(): Promise<void> {
    this.copy = await this.project.copy().catch(() => this.copy);
    this.changed();
  }

  private watchPage(): void {
    window.addEventListener('focus', () => void this.lookAgain());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void this.unsavedText?.flush();
      }
    });
    window.addEventListener('pagehide', () => void this.unsavedText?.flush());
    window.addEventListener('beforeunload', (event) => {
      if (this.stored.status !== 'saved' || this.unsavedText?.isBehind()) {
        void this.unsavedText?.flush();
        event.preventDefault();
      }
    });
    window.setInterval(() => this.changed(), REMIND_EVERY_MS);
  }

  /** The user is back from wherever they were: another editor, a folder dialog, the browser's settings. */
  private async lookAgain(): Promise<void> {
    if (this.stored.blocked !== null && await this.project.isAllowed()) {
      await this.store.retry();
    }
    await this.watcher?.reconcile();
  }

  private draftKeeper(): DraftKeeper {
    const { drafts, project } = this.parts;
    return {
      all: () => drafts.of(project.id),
      keep: async (draft: Draft) => { this.isOver || await drafts.keep(project.id, draft); },
      drop: async (path) => { this.isOver || await drafts.drop(project.id, path); },
      isStored: (path, text) => this.isStored(path, text),
      onStored: (listener) => this.storedListeners.push(listener),
      beforeLeaving: (keeper) => { this.unsavedText = keeper; },
    };
  }

  private isStored(path: string, text: string): boolean {
    const { waiting, blocked, unsaved } = this.stored;
    const absPath = `${this.mirror.root}/${path}`;
    return waiting === 0 && blocked === null && !unsaved.some((file) => file.path === path)
      && this.files.stat(absPath)?.kind === 'file' && this.files.readText(absPath) === text;
  }

  private async whyNotStored(path: string): Promise<string | null> {
    if (this.isOver) {
      return 'the project was opened in another tab.';
    }
    const file = (await this.store.flush()).unsaved.find((unsaved) => unsaved.path === path);
    return file ? KeepingWords.whyNotStored(file.reason, file.message) : null;
  }

  private changed(): void {
    this.listeners.forEach((listener) => listener());
  }

  private say(message: string): void {
    if (this.tell) {
      this.tell(message);
    } else {
      this.untold.push(message);
    }
  }

  /** The start page, in whichever tab, lists the project as it is now. */
  private announce(): void {
    this.startPages.postMessage(null);
  }
}
