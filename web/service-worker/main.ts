// The site without a network: the start page, and each version of the editor
// that was opened here. It is one worker for the whole site, always the newest
// release's, at its root.
//
// To be rid of it everywhere, build the site with `--no-service-worker`
// (`off.ts` takes its place).

import { scope } from './scope.ts';
import { SiteCopies } from './site-copies.ts';
import type { ToServiceWorker } from './site-files.ts';

const copies = new SiteCopies({
  root: scope.registration.scope,
  storage: scope.caches,
  fetch: (request, init) => fetch(request, init),
  openPages: async () => (await scope.clients.matchAll({ type: 'window', includeUncontrolled: true })).map(({ url }) => url),
});

async function hear(message: ToServiceWorker): Promise<unknown> {
  switch (message.type) {
    case 'keep':
      return copies.keep(message.folder);
    case 'pins':
      await copies.notePins(message.versions.map((version) => `v${version}`));
      return true;
    case 'make-room':
      await copies.makeRoom();
      return true;
  }
}

// Whatever an older one served, it served from the same copies: nothing waits for its pages to close.
scope.addEventListener('install', (event) => {
  void scope.skipWaiting();
  // What is sent is never ours to answer. Told so beforehand, the browser does
  // not put it to us: if it did, what a page sends as it closes would be
  // dropped along with the page. Not every browser can be told.
  const { addRoutes } = event as { addRoutes?: (rule: object) => Promise<void> };
  event.waitUntil(addRoutes?.call(event, { condition: { requestMethod: 'POST' }, source: 'network' }).catch(() => {}) ?? Promise.resolve());
});
scope.addEventListener('activate', (event) => event.waitUntil(Promise.all([scope.clients.claim(), copies.dropOld()])));
scope.addEventListener('fetch', (event) => {
  const answer = copies.answer(event.request);
  if (answer !== null) {
    event.respondWith(answer);
  }
});
scope.addEventListener('message', (event) => {
  event.waitUntil(hear(event.data as ToServiceWorker).then((answer) => event.ports[0]?.postMessage(answer)));
});
