import { describe, expect, it } from 'vitest';
import { SiteHeaders } from '../site-headers.ts';

const FILES = ['/', '/index.html', '/assets/main-abc.js', '/engine/worker-ABC.js', '/engine/kernel-abc/index.js', '/engine/fonts-abc/LiberationSans-Regular.ttf', '/engine/tree-sitter.wasm', '/icons/box.png'];

describe('the headers of the site', () => {
  it('isolate every file, without which the kernel has no threads', () => {
    for (const file of FILES) {
      expect(SiteHeaders.of(file)).toMatchObject({ 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    }
  });

  it('let only the engine\'s worker compile code, and only the page reach another site, the hub', () => {
    const policies = FILES.map((file) => [file, SiteHeaders.of(file)['Content-Security-Policy'] ?? null] as const);
    expect(policies.filter(([, policy]) => policy?.includes('unsafe-eval')).map(([file]) => file)).toEqual(FILES.filter((file) => file.startsWith('/engine/')));
    // The page alone, for packages: the worker runs other people's code.
    const beyond = policies.map(([file, policy]) => [file, policy?.match(/https?:[^ ;]*|\*/g) ?? []] as const).filter(([, sources]) => sources.length > 0);
    expect(beyond).toEqual([['/', [SiteHeaders.HUB]], ['/index.html', [SiteHeaders.HUB]]]);
    expect(SiteHeaders.of('/')['Content-Security-Policy']).toContain(`; connect-src 'self' ${SiteHeaders.HUB};`);
  });

  it('name another hub in place of the usual one when the site is told of one', () => {
    const policy = SiteHeaders.of('/', 'http://localhost:8787')['Content-Security-Policy'];
    expect(policy).toContain(`connect-src 'self' http://localhost:8787;`);
    expect(policy).not.toContain(SiteHeaders.HUB);
    expect(SiteHeaders.of('/engine/worker-ABC.js', 'http://localhost:8787')).toEqual(SiteHeaders.of('/engine/worker-ABC.js'));
  });

  it('keep for good only what is named by its content', () => {
    expect(FILES.filter((file) => SiteHeaders.of(file)['Cache-Control'])).toEqual(['/assets/main-abc.js', '/engine/worker-ABC.js', '/engine/kernel-abc/index.js', '/engine/fonts-abc/LiberationSans-Regular.ttf']);
  });

  it('are never named twice for one file: hosts join such a pair, or take either', () => {
    for (const file of FILES) {
      const names = SiteHeaders.RULES
        .filter(({ path }) => (path.endsWith('*') ? file.startsWith(path.slice(0, -1)) : file === path))
        .flatMap(({ headers }) => Object.keys(headers));
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('are written for a static host under the path it serves the site at', () => {
    const file = SiteHeaders.file('/v1/');
    expect(file.match(/^\/.*$/gm)).toEqual(SiteHeaders.RULES.map(({ path }) => `/v1${path}`));
    expect(SiteHeaders.file()).toContain('\n/engine/kernel-*\n  Cache-Control: public, max-age=31536000, immutable\n');
  });
});
