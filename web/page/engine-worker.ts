import { PortEngineTransport } from '../../ui/src/engine-transport/port-engine-transport';
import type { PageToWorker, WorkerToPage } from '../worker/messages.ts';
import type { HubLine } from './hub-lines.ts';
import type { ProjectMirror } from './project-mirror.ts';

export interface EngineWorkerEvents {
  /** The page asked the engine to be started again. */
  onRestart(): void;
  /** The worker ended without being told to. */
  onGone(): void;
  /** All of it is there, the kernel too. */
  onLoaded(): void;
  /** It answered {@link EngineWorker.ping}. */
  onPong(isBusy: boolean): void;
  /** Started to hold its renders, it does no more. */
  onResumed(): void;
}

export interface EngineStart {
  /** The worker's script. */
  url: string;
  project: ProjectMirror;
  hub: HubLine;
  /** Render nothing until the user edits or asks ({@link EngineWorker.resume}). */
  isHeld: boolean;
  events: EngineWorkerEvents;
}

/** How long a worker told to end may take: one in the middle of a render does not hear it. */
const END_PATIENCE_MS = 2_000;

/** One worker with an engine in it, from its start to its end. */
export class EngineWorker {
  readonly transport: PortEngineTransport;
  private readonly worker: Worker;
  private readonly hub: HubLine;
  private over = false;
  private ended: () => void = () => {};

  /** Resolves once the engine answers: long before it can render. Rejects when there will be none. */
  static async start(start: EngineStart): Promise<EngineWorker> {
    let engine: EngineWorker;
    await new Promise<void>((resolve, reject) => {
      engine = new EngineWorker(start, resolve, reject);
    });
    return engine!;
  }

  private constructor({ url, project, hub, isHeld, events }: EngineStart, answering: () => void, failed: (error: Error) => void) {
    let answered = false;
    this.hub = hub;
    this.worker = new Worker(url, { type: 'module', name: 'FluidCAD engine' });
    this.worker.addEventListener('message', ({ data }: MessageEvent<WorkerToPage>) => {
      switch (data.type) {
        case 'alive':
          this.watch(data.lock, events.onGone);
          break;
        case 'answering':
          answered = true;
          answering();
          break;
        case 'failed':
          this.terminate();
          if (answered) {
            events.onGone();
          } else {
            failed(new Error(data.error));
          }
          break;
        case 'changes':
          project.follow(data);
          break;
        case 'is-stored':
          void project.whyNotStored(data.path).then((why) => this.send({ type: 'stored', id: data.id, why }));
          break;
        case 'restart':
          events.onRestart();
          break;
        case 'loaded':
          events.onLoaded();
          break;
        case 'pong':
          events.onPong(data.isBusy);
          break;
        case 'resumed':
          events.onResumed();
          break;
        case 'ended':
          this.ended();
          break;
      }
    });
    // Also what a script that cannot be had says. Once the engine answers, an
    // error is one of a render and no end of the worker.
    this.worker.addEventListener('error', ({ message }) => failed(new Error(message || 'The engine could not be loaded.')));
    const { port1, port2 } = new MessageChannel();
    this.transport = new PortEngineTransport(port1);
    const copy = project.copyFor((message) => this.send(message));
    this.send({ type: 'start', project: copy, port: port2, hub: { origin: hub.origin, port: hub.port }, isHeld }, [port2, hub.port]);
  }

  ping(): void {
    this.send({ type: 'ping' });
  }

  /** The user asks for the model, whatever became of the last engine that rendered it. */
  resume(): void {
    this.send({ type: 'resume' });
  }

  /** Ends the worker, its kernel's threads first: a browser may leave them running otherwise. */
  async end(): Promise<void> {
    if (this.over) {
      return;
    }
    this.over = true;
    this.transport.close();
    this.hub.close();
    await new Promise<void>((resolve) => {
      this.ended = resolve;
      setTimeout(resolve, END_PATIENCE_MS);
      this.send({ type: 'end' });
    });
    this.worker.terminate();
  }

  /** The lock is had only once the worker is gone: a browser reports the crash of one no other way. */
  private watch(lock: string, onGone: () => void): void {
    void navigator.locks.request(lock, () => {
      if (!this.over) {
        this.terminate();
        onGone();
      }
    });
  }

  private terminate(): void {
    this.over = true;
    this.transport.close();
    this.hub.close();
    this.worker.terminate();
  }

  private send(message: PageToWorker, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}
