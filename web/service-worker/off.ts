// In the service worker's place when the site is to have none
// (`npm run build:web -- --no-service-worker`). A browser that has one looks
// for a newer at its address whenever a page of the site is opened, so it
// finds this one, which takes the copies away and itself with them. Leaving
// the file out would not do: a browser goes on with the one it has.
//
// The projects are not touched. A `Clear-Site-Data` header would take them
// too: never send one.

import { scope } from './scope.ts';

async function leave(): Promise<void> {
  const names = await scope.caches.keys();
  await Promise.all(names.filter((name) => name.startsWith('fluidcad-')).map((name) => scope.caches.delete(name)));
  await scope.registration.unregister();
}

scope.addEventListener('install', () => void scope.skipWaiting());
scope.addEventListener('activate', (event) => event.waitUntil(leave()));
