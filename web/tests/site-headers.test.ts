import { describe, expect, it } from 'vitest';
import { SiteHeaders } from '../site-headers.ts';

const VERSIONS = ['v0.2.0', 'v0.3.0'];
const EDITOR = ['/', '/index.html', '/theme.js', '/assets/main-abc.js', '/engine/worker-ABC.js', '/engine/kernel-abc/index.js', '/engine/fonts-abc/LiberationSans-Regular.ttf', '/engine/tree-sitter.wasm', '/icons/box.png'];
const FILES = [
  '/', '/index.html', '/theme.js', '/logo.svg', '/assets/web-start-abc.js',
  ...VERSIONS.flatMap((folder) => EDITOR.map((path) => `/${folder}${path}`)),
];

describe('the headers of the site', () => {
  const text = SiteHeaders.file('/', Object.fromEntries(VERSIONS.map((folder) => [folder, SiteHeaders.text(SiteHeaders.VERSION)])));
  const rules = SiteHeaders.parse(text);
  const of = (path: string) => SiteHeaders.of(rules, path);

  it('isolate every file, without which the kernel has no threads', () => {
    for (const file of FILES) {
      expect(of(file)).toMatchObject({ 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    }
  });

  it('let only the engine\'s worker compile code, and only the editor\'s page reach another site, the hub', () => {
    const policies = FILES.map((file) => [file, of(file)['Content-Security-Policy'] ?? null] as const);
    expect(policies.filter(([, policy]) => policy?.includes('unsafe-eval')).map(([file]) => file)).toEqual(FILES.filter((file) => file.includes('/engine/')));
    // The page alone, for packages: the worker runs other people's code, and the start page needs none.
    const beyond = policies.map(([file, policy]) => [file, policy?.match(/https?:[^ ;]*|\*/g) ?? []] as const).filter(([, sources]) => sources.length > 0);
    expect(beyond).toEqual(VERSIONS.flatMap((folder) => [`/${folder}/`, `/${folder}/index.html`]).map((file) => [file, [SiteHeaders.HUB]]));
    expect(of('/v0.3.0/')['Content-Security-Policy']).toContain(`; connect-src 'self' ${SiteHeaders.HUB};`);
  });

  it('give the start page and every version of the editor a policy of its own', () => {
    expect(of('/')['Content-Security-Policy']).toBe(of('/index.html')['Content-Security-Policy']);
    expect(of('/')['Content-Security-Policy']).not.toContain('script-src');
    for (const folder of VERSIONS) {
      expect(of(`/${folder}/`)['Content-Security-Policy']).toContain('unsafe-hashes');
    }
  });

  it('keep for good only what is named by its content', () => {
    expect(FILES.filter((file) => of(file)['Cache-Control'])).toEqual([
      '/assets/web-start-abc.js',
      ...VERSIONS.flatMap((folder) => [`/${folder}/assets/main-abc.js`, `/${folder}/engine/worker-ABC.js`, `/${folder}/engine/kernel-abc/index.js`, `/${folder}/engine/fonts-abc/LiberationSans-Regular.ttf`]),
    ]);
  });

  it('are never named twice for one file: hosts join such a pair, or take either', () => {
    for (const file of FILES) {
      const names = rules.filter(({ path }) => SiteHeaders.matches(path, file)).flatMap(({ headers }) => Object.keys(headers));
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('are written for a static host under the path it serves the site at', () => {
    const at = SiteHeaders.parse(SiteHeaders.file('/app/', { 'v0.3.0': SiteHeaders.text(SiteHeaders.VERSION) }));
    expect(at.map(({ path }) => path)).toEqual([
      ...SiteHeaders.SITE.map(({ path }) => `/app${path}`),
      ...SiteHeaders.VERSION.map(({ path }) => `/app/v0.3.0${path}`),
    ]);
  });
});
