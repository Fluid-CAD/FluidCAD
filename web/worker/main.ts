import { browserFiles } from '../../lib/dist/platform/browser.js';
import { createEngineApp } from '../../server/src/engine-app.ts';
import { isFluidScriptFile } from '../../server/src/file-kind.ts';
import { listProjectFiles } from '../../server/src/files/file-tree.ts';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import { BrowserSceneHost } from '../../server/src/host/browser-scene-host.ts';
import { dispatch, type RouteCall, type RouteReply } from '../../server/src/http/dispatch.ts';
import { Router } from '../../server/src/http/router.ts';
import { HubRequests } from '../../server/src/hub/hub-requests.ts';
import { MessagePortConnections } from '../../server/src/message-port-connections.ts';
import { UnfinishedPackage } from '../../server/src/packages/unfinished-package.ts';
import { installPreferences } from '../../server/src/platform/server-platform.ts';
import { readProjectEditorState } from '../../server/src/project-editor-state.ts';
import { EngineProject } from './engine-project.ts';
import { Kernel } from './kernel.ts';
import type { PageToWorker, WorkerToPage } from './messages.ts';
import { PackageDataWrites } from './package-data-writes.ts';
import { PageFetch } from './page-fetch.ts';
import { RenderHold } from './render-hold.ts';
import { StoredSettings } from './stored-settings.ts';
import { UserPackageData } from './user-package-data.ts';

type Start = PageToWorker & { type: 'start' };

/** What the page says between the first message and the last. */
type Said = Exclude<PageToWorker, { type: 'start' | 'end' }>;

/**
 * The engine over one project in a worker of the page: what `server/src/index.ts`
 * is on the desktop. The page starts it with the project and a port, over
 * which it then answers as the desktop's server does over HTTP, and with
 * another over which it asks the page for what is on the hub.
 */
class EngineWorker {
  private readonly app: ReturnType<typeof createEngineApp>;
  private readonly writes: PackageDataWrites;
  private readonly hold: RenderHold | null;

  constructor(private readonly project: EngineProject, private readonly userData: UserPackageData, { port, hub, isHeld }: Pick<Start, 'port' | 'hub' | 'isHeld'>) {
    this.writes = new PackageDataWrites(project, userData);
    const root = new Router();
    const page = new PageFetch(hub.port);
    const connections = new MessagePortConnections({ answer: (call) => this.answer(root, call) });
    this.app = createEngineApp({
      projectPath: project.root,
      host: new BrowserSceneHost(),
      connections,
      startedAt: new Date().toISOString(),
      // Nothing answers a frame here but the site itself: the page hands each its files.
      handsPages: true,
      watchPackageData: (onChange) => userData.watch(onChange),
      // Nobody can sign in here yet. What was read before, the browser itself keeps.
      hub: { url: hub.origin, transport: new HubRequests({ fetch: (url, init) => page.fetch(url, init) }) },
      waitsForPageEditor: true,
      exit: () => EngineWorker.tell({ type: 'restart' }),
    });
    root.use('/api', this.app.api);
    this.hold = isHeld ? new RenderHold({
      root: project.root,
      opening: this.openingFile(),
      start: (file) => this.render(file),
      onReleased: () => EngineWorker.tell({ type: 'resumed' }),
    }) : null;
    connections.onConnection((connection) => this.hold?.greet(connection));
    Kernel.onProgress = (loaded, total) => this.app.noteKernelDownload(loaded, total);
    project.onFileEvent((event) => this.noteFile(event, false));
    connections.accept(port);
  }

  async start(): Promise<void> {
    if (this.hold === null) {
      await this.render(this.openingFile());
    }
  }

  /** What the page says of the project: another program's changes, mostly. */
  hear(message: Said): void {
    switch (message.type) {
      case 'adopted':
        this.project.adopt(message);
        break;
      case 'file-event':
        this.noteFile(message.event, true);
        break;
      case 'stored':
        this.project.noteStored(message);
        break;
      case 'tell':
        this.project.tellAll(message.path);
        break;
      case 'resume':
        void this.hold?.release();
        break;
      case 'ping':
        EngineWorker.tell({ type: 'pong', isBusy: !this.app.fluidCadServer.engineTurns.free });
        break;
    }
  }

  async close(): Promise<void> {
    this.app.close();
    this.project.close();
    await Kernel.close();
  }

  /** Loads the engine, which takes the project's `init.js`, and renders `file`, if there is one and the page has not asked for a model by then. */
  private async render(file: string | null): Promise<void> {
    await this.app.start();
    EngineWorker.tell({ type: 'loaded' });
    if (file !== null && this.app.currentFile() === null) {
      await this.app.handleExtensionMessage({ type: 'process-file', filePath: file });
    }
  }

  private noteFile(event: ProjectFileEvent, isFromOutside: boolean): void {
    this.app.noteProjectFileEvent(event);
    this.userData.noteProjectFile(event);
    this.hold?.noteFile(event, isFromOutside);
  }

  private async answer(root: Router, call: RouteCall): Promise<RouteReply> {
    try {
      return await this.hold?.before(call) ?? await this.writes.answer(call, () => dispatch(root, call));
    } finally {
      // The page hears of a change after the answer to the request that made it.
      setTimeout(() => this.project.settle(), 0);
    }
  }

  /** The model to render first, as `fluidcad serve` picks it: the one last looked at, or else the first at the top level. */
  private openingFile(): string | null {
    const { activeTab } = readProjectEditorState(this.project.root);
    const models = listProjectFiles(this.project.root).files.filter(({ path }) => isFluidScriptFile(path));
    const opening = models.find(({ path }) => path === activeTab) ?? models.find(({ path }) => !path.includes('/'));
    return opening?.absPath ?? null;
  }

  static tell(message: WorkerToPage): void {
    self.postMessage(message);
  }
}

/** Held for as long as this worker lives: nothing else says that one is gone. */
function sayAlive(): void {
  const lock = `fluidcad-engine-${crypto.randomUUID()}`;
  void navigator.locks.request(lock, () => {
    EngineWorker.tell({ type: 'alive', lock });
    return new Promise<never>(() => {});
  });
}

let engine: EngineWorker | null = null;
/** What the page said while the engine was being made. */
const early: Said[] = [];

self.addEventListener('message', async ({ data }: MessageEvent<PageToWorker>) => {
  try {
    if (data.type === 'start') {
      sayAlive();
      const problem = Kernel.problem();
      if (problem !== null) {
        EngineWorker.tell({ type: 'failed', error: problem });
        return;
      }
      const project = new EngineProject(data.project, browserFiles, EngineWorker.tell);
      installPreferences(await StoredSettings.open());
      UnfinishedPackage.isExpected = true;
      engine = new EngineWorker(project, await UserPackageData.open(browserFiles), data);
      early.forEach((message) => engine!.hear(message));
      EngineWorker.tell({ type: 'answering' });
      await engine.start();
    } else if (data.type === 'end') {
      await engine?.close();
      EngineWorker.tell({ type: 'ended' });
    } else if (engine === null) {
      early.push(data);
    } else {
      engine.hear(data);
    }
  } catch (error) {
    EngineWorker.tell({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
});
