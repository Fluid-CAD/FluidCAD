import { createHash } from 'crypto';
import { HubConfig } from '../server/src/hub/hub-config.ts';
import { FrameBuild } from './frame-build.ts';
import type { HeaderRule } from './header-rules.ts';
import { SERVICE_WORKER, SITE_FILES } from './service-worker/site-files.ts';
import { EngineVersions } from './start/engine-versions.ts';
import { USAGE_COLLECTOR } from './usage/usage-address.ts';

/** A rule of the site's, with the reason for it, which goes into the file. */
export type SiteHeaderRule = HeaderRule & { why: string };

/**
 * The headers the site must be served with, for every server of it: the one
 * here (`serve.ts`) and a static host, both of which read the site's
 * `_headers`. Rules add up, and no two that match one file name the same
 * header, which hosts do not agree about.
 *
 * The site is the start page at its root and each version of the editor in a
 * folder of its own. What a version needs is written beside it when it is
 * built, so the releases after it serve it as it was made to be.
 */
export class SiteHeaders {
  /** What a static host reads, of the form Cloudflare Pages and Netlify share. */
  static readonly FILE = '_headers';
  /** A version's own rules, in its folder. */
  static readonly VERSION_FILE = 'headers.txt';

  /** What both pages report their use to (`web/usage`), and the engine's worker may not reach: it runs the code of models and packages. */
  static readonly USAGE = USAGE_COLLECTOR;

  /** The one other site the editor's page may ask, and again not the worker. */
  static readonly HUB = HubConfig.DEFAULT_URL;

  /** The one script the editor has in its markup: what an icon does when its picture is missing (`ICON_IMG_FALLBACK` in `ui/src/ui/object-icons.ts`). */
  static readonly ICON_FALLBACK = `this.onerror=null;this.src='icons/solid.png'`;

  /** A browser may keep it, and asks each time whether it is still so. What no rule names is served with this too. */
  static readonly LOOKED_FOR_ANEW = 'no-cache';

  private static readonly FOR_GOOD = {
    why: 'Named by their content: they never change.',
    headers: { 'Cache-Control': 'public, max-age=31536000, immutable' },
  };

  /** Of the start page, and of everything at once. */
  static readonly SITE: readonly SiteHeaderRule[] = [
    {
      path: '/*',
      why: 'Memory shared between threads, which the kernel needs, is only for a page that lets nothing in from elsewhere.',
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        // Firefox takes a frame of an origin of its own (`FrameBuild`) for another site's. Everything here is public.
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Content-Type-Options': 'nosniff',
        // Cloudflare Pages adds one of its own that has browsers report to it, unless there is one: this has them forget it.
        'NEL': '{"max_age":0}',
      },
    },
    ...['/', '/index.html'].map((path) => ({
      path,
      why: 'The start page runs its own code only, and reaches no other site but to report how the app is used.',
      headers: { 'Content-Security-Policy': SiteHeaders.policy({ 'connect-src': `'self' ${SiteHeaders.USAGE}`, ...SiteHeaders.PAGE }), 'Cache-Control': SiteHeaders.LOOKED_FOR_ANEW },
    })),
    ...[EngineVersions.FILE, SITE_FILES].map((file) => ({
      path: `/${file}`,
      why: 'What a release changes is looked for anew each time.',
      headers: { 'Cache-Control': SiteHeaders.LOOKED_FOR_ANEW },
    })),
    {
      path: `/${SERVICE_WORKER}`,
      why: 'The service worker asks this site alone, and is looked for anew at every visit: a bad one is replaced by the next.',
      headers: { 'Content-Security-Policy': `default-src 'none'; connect-src 'self'`, 'Cache-Control': SiteHeaders.LOOKED_FOR_ANEW },
    },
    { path: '/assets/*', ...SiteHeaders.FOR_GOOD },
  ];

  /** Of one version of the editor, by path in its folder. */
  static readonly VERSION: readonly SiteHeaderRule[] = [
    ...['/', '/index.html'].map((path) => ({
      path,
      why: 'The page runs its own code only, and reaches no other site but the hub for packages and the one it reports how the app is used to. Monaco and the page write styles in place.',
      headers: { 'Content-Security-Policy': SiteHeaders.policy({
        'script-src': `'self' 'unsafe-hashes' 'sha256-${createHash('sha256').update(SiteHeaders.ICON_FALLBACK).digest('base64')}'`,
        'connect-src': `'self' ${SiteHeaders.HUB} ${SiteHeaders.USAGE}`,
        ...SiteHeaders.PAGE,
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
    ...['/assets/*', '/engine/worker-*', '/engine/kernel-*', '/engine/fonts-*'].map((path) => ({ path, ...SiteHeaders.FOR_GOOD })),
    ...FrameBuild.RULES,
  ];

  private static get PAGE(): Record<string, string> {
    return { 'style-src': `'self' 'unsafe-inline'`, 'img-src': `'self' data: blob:`, 'font-src': `'self' data:` };
  }

  private static policy(directives: Record<string, string>): string {
    const policy = { 'default-src': `'self'`, ...directives, 'object-src': `'none'`, 'base-uri': `'none'`, 'form-action': `'none'`, 'frame-ancestors': `'self'` };
    return Object.entries(policy).map(([name, sources]) => `${name} ${sources}`).join('; ');
  }

  /** `rules` as a static host reads them. */
  static text(rules: readonly SiteHeaderRule[]): string {
    return rules.map(({ path, why, headers }) =>
      [`# ${why}`, path, ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`), ''].join('\n')).join('\n');
  }

  /**
   * The `_headers` file of a site served at `base`, `/` or `/app/` say.
   *
   * @param versions The {@link VERSION_FILE} of each version, by its folder.
   */
  static file(base: string, versions: Record<string, string>): string {
    const root = base.replace(/\/+$/, '');
    return [
      SiteHeaders.under(root, SiteHeaders.text(SiteHeaders.SITE)),
      ...Object.entries(versions).map(([folder, text]) => SiteHeaders.under(`${root}/${folder}`, text)),
    ].join('\n');
  }

  private static under(folder: string, text: string): string {
    return text.replace(/^\//gm, `${folder}/`);
  }
}
