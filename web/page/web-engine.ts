import { setEngineTransport } from '../../ui/src/engine-transport/engine-transport';
import { EngineWorker } from './engine-worker.ts';
import { HubLines } from './hub-lines.ts';
import type { ProjectMirror } from './project-mirror.ts';

/**
 * The engine of a page no server is behind: it runs in a worker, and when
 * one is gone another can take its place over the same project. The page
 * reaches whichever there is through `engineTransport()`, and connects again
 * by itself as it does to a server that was restarted.
 */
export class WebEngine {
  private readonly url: string;
  private readonly project: ProjectMirror;
  private readonly hub: HubLines;
  private readonly onStopped: () => void;
  private worker: EngineWorker | null = null;

  /** `hub` is the origin of the hub. `onStopped` hears of an engine that ended without being told to. */
  constructor(options: { url: string; project: ProjectMirror; hub: string; onStopped: () => void }) {
    this.url = options.url;
    this.project = options.project;
    this.hub = new HubLines(options.hub);
    this.onStopped = options.onStopped;
  }

  /** Why no engine can run in this page, or null when one can. */
  static problem(): string | null {
    if (globalThis.crossOriginIsolated && typeof SharedArrayBuffer === 'function') {
      return null;
    }
    return isSecureContext
      ? 'FluidCAD cannot run here: this page may not share memory between threads. Its server has to send the headers that allow it.'
      : 'FluidCAD cannot run here: this page has to be opened over https.';
  }

  /** Resolves once the engine answers, and rejects when it cannot be started. */
  async start(): Promise<void> {
    this.worker = await EngineWorker.start(this.url, this.project, this.hub.open(), {
      onRestart: () => void this.restart().catch(() => this.onStopped()),
      onGone: () => this.onStopped(),
    });
    setEngineTransport(this.worker.transport);
  }

  /** Ends the engine, whatever it is doing, and starts another over the project as it is. */
  async restart(): Promise<void> {
    await this.end();
    await this.start();
  }

  async end(): Promise<void> {
    const { worker } = this;
    this.worker = null;
    await worker?.end();
  }
}
