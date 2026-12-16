import { describe, it, expect } from 'vitest';
import { createHostGuard, createHostGuardVerifyClient, isLoopbackHostHeader, isOpaqueOrigin } from '../src/host-guard.ts';

describe('host guard — the workspace server answers only to localhost', () => {
  it('accepts every loopback spelling, with or without a port', () => {
    for (const host of ['localhost', 'localhost:3100', 'LOCALHOST:3100', '127.0.0.1', '127.0.0.1:3457', '127.1.2.3', '[::1]', '[::1]:3100', 'app.localhost:3100']) {
      expect(isLoopbackHostHeader(host), host).toBe(true);
    }
  });

  it('rejects anything else, including a rebound hostname and a missing header', () => {
    for (const host of ['evil.example', 'evil.example:3100', '192.168.1.5:3100', '127.0.0.1.evil.example', 'localhost.evil.example', '10.0.0.1', undefined, '']) {
      expect(isLoopbackHostHeader(host), String(host)).toBe(false);
    }
  });

  it('answers 403 through express and refuses the WebSocket upgrade', () => {
    const guard = createHostGuard('127.0.0.1');
    const verify = createHostGuardVerifyClient('127.0.0.1');
    const respond = (host: string | undefined) => {
      let status = 200;
      let passed = false;
      const res = { status: (s: number) => { status = s; return res; }, json: () => res } as any;
      guard({ headers: { host } } as any, res, () => { passed = true; });
      return { status, passed };
    };
    expect(respond('localhost:3100')).toEqual({ status: 200, passed: true });
    expect(respond('evil.example')).toEqual({ status: 403, passed: false });
    expect(verify({ req: { headers: { host: '[::1]:3100' } } as any })).toBe(true);
    expect(verify({ req: { headers: { host: 'evil.example' } } as any })).toBe(false);
  });

  it('refuses a WebSocket upgrade from an opaque origin, and lets a named origin and no origin through', () => {
    const verify = createHostGuardVerifyClient('127.0.0.1');
    const upgrade = (origin: string | undefined, host = '127.0.0.1:3100') =>
      verify({ req: { headers: { host, ...(origin === undefined ? {} : { origin }) } } as any });
    // A sandboxed frame, or a data: document it moved itself to.
    expect(upgrade('null')).toBe(false);
    expect(upgrade(' NULL ')).toBe(false);
    // The app's own page.
    expect(upgrade('http://127.0.0.1:3100')).toBe(true);
    expect(upgrade('http://localhost:3100', 'localhost:3100')).toBe(true);
    // A client that is no browser.
    expect(upgrade(undefined)).toBe(true);
    // The page behind the start server's proxy: its origin is the start server's, the Host the engine's.
    expect(upgrade('http://127.0.0.1:4100')).toBe(true);
    expect(upgrade('https://cad.example')).toBe(true);
    // The Host check still stands beside it.
    expect(upgrade('http://evil.example', 'evil.example')).toBe(false);
    // An opaque origin is refused however the server is bound.
    expect(createHostGuardVerifyClient('0.0.0.0')({ req: { headers: { host: '192.168.1.5:3100', origin: 'null' } } } as any)).toBe(false);
    expect(isOpaqueOrigin(['http://127.0.0.1:3100', 'null'])).toBe(true);
    expect(isOpaqueOrigin(undefined)).toBe(false);
  });

  it('stands down when the server is deliberately bound beyond loopback', () => {
    const guard = createHostGuard('0.0.0.0');
    let passed = false;
    guard({ headers: { host: '192.168.1.5:3100' } } as any, {} as any, () => { passed = true; });
    expect(passed).toBe(true);
    expect(createHostGuardVerifyClient('0.0.0.0')({ req: { headers: { host: 'anything' } } } as any)).toBe(true);
  });
});
