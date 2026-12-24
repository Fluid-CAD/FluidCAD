import { browserFiles } from '../../lib/dist/platform/browser.js';
import { createEngineApp } from '../../server/src/engine-app.ts';
import { isFluidScriptFile } from '../../server/src/file-kind.ts';
import { listProjectFiles } from '../../server/src/files/file-tree.ts';
import { BrowserSceneHost } from '../../server/src/host/browser-scene-host.ts';
import { dispatch, type RouteCall, type RouteReply } from '../../server/src/http/dispatch.ts';
import { Router } from '../../server/src/http/router.ts';
import { HubRequests } from '../../server/src/hub/hub-requests.ts';
import { MessagePortConnections } from '../../server/src/message-port-connections.ts';
import { readProjectEditorState } from '../../server/src/project-editor-state.ts';
import { MemoryProject, type EngineProject } from './engine-project.ts';
import { Kernel } from './kernel.ts';
import type { PageToWorker, WorkerToPage } from './messages.ts';
import { PageFetch } from './page-fetch.ts';

type Hub = (PageToWorker & { type: 'start' })['hub'];

/**
 * The engine over one project in a worker of the page: what `server/src/index.ts`
 * is on the desktop. The page starts it with the project and a port, over
 * which it then answers as the desktop's server does over HTTP, and with
 * another over which it asks the page for what is on the hub.
 */
class EngineWorker {
  private readonly project: EngineProject;
  private readonly app: ReturnType<typeof createEngineApp>;

  constructor(project: EngineProject, port: MessagePort, hub: Hub) {
    this.project = project;
    const root = new Router();
    const page = new PageFetch(hub.port);
    const connections = new MessagePortConnections({ answer: (call) => this.answer(root, call) });
    this.app = createEngineApp({
      projectPath: project.root,
      host: new BrowserSceneHost(),
      connections,
      startedAt: new Date().toISOString(),
      // Nothing answers a frame here but the site itself.
      pages: false,
      // Nobody can sign in here yet. What was read before, the browser itself keeps.
      hub: { url: hub.origin, transport: new HubRequests({ fetch: (url, init) => page.fetch(url, init) }) },
      exit: () => EngineWorker.tell({ type: 'restart' }),
    });
    root.use('/api', this.app.api);
    Kernel.onProgress = (loaded, total) => this.app.noteKernelDownload(loaded, total);
    project.onFileEvent((event) => this.app.noteProjectFileEvent(event));
    connections.accept(port);
  }

  async start(): Promise<void> {
    await this.app.start();
    const opening = this.openingFile();
    if (opening) {
      await this.app.handleExtensionMessage({ type: 'process-file', filePath: opening });
    }
  }

  async close(): Promise<void> {
    this.app.close();
    await this.project.close();
    await Kernel.close();
  }

  private async answer(root: Router, call: RouteCall): Promise<RouteReply> {
    try {
      return await dispatch(root, call);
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

self.addEventListener('message', async ({ data }: MessageEvent<PageToWorker>) => {
  try {
    if (data.type === 'start') {
      sayAlive();
      const problem = Kernel.problem();
      if (problem !== null) {
        EngineWorker.tell({ type: 'failed', error: problem });
        return;
      }
      const { name, files } = data.project;
      const project = new MemoryProject(name, files, browserFiles, (changed) => EngineWorker.tell({ type: 'files', changed }));
      engine = new EngineWorker(project, data.port, data.hub);
      EngineWorker.tell({ type: 'answering' });
      await engine.start();
    } else if (data.type === 'end') {
      await engine?.close();
      EngineWorker.tell({ type: 'ended' });
    }
  } catch (error) {
    EngineWorker.tell({ type: 'failed', error: error instanceof Error ? error.message : String(error) });
  }
});
