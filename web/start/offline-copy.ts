import { SERVICE_WORKER, type CopyState, type ToServiceWorker } from '../service-worker/site-files.ts';

/** After the site was not reached, or not all of it was given. */
const AGAIN_MS = 60_000;

/**
 * The site's copy in this browser, from which it opens without a network. A
 * service worker has it (`web/service-worker`), and is asked for it here.
 * Where there is none, as in a private window of Firefox, or where the user
 * allows no storage, everything works as long as there is a network.
 */
export class OfflineCopy {
  private readonly worker: Promise<ServiceWorker | null>;
  private readonly kept = new Set<string>();

  /** @param root The address of the start page. */
  constructor(private readonly root: string, container: ServiceWorkerContainer | undefined = navigator.serviceWorker) {
    this.worker = OfflineCopy.register(root, container);
  }

  /** Has `folder` in the browser, a version's or the start page's, which is the empty name; takes as long as it takes. Answers whether it is. */
  async keep(folder: string): Promise<boolean> {
    if (this.kept.has(folder)) {
      return true;
    }
    this.kept.add(folder);
    for (;;) {
      const state = await this.ask({ type: 'keep', folder }) as CopyState | null;
      if (state === 'failed') {
        await OfflineCopy.laterOrOnline();
      } else if (state !== 'part') {
        return state === 'whole';
      }
    }
  }

  /** The versions the user's projects are pinned to: their copies stay. */
  async notePins(versions: string[]): Promise<void> {
    await this.ask({ type: 'pins', versions });
  }

  /** Gives up what the browser holds of versions no tab has open, for the user's projects to have the room. */
  async makeRoom(): Promise<void> {
    await this.ask({ type: 'make-room' });
  }

  /** What the service worker answers, null without one. */
  private async ask(message: ToServiceWorker): Promise<unknown> {
    const worker = await this.worker;
    if (worker === null) {
      return null;
    }
    const { port1, port2 } = new MessageChannel();
    return new Promise((resolve) => {
      port1.onmessage = ({ data }) => {
        port1.close();
        resolve(data);
      };
      worker.postMessage(message, [port2]);
    });
  }

  private static async register(root: string, container: ServiceWorkerContainer | undefined): Promise<ServiceWorker | null> {
    try {
      if (container === undefined) {
        return null;
      }
      // Never from the browser's own cache: a bad one is replaced at the next visit.
      const registration = await container.register(new URL(SERVICE_WORKER, root), { scope: root, updateViaCache: 'none' });
      return await OfflineCopy.activeOf(registration);
    } catch {
      return null;
    }
  }

  /** The newest worker once it is in charge, or null for one that took itself away. */
  private static async activeOf(registration: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    if (worker === null) {
      return null;
    }
    await new Promise<void>((resolve) => {
      const look = () => (worker.state === 'activated' || worker.state === 'redundant') && resolve();
      worker.addEventListener('statechange', look);
      look();
    });
    return worker.state === 'activated' ? worker : null;
  }

  private static laterOrOnline(): Promise<void> {
    return new Promise((resolve) => {
      const go = () => {
        clearTimeout(timer);
        removeEventListener('online', go);
        resolve();
      };
      const timer = setTimeout(go, AGAIN_MS);
      addEventListener('online', go);
    });
  }
}
