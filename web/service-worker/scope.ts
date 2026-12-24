/** What a service worker has that TypeScript only knows in place of the page's own library. */
export interface ServiceWorkerScope {
  readonly registration: ServiceWorkerRegistration;
  readonly caches: CacheStorage;
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: true }): Promise<readonly { url: string }[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: WaitingEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: WaitingEvent & { request: Request; respondWith(answer: Promise<Response>): void }) => void): void;
  addEventListener(type: 'message', listener: (event: WaitingEvent & { data: unknown; ports: readonly MessagePort[] }) => void): void;
}

interface WaitingEvent {
  waitUntil(work: Promise<unknown>): void;
}

export const scope = self as unknown as ServiceWorkerScope;
