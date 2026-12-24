import { createHash } from 'crypto';
import { HubConfig } from '../server/src/hub/hub-config.ts';

/** The headers of one path of the site, `*` at its end standing for anything. */
export type HeaderRule = { path: string; why: string; headers: Record<string, string> };

/**
 * The headers the site must be served with, for every server of it: the one
 * here (`serve.ts`) and, as a `_headers` file in the site, a static host's.
 * Rules add up, and no two that match one file name the same header, which
 * hosts do not agree about.
 */
export class SiteHeaders {
  /** What a static host reads, of the form Cloudflare Pages and Netlify share. */
  static readonly FILE = '_headers';

  /** The one other site the page may ask, which the engine's worker may not: it runs the code of models and packages. */
  static readonly HUB = HubConfig.DEFAULT_URL;

  /** The one script the page has in its markup: what an icon does when its picture is missing (`ICON_IMG_FALLBACK` in `ui/src/ui/object-icons.ts`). */
  static readonly ICON_FALLBACK = `this.onerror=null;this.src='icons/solid.png'`;

  static readonly RULES: readonly HeaderRule[] = [
    {
      path: '/*',
      why: 'Memory shared between threads, which the kernel needs, is only for a page that lets nothing in from elsewhere.',
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      },
    },
    ...['/', '/index.html'].map((path) => ({
      path,
      why: 'The page runs its own code only, and asks no other site for anything but the hub for packages. Monaco and the page write styles in place.',
      headers: { 'Content-Security-Policy': SiteHeaders.policy({
        'script-src': `'self' 'unsafe-hashes' 'sha256-${createHash('sha256').update(SiteHeaders.ICON_FALLBACK).digest('base64')}'`,
        'connect-src': `'self' ${SiteHeaders.HUB}`,
        'style-src': `'self' 'unsafe-inline'`,
        'img-src': `'self' data: blob:`,
        'font-src': `'self' data:`,
      }) },
    })),
    {
      path: '/engine/*',
      why: 'The engine\'s worker has a policy of its own. A model is code: it is compiled there, in WebKit from a blob, and the worker can reach nothing but this site.',
      headers: { 'Content-Security-Policy': SiteHeaders.policy({ 'script-src': `'self' 'unsafe-eval' blob:` }) },
    },
    {
      path: '/assets/*',
      why: 'The editor\'s workers.',
      headers: { 'Content-Security-Policy': SiteHeaders.policy({}) },
    },
    ...['/assets/*', '/engine/worker-*', '/engine/kernel-*', '/engine/fonts-*'].map((path) => ({
      path,
      why: 'Named by their content: they never change.',
      headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
    })),
  ];

  private static policy(directives: Record<string, string>): string {
    const policy = { 'default-src': `'self'`, ...directives, 'object-src': `'none'`, 'base-uri': `'none'`, 'form-action': `'none'`, 'frame-ancestors': `'self'` };
    return Object.entries(policy).map(([name, sources]) => `${name} ${sources}`).join('; ');
  }

  /** The headers of the site's file at `path`, which begins with a slash; `hub` for one that is not the usual. */
  static of(path: string, hub = SiteHeaders.HUB): Record<string, string> {
    const matching = SiteHeaders.RULES.filter((rule) => (rule.path.endsWith('*') ? path.startsWith(rule.path.slice(0, -1)) : path === rule.path));
    const headers: Record<string, string> = Object.assign({}, ...matching.map((rule) => rule.headers));
    return Object.fromEntries(Object.entries(headers).map(([name, value]) => [name, value.replaceAll(SiteHeaders.HUB, hub)]));
  }

  /** The `_headers` file of a site served at `base`: `/`, or `/v1/` say. */
  static file(base = '/'): string {
    return SiteHeaders.RULES.map(({ path, why, headers }) =>
      [`# ${why}`, `${base.replace(/\/+$/, '')}${path}`, ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`), ''].join('\n')).join('\n');
  }
}
