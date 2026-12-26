import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';
import { HtmlDocuments } from '../server/src/html-view/html-document.ts';
import { PrintDocuments } from '../server/src/html-view/print-views.ts';
import type { SiteHeaderRule } from './site-headers.ts';

/**
 * The documents that sandboxed frames start as, `frames/` of the site: the
 * page of an HTML view or of a package's workspace, the same for a project
 * that lets its views load from the network, and a document to print. Each
 * takes what it shows from the app and becomes it, under the policy it was
 * served with, which is the engine's own for the same page on the desktop.
 */
export class FrameBuild {
  /** The folder of the site they go in. */
  static readonly FOLDER = 'frames';
  static readonly PAGE = 'page.html';
  static readonly NETWORK_PAGE = 'network.html';
  static readonly PRINT = 'print.html';

  /**
   * Takes the document to print. Its own scripts do not run: the policy
   * has the hash of this one and of the one the engine puts in the document.
   */
  private static readonly PRINT_SHELL = [
    '(function () {',
    "'use strict';",
    'var host = window.parent;',
    'if (host === window) { return; }',
    'function take(event) {',
    "if (event.source !== host || event.origin !== location.origin || !event.data || event.data.channel !== 'fluidcad-shell' || event.data.type !== 'page') { return; }",
    "removeEventListener('message', take);",
    'document.open(); document.write(event.data.html); document.close();',
    '}',
    "addEventListener('message', take);",
    "addEventListener('load', function () { setTimeout(function () { host.postMessage({ channel: 'fluidcad-shell', version: 1, type: 'ready' }, '*'); }, 0); });",
    '})();',
  ].join(' ');

  /** What they are served with. The site's rule for every file adds `nosniff` and the isolation the app's page needs of its frames. */
  static readonly RULES: readonly SiteHeaderRule[] = [
    {
      path: `/${FrameBuild.FOLDER}/${FrameBuild.PAGE}`,
      why: 'A page of a package or of a project: an origin of its own, no connections, and no files but those it was handed.',
      headers: FrameBuild.headers(HtmlDocuments.policy('blob:')),
    },
    {
      path: `/${FrameBuild.FOLDER}/${FrameBuild.NETWORK_PAGE}`,
      why: 'The same for a project that lets its HTML views load from the network (`htmlView.network` in fluidcad.json).',
      headers: FrameBuild.headers(HtmlDocuments.policy('blob:', { network: true })),
    },
    {
      path: `/${FrameBuild.FOLDER}/${FrameBuild.PRINT}`,
      why: 'A document to print: none of its own scripts runs.',
      headers: FrameBuild.headers(HtmlDocuments.printPolicy(null)
        .replace("script-src 'none'", `script-src ${[FrameBuild.PRINT_SHELL, PrintDocuments.script()].map(FrameBuild.hash).join(' ')}`)),
    },
  ];

  /** Writes them into the site at `site`. */
  static async write(site: string): Promise<void> {
    const { outputFiles } = await build({
      entryPoints: [path.join(import.meta.dirname, 'frames/page-shell.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      logLevel: 'warning',
    });
    const page = FrameBuild.document(outputFiles[0].text.trim());
    const documents = {
      [FrameBuild.PAGE]: page, [FrameBuild.NETWORK_PAGE]: page, [FrameBuild.PRINT]: FrameBuild.document(FrameBuild.PRINT_SHELL),
    };
    fs.mkdirSync(path.join(site, FrameBuild.FOLDER), { recursive: true });
    Object.entries(documents).forEach(([name, text]) => fs.writeFileSync(path.join(site, FrameBuild.FOLDER, name), text));
  }

  private static document(script: string): string {
    return `<!doctype html><meta charset="utf-8"><script>${script}</script>`;
  }

  /**
   * Only the app's own page may have one in a frame: whoever does says what it
   * shows. The browser's own cache is all that has one without a network
   * (`web/page/frame-shells.ts`), and has it for as long as this says; a
   * version's never changes.
   */
  private static headers(policy: string): Record<string, string> {
    return { 'Content-Security-Policy': `${policy.replaceAll('blob: blob:', 'blob:')}; frame-ancestors 'self'`, 'Referrer-Policy': 'no-referrer', 'X-DNS-Prefetch-Control': 'off', 'Cache-Control': 'public, max-age=2592000' };
  }

  private static hash(script: string): string {
    return `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
  }
}
