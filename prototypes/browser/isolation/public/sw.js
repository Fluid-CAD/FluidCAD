// The service worker of feature 9: it answers sandboxed documents and their
// files, and nothing else.
importScripts('/header-table.js', '/view-response.js');

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const answer = viewResponse(new URL(event.request.url), 'service worker');
  if (answer) {
    event.respondWith(new Response(answer.body, { status: answer.status, headers: answer.headers }));
  }
});
