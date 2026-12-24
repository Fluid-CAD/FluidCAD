import { setEngineTransport, type EngineTransport } from '../../ui/src/engine-transport/engine-transport';
import { PortEngineTransport } from '../../ui/src/engine-transport/port-engine-transport';
import { BusyWatch } from './busy-watch.ts';
import { EngineWorker } from './engine-worker.ts';
import { HubLines } from './hub-lines.ts';
import type { ProjectMirror } from './project-mirror.ts';

export interface WebEngineEvents {
  /** The engine ended without being told to. */
  onStopped(): void;
  /** All of it has come, the kernel too: whatever else there is to download may begin. */
  onLoaded(): void;
  /** For how many seconds it has been at one thing, once that is long, and null when it is over. */
  onBusy(seconds: number | null): void;
  /** Whether it waits for the user before it renders anything, as it does after {@link WebEngine.stop}. */
  onHeld(isHeld: boolean): void;
}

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
  private readonly events: WebEngineEvents;
  private readonly watched: (transport: EngineTransport) => EngineTransport;
  private worker: EngineWorker | null = null;
  private watch: BusyWatch | null = null;
  private replacing: Promise<void> | null = null;
  private isOver = false;

  /** `hub` is the origin of the hub, and `watched` what the page is to reach each engine through. */
  constructor(options: { url: string; project: ProjectMirror; hub: string; events: WebEngineEvents; watched?(transport: EngineTransport): EngineTransport }) {
    this.url = options.url;
    this.project = options.project;
    this.hub = new HubLines(options.hub);
    this.events = options.events;
    this.watched = options.watched ?? ((transport) => transport);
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
  start(): Promise<void> {
    return this.begin(false);
  }

  /** Ends the engine, whatever it is doing, and starts another over the project as it is. */
  restart(): Promise<void> {
    return this.replace(false);
  }

  /** The same for one the user gave up on: the next renders nothing until the user edits or asks ({@link resume}), or it would be at the same thing again. */
  stop(): Promise<void> {
    return this.replace(true);
  }

  resume(): void {
    this.worker?.resume();
  }

  /** Ends the engine for good. */
  async end(): Promise<void> {
    this.isOver = true;
    await this.leave();
  }

  private async begin(isHeld: boolean): Promise<void> {
    const worker = await EngineWorker.start({
      url: this.url,
      project: this.project,
      hub: this.hub.open(),
      isHeld,
      events: {
        onRestart: () => void this.restart().catch(() => this.gone()),
        onGone: () => this.gone(),
        onLoaded: () => this.events.onLoaded(),
        onPong: (isBusy) => this.watch?.heard(isBusy),
        onResumed: () => this.events.onHeld(false),
      },
    });
    if (this.isOver) {
      await worker.end();
      return;
    }
    this.worker = worker;
    this.watch = new BusyWatch(() => worker.ping(), (seconds) => this.events.onBusy(seconds));
    setEngineTransport(this.watched(worker.transport));
    this.events.onHeld(isHeld);
  }

  private replace(isHeld: boolean): Promise<void> {
    this.replacing ??= this.another(isHeld).finally(() => { this.replacing = null; });
    return this.replacing;
  }

  private async another(isHeld: boolean): Promise<void> {
    const unanswered = this.worker?.transport.handOver(WebEngine.isForAnyEngine) ?? [];
    try {
      await this.leave();
      await this.begin(isHeld);
    } catch (error) {
      PortEngineTransport.fail(unanswered);
      throw error;
    }
    if (this.worker) {
      this.worker.transport.takeOver(unanswered);
    } else {
      PortEngineTransport.fail(unanswered);
    }
  }

  private async leave(): Promise<void> {
    const { worker } = this;
    this.worker = null;
    this.forgetWatch();
    await worker?.end();
  }

  private gone(): void {
    this.forgetWatch();
    this.events.onStopped();
  }

  private forgetWatch(): void {
    this.watch?.stop();
    this.watch = null;
  }

  /** What the user saved, and what only asks. The page may have asked it of an engine that never got to it, before it had even shown the project. */
  private static isForAnyEngine({ method, url }: { method: string; url: string }): boolean {
    return method === 'GET' || (method === 'POST' && url === '/api/files/write');
  }
}
