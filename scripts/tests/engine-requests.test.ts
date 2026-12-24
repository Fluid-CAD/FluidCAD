import { describe, expect, it } from 'vitest';
import { EngineRequests } from '../engine-requests.ts';

const opens = (source: string) => EngineRequests.connectionsOf('ui/src/some-panel.ts', source);

describe('the page\'s requests to its engine', () => {
  const found = EngineRequests.scan();

  it('go through `ui/src/engine-transport`: call `engineFetch`, not `fetch`', () => {
    expect(EngineRequests.missingFrom(EngineRequests.ALLOWED, found)).toEqual({});
  });

  it('go past it only where a file still needs to', () => {
    expect(EngineRequests.missingFrom(found, EngineRequests.ALLOWED)).toEqual({});
  });
});

describe('what goes past it', () => {
  it('is every way to open a connection, whatever it is asked for', () => {
    expect(opens(`await fetch('api/scene');`)).toEqual(['fetch']);
    expect(opens(`fetch(url); new WebSocket(url); new EventSource(url); new XMLHttpRequest();`)).toEqual(['EventSource', 'WebSocket', 'XMLHttpRequest', 'fetch']);
    expect(opens(`window.fetch(url); navigator.sendBeacon(url);`)).toEqual(['fetch', 'sendBeacon']);
  });

  it('is `fetch` handed on', () => {
    expect(opens(`new Client(fetch);`)).toEqual(['fetch']);
    expect(opens(`const ask = deps.ask ?? fetch;`)).toEqual(['fetch']);
    expect(opens(`class A { constructor(private ask = fetch) {} }`)).toEqual(['fetch']);
    expect(opens(`const deps = { fetch }; const more = { ask: globalThis.fetch };`)).toEqual(['fetch']);
  });

  it('is neither the seam, nor a method, a type or a constant of that name', () => {
    expect(opens(`await engineFetch('api/scene');`)).toEqual([]);
    expect(opens(`class A { fetch() {} run() { this.fetch(); this.deps.fetch(); } }`)).toEqual([]);
    expect(opens(`type Ask = typeof fetch; let ws: WebSocket; const deps = { fetch: ask };`)).toEqual([]);
    expect(opens(`if (ws.readyState === WebSocket.OPEN) { ws.send('fetch(url)'); }`)).toEqual([]);
  });
});
