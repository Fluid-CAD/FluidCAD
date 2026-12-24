import { describe, expect, it } from 'vitest';
import { HtmlDocuments } from '../../server/src/html-view/html-document.ts';
import { HeaderRules } from '../header-rules.ts';
import { SiteHeaders } from '../site-headers.ts';

const VERSIONS = ['v0.2.0', 'v0.3.0'];
const EDITOR = ['/', '/index.html', '/theme.js', '/assets/main-abc.js', '/engine/worker-ABC.js', '/engine/kernel-abc/index.js', '/engine/fonts-abc/LiberationSans-Regular.ttf', '/engine/tree-sitter.wasm', '/icons/box.png', '/frames/page.html', '/frames/network.html', '/frames/print.html'];
const FILES = [
  '/', '/index.html', '/manifest.webmanifest', '/theme.js', '/logo.svg', '/assets/web-start-abc.js',
  ...VERSIONS.flatMap((folder) => EDITOR.map((path) => `/${folder}${path}`)),
];

describe('the headers of the site', () => {
  const text = SiteHeaders.file('/', Object.fromEntries(VERSIONS.map((folder) => [folder, SiteHeaders.text(SiteHeaders.VERSION)])));
  const rules = HeaderRules.parse(text);
  const of = (path: string) => HeaderRules.of(rules, path);

  it('isolate every file, without which the kernel has no threads', () => {
    for (const file of FILES) {
      expect(of(file)).toMatchObject({ 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    }
  });

  it('let only the engine\'s worker compile code, and only the pages reach another site: the one their use is reported to, and the editor the hub', () => {
    const policies = FILES.map((file) => [file, of(file)['Content-Security-Policy'] ?? null] as const);
    expect(policies.filter(([, policy]) => policy?.includes('unsafe-eval')).map(([file]) => file)).toEqual(FILES.filter((file) => file.includes('/engine/')));
    // Never the worker, which runs other people's code.
    const beyond = policies.filter(([file]) => !file.includes('/frames/')).map(([file, policy]) => [file, policy?.match(/https?:[^ ;]*|\*/g) ?? []] as const).filter(([, sources]) => sources.length > 0);
    expect(beyond).toEqual([
      ...['/', '/index.html'].map((file) => [file, [SiteHeaders.USAGE]]),
      ...VERSIONS.flatMap((folder) => [`/${folder}/`, `/${folder}/index.html`]).map((file) => [file, [SiteHeaders.HUB, SiteHeaders.USAGE]]),
    ]);
    expect(of('/v0.3.0/')['Content-Security-Policy']).toContain(`; connect-src 'self' ${SiteHeaders.HUB} ${SiteHeaders.USAGE};`);
  });

  it('give the start page and every version of the editor a policy of its own', () => {
    expect(of('/')['Content-Security-Policy']).toBe(of('/index.html')['Content-Security-Policy']);
    expect(of('/')['Content-Security-Policy']).not.toContain('script-src');
    for (const folder of VERSIONS) {
      expect(of(`/${folder}/`)['Content-Security-Policy']).toContain('unsafe-hashes');
    }
  });

  it('hold a page in a frame as the engine holds it on the desktop, with the files it was handed in place of its address', () => {
    const directives = (policy: string) => Object.fromEntries(policy.split('; ').map((row) => [row.split(' ')[0], row.split(' ').slice(1)]));
    const policyOf = (file: string) => directives(of(`/v0.3.0/frames/${file}`)['Content-Security-Policy']);
    const own = { 'frame-ancestors': ["'self'"] };
    const files = Object.fromEntries(['script-src', 'style-src', 'font-src'].map((name) => [name, [...directives(HtmlDocuments.policy(null))[name], 'blob:']]));
    expect(policyOf('page.html')).toEqual({ ...directives(HtmlDocuments.policy(null)), ...files, ...own });
    const network = Object.fromEntries(['script-src', 'style-src', 'img-src', 'font-src'].map((name) => [name, [...policyOf('page.html')[name], 'https:']]));
    expect(policyOf('network.html')).toEqual({ ...policyOf('page.html'), ...network });
    const print = policyOf('print.html');
    expect(print).toEqual({ ...directives(HtmlDocuments.printPolicy(null)), ...own, 'script-src': print['script-src'] });
    expect(print['script-src']).toEqual([expect.stringMatching(/^'sha256-/), expect.stringMatching(/^'sha256-/)]);
    for (const file of ['page', 'network', 'print']) {
      expect(policyOf(`${file}.html`).sandbox).not.toContain('allow-same-origin');
      expect(of(`/v0.3.0/frames/${file}.html`)).toMatchObject({ 'Referrer-Policy': 'no-referrer', 'X-DNS-Prefetch-Control': 'off', 'X-Content-Type-Options': 'nosniff' });
    }
  });

  it('keep for good only what is named by its content', () => {
    expect(FILES.filter((file) => of(file)['Cache-Control']?.includes('immutable'))).toEqual([
      '/assets/web-start-abc.js',
      ...VERSIONS.flatMap((folder) => [`/${folder}/assets/main-abc.js`, `/${folder}/engine/worker-ABC.js`, `/${folder}/engine/kernel-abc/index.js`, `/${folder}/engine/fonts-abc/LiberationSans-Regular.ttf`]),
    ]);
  });

  it('let the browser itself keep the documents of frames, which no service worker is asked for', () => {
    ['page', 'network', 'print'].forEach((shell) => expect(of(`/v0.3.0/frames/${shell}.html`)['Cache-Control']).toMatch(/max-age=\d{7}/));
  });

  it('are never named twice for one file: hosts join such a pair, or take either', () => {
    for (const file of FILES) {
      const names = rules.filter(({ path }) => HeaderRules.matches(path, file)).flatMap(({ headers }) => Object.keys(headers));
      expect(new Set(names).size).toBe(names.length);
    }
  });

  it('leave room for eight versions beside each other within the 100 rules Cloudflare takes', () => {
    expect(SiteHeaders.SITE.length + 8 * SiteHeaders.VERSION.length).toBeLessThanOrEqual(100);
  });

  it('are written for a static host under the path it serves the site at', () => {
    const at = HeaderRules.parse(SiteHeaders.file('/app/', { 'v0.3.0': SiteHeaders.text(SiteHeaders.VERSION) }));
    expect(at.map(({ path }) => path)).toEqual([
      ...SiteHeaders.SITE.map(({ path }) => `/app${path}`),
      ...SiteHeaders.VERSION.map(({ path }) => `/app/v0.3.0${path}`),
    ]);
  });
});
