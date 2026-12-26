import './server-platform.ts';
import { browserFiles } from '../../lib/dist/platform/browser.js';
import { AppPreferences } from '../../server/src/project-store/app-preferences.ts';
import { PickedFolders } from '../../server/src/project-store/picked-folders.ts';
import { ProjectDrafts } from '../../server/src/project-store/project-drafts.ts';
import { ProjectThumbnails } from '../../server/src/project-store/project-thumbnails.ts';
import { StorageUnavailableError, StoredProjects } from '../../server/src/project-store/stored-projects.ts';
import { WriterLock, type WriterState } from '../../server/src/project-store/writer-lock.ts';
import { setKeptProject, type KeptProject } from '../../ui/src/project/kept-project';
import { PageMessage } from '../../ui/src/project/page-message';
import { LoadingOverlay } from '../../ui/src/ui/loading-overlay';
import { EarlyTheme } from '../start/early-theme.ts';
import { EngineVersions } from '../start/engine-versions.ts';
import { OfflineCopy } from '../start/offline-copy.ts';
import { EngineWatch } from '../usage/engine-watch.ts';
import { UsageCollector } from '../usage/usage-collector.ts';
import { UsageNote } from '../usage/usage-note.ts';
import { UsageReporter } from '../usage/usage-reporter.ts';
import { EngineNotice } from './engine-notice.ts';
import { FrameShells } from './frame-shells.ts';
import { KeepingWords } from './keeping-words.ts';
import { KnownProjects, type KnownProject } from './known-project.ts';
import type { ProjectMirror } from './project-mirror.ts';
import { ProjectSession } from './project-session.ts';
import { ProjectVersion } from './project-version.ts';
import { UnkeptProject } from './unkept-project.ts';
import { WebEngine } from './web-engine.ts';

/** Set by a tab that lost its project and wants it back, for its next start to ask for it at once. */
const TAKE_KEY = 'fluidcad-take-over';

/**
 * The editor where no server is behind it (`ui/web.html`): it opens the
 * project its address names, starts the engine in a worker, and only once
 * that answers loads the page the desktop has, which then finds its engine
 * as it does there. Without a project it is the start page's turn.
 */
class EditorPage {
  private readonly container = document.getElementById('fluidcad-viewer');
  private readonly loading = new LoadingOverlay(this.container);
  private readonly message = new PageMessage(this.container);
  private readonly toStart = { label: 'All projects', run: () => EditorPage.goToStart() };
  private readonly offline = new OfflineCopy(EditorPage.startPage());
  private session: ProjectSession | null = null;
  private engine: WebEngine | null = null;

  async boot(): Promise<void> {
    EarlyTheme.follow();
    const id = new URLSearchParams(location.search).get('project');
    if (window.fluidcadProject) {
      const { name, files } = window.fluidcadProject;
      await this.run(new UnkeptProject(name, files, browserFiles, EditorPage.goToStart));
    } else if (id === null) {
      location.replace(EditorPage.startPage());
    } else {
      await this.openStored(id);
    }
  }

  private async openStored(id: string): Promise<void> {
    const stored = await StoredProjects.open().catch((error) => {
      if (error instanceof StorageUnavailableError) {
        return error;
      }
      throw error;
    });
    const folders = 'showDirectoryPicker' in window ? new PickedFolders() : null;
    const known = new KnownProjects(stored instanceof StoredProjects ? stored : null, folders);
    const project = await known.find(id);
    if (project === null) {
      const why = stored instanceof StorageUnavailableError ? KeepingWords.unavailable(stored.reason) : KeepingWords.unknown();
      this.say({ ...why, actions: [this.toStart] });
      return;
    }
    document.title = `${project.name} - FluidCAD`;
    await this.permission(project);
    await this.alone(project);
    await this.openProject(project);
  }

  /** Resolves once the project's files may be used. A browser asks the user only on a click. */
  private async permission(project: KnownProject): Promise<void> {
    if (await project.isAllowed()) {
      return;
    }
    await new Promise<void>((resolve) => {
      this.say({
        ...KeepingWords.notAllowed(project.name),
        actions: [{ label: 'Allow access', run: async () => await project.askPermission() && resolve() }, this.toStart],
      });
    });
    this.message.hide();
  }

  /** Resolves once this tab alone has the project: at once, or when the user takes it over, or when the other tab closes. */
  private async alone({ id, name }: KnownProject): Promise<void> {
    let isMine: () => void;
    const mine = new Promise<void>((resolve) => { isMine = resolve; });
    const lock = await WriterLock.request(id, {
      onState: (state) => (state === 'writing' ? isMine() : this.lost(state)),
      onYield: () => this.session?.giveUp(),
    });
    if (lock.state === 'waiting') {
      const wantsIt = sessionStorage.getItem(TAKE_KEY) === id;
      sessionStorage.removeItem(TAKE_KEY);
      if (wantsIt) {
        await lock.takeOver();
      } else {
        this.say({ ...KeepingWords.openElsewhere(name), actions: [{ label: 'Open it here', run: () => lock.takeOver() }, this.toStart] });
      }
    }
    await mine;
    this.message.hide();
  }

  private async openProject(project: KnownProject): Promise<void> {
    this.loading.show(`Opening ${project.name}…`);
    const preferences = new AppPreferences();
    const session = new ProjectSession({
      project,
      files: browserFiles,
      drafts: new ProjectDrafts(),
      thumbnails: new ProjectThumbnails(),
      preferences,
      makeRoom: () => this.offline.makeRoom(),
      goToStart: EditorPage.goToStart,
    });
    this.session = session;
    let isMine: boolean;
    try {
      isMine = await session.open();
    } catch (error) {
      this.say({
        ...KeepingWords.didNotOpen(project.name, project.place.kind === 'folder' ? project.place.name : null, error),
        actions: [this.toStart, { label: 'Try again', run: () => location.reload() }],
      });
      return;
    }
    if (!isMine) {
      return;
    }
    const version = new ProjectVersion({ session, own: EngineVersions.versionOf(EditorPage.folder()), root: EditorPage.startPage(), preferences });
    if (await this.isOfThisVersion(session.name, version)) {
      await this.run(session);
      version.watch(this.container, (address) => location.assign(address));
    }
  }

  /** Whether the project is to be open here. If not, the page leaves for where it is, or says why that is nowhere. */
  private async isOfThisVersion(name: string, version: ProjectVersion): Promise<boolean> {
    const answer = await version.answer();
    switch (answer.kind) {
      case 'here':
        return true;
      case 'elsewhere':
        location.replace(answer.address);
        return false;
      case 'move': {
        const { action, ...question } = KeepingWords.moveEngine(name, answer.pin, answer.version);
        const ask = (detail?: string) => this.say({
          ...question,
          detail,
          actions: [{ label: action, run: () => version.moveTo(answer.version).then((address) => location.replace(address), (error: Error) => ask(error.message)) }, this.toStart],
        });
        ask();
        return false;
      }
      case 'too-new':
        this.say({ ...KeepingWords.tooNew(name, answer.pin, answer.latest), actions: [this.toStart] });
        return false;
      case 'unknown':
        this.say({
          ...KeepingWords.versionsUnknown(name, answer.pin, EngineVersions.versionOf(EditorPage.folder())),
          actions: [{ label: 'Try again', run: () => location.reload() }, this.toStart],
        });
        return false;
    }
  }

  private async run(project: KeptProject & { mirror: ProjectMirror }): Promise<void> {
    document.title = `${project.name} - FluidCAD`;
    const problem = WebEngine.problem();
    if (problem !== null) {
      this.loading.fail(problem);
      return;
    }
    const privacy = new URL('privacy/', EditorPage.startPage()).href;
    const usage = UsageReporter.start('editor', new AppPreferences(), UsageCollector.ofPage(EngineVersions.versionOf(EditorPage.folder()) ?? 'unknown'));
    const watch = usage && new EngineWatch(usage);
    const notice = new EngineNotice(this.container, {
      restart: () => this.engine.restart(),
      stop: () => {
        usage?.note('engine trouble', { what: 'stopped by the user' });
        return this.engine.stop();
      },
      resume: () => this.engine.resume(),
    });
    this.engine = new WebEngine({
      url: new URL(import.meta.env.ENGINE_WORKER, document.baseURI).href,
      project: project.mirror,
      hub: document.querySelector<HTMLMetaElement>('meta[name="fluidcad-hub"]').content,
      events: {
        onStopped: () => {
          usage?.note('engine trouble', { what: 'crashed' });
          notice.gone();
        },
        onLoaded: () => void this.keepOffline(),
        onBusy: (seconds) => notice.busy(seconds),
        onHeld: (isHeld) => notice.held(isHeld),
      },
      watched: (transport) => watch?.over(transport) ?? transport,
    });
    try {
      await this.engine.start();
    } catch (error) {
      this.loading.fail(`FluidCAD failed to start: ${(error as Error).message}`);
      return;
    }
    setKeptProject(project, {
      restartEngine: () => this.engine.restart(),
      privacy,
      usage,
    });
    await import('fluidcad-editor');
    this.loading.hide();
    void UsageNote.show(usage, privacy);
  }

  /** What was not needed yet of this version comes now, and the start page after it: both open without a network from then on. */
  private async keepOffline(): Promise<void> {
    if (await this.offline.keep(EditorPage.folder())) {
      await FrameShells.load(document.body);
    }
    await this.offline.keep('');
  }

  /** Another tab has the project now. This one shows no more of it, and changes nothing. */
  private lost(state: WriterState): void {
    const { session } = this;
    if (session === null || (state !== 'yielded' && state !== 'stolen')) {
      return;
    }
    if (state === 'stolen') {
      session.stop();
    }
    void this.engine?.end();
    const unsaved = session.unsavedPaths;
    this.say({
      ...KeepingWords.takenOver(session.name, unsaved),
      actions: [
        ...(unsaved.length > 0 ? [{ label: 'Download as ZIP', run: () => session.download() }] : []),
        { label: 'Open it here', run: () => EditorPage.takeBack(session.id) },
        this.toStart,
      ],
    });
  }

  private say(content: Parameters<PageMessage['show']>[0]): void {
    this.loading.hide();
    this.message.show(content);
  }

  private static takeBack(id: string): void {
    sessionStorage.setItem(TAKE_KEY, id);
    location.reload();
  }

  /** Above the folder of this version. */
  private static startPage(): string {
    return new URL('../', document.baseURI).href;
  }

  /** The name of this version's folder in the site. */
  private static folder(): string {
    return new URL('./', document.baseURI).pathname.split('/').at(-2);
  }

  private static goToStart(): void {
    location.assign(EditorPage.startPage());
  }
}

// Left and come back to, a page may show as it was, without its lock on the project.
window.addEventListener('pageshow', ({ persisted }) => persisted && location.reload());
void new EditorPage().boot();
