import { setEngineTransport } from '../engine-transport/engine-transport';
import { EngineWorker } from './engine-worker';
import { HubLines } from './hub-lines';
import type { ProjectContents } from './worker-messages';

/**
 * The engine of a page no server is behind: it runs in a worker, and when
 * one is gone another can take its place over the same project. The page
 * reaches whichever there is through `engineTransport()`, and connects again
 * by itself as it does to a server that was restarted.
 */
export class WebEngine {
  private readonly url: string;
  private readonly name: string;
  /** The project's files as the engine last told of them, for the next one. */
  private readonly files: ProjectContents;
  private readonly hub: HubLines;
  private readonly onStopped: () => void;
  private worker: EngineWorker | null = null;

  /** `hub` is the origin of the hub. `onStopped` hears of an engine that ended without being told to. */
  constructor(options: { url: string; name: string; files: ProjectContents; hub: string; onStopped: () => void }) {
    this.url = options.url;
    this.name = options.name;
    this.files = { ...options.files };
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
    this.worker = await EngineWorker.start(this.url, { name: this.name, files: this.files }, this.hub.open(), {
      onFiles: (changed) => {
        for (const [path, file] of Object.entries(changed)) {
          if (file === null) {
            delete this.files[path];
          } else {
            this.files[path] = file;
          }
        }
      },
      onRestart: () => void this.restart().catch(() => this.onStopped()),
      onGone: () => this.onStopped(),
    });
    setEngineTransport(this.worker.transport);
  }

  /** Ends the engine, whatever it is doing, and starts another over the same files. */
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
