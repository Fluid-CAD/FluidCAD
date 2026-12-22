import fs from 'fs';
import path from 'path';

/** What a document or a file of an HTML view is served with. */
export type HtmlDocumentOptions = {
  /** The project allows loads from the network (`"htmlView": { "network": true }` in fluidcad.json). */
  network?: boolean;
  /**
   * More path-limited sources, each an absolute URL prefix, allowed wherever
   * the document's own files are: files the server lends the page from
   * outside its own folder. Written by the server, never taken from a request.
   */
  sources?: readonly string[];
};

/**
 * One directive of an HTML view's Content-Security-Policy. `files`: the
 * view's own files (the path-limited `<base>` source) are allowed too.
 * `network`: `https:` is allowed too when the project allows the network.
 */
type PolicyRow = { directive: string; sources: readonly string[]; files?: true; network?: true };

/**
 * The policy of every HTML view response, as one table (plan 2.9). The page
 * can show anything and reach nothing:
 * - `sandbox` without `allow-same-origin`: an opaque origin, so no cookies,
 *   no storage and no reading of any `/api` response, even when the URL is
 *   opened on its own in a tab.
 * - `connect-src 'none'` closes fetch, XHR, EventSource and WebSocket, which
 *   CORS does not; network or not, it stays closed.
 * - `frame-src`, `worker-src`, `form-action` and `base-uri` closed: no
 *   nested page, no worker, no form sent anywhere, no `<base>` to move where
 *   relative URLs land.
 * - Scripts and styles inline, pictures and fonts as `data:`, and the
 *   view's own files (a file view's siblings) under `<base>`.
 */
const POLICY: readonly PolicyRow[] = [
  { directive: 'sandbox', sources: ['allow-scripts', 'allow-forms'] },
  { directive: 'default-src', sources: ["'none'"] },
  { directive: 'script-src', sources: ["'unsafe-inline'"], files: true, network: true },
  { directive: 'style-src', sources: ["'unsafe-inline'"], files: true, network: true },
  { directive: 'img-src', sources: ['data:', 'blob:'], files: true, network: true },
  { directive: 'font-src', sources: ['data:'], files: true, network: true },
  { directive: 'media-src', sources: ['data:', 'blob:'], files: true },
  { directive: 'connect-src', sources: ["'none'"] },
  { directive: 'frame-src', sources: ["'none'"] },
  { directive: 'worker-src', sources: ["'none'"] },
  { directive: 'form-action', sources: ["'none'"] },
  { directive: 'base-uri', sources: ["'none'"] },
];

/**
 * The headers beside the policy: no sniffing a file into a type it was not
 * served as, nothing kept in a cache (a view is replaced in place under its
 * id), no referrer sent with a load (it would carry the view's id), and no
 * DNS prefetch (a link's host name looked up is a message sent out).
 */
const FIXED_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-DNS-Prefetch-Control': 'off',
});

/**
 * The files a file view may load from its own folder, by extension: styles,
 * scripts, pictures, fonts and data. Anything else is refused. (A document
 * of an opaque origin loads fonts and module scripts in CORS mode, which
 * this route does not answer: those two load only as `data:` or inline.)
 */
const FILE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
});

/** The extensions a file view's document may have. */
const DOCUMENT_EXTENSIONS: readonly string[] = ['.html', '.htm'];

/**
 * The scripts the server puts first in a document, by file name: the files
 * beside this module that {@link HtmlDocuments.script} reads. A name that is
 * not listed here is never read from disk.
 */
const SCRIPTS = ['bridge.js', 'workspace-client.js'] as const;

/** The name of a script the server puts in a document. */
export type HtmlDocumentScript = (typeof SCRIPTS)[number];

/** A doctype, at the start of what it is matched against. */
const DOCTYPE = /^<!doctype[^>]*>/i;

/**
 * Serving an HTML view (`server/src/routes/html-view.ts`): the headers every
 * response carries, the bridge put first in every document, the types a
 * view's files may be.
 */
export class HtmlDocuments {
  /** The scripts' sources as they are put in a document, each read once (the files of {@link SCRIPTS} beside this module). */
  private static readonly scripts = new Map<HtmlDocumentScript, string>();

  /**
   * The headers of every response under `/api/html-view/<id>/`: the policy
   * built from {@link POLICY}, with `base` (the absolute URL prefix of the
   * view's own files, `http://<host>/api/html-view/<id>/files/`) as a
   * path-limited source, and the fixed headers. A null `base` lends no
   * files: an answer about no view, or a Host a source cannot name.
   */
  static headers(base: string | null, options: HtmlDocumentOptions = {}): Record<string, string> {
    return { 'Content-Security-Policy': HtmlDocuments.policy(base, options), ...FIXED_HEADERS };
  }

  /**
   * The headers of every answer under `/api/print-view/` (workspace plan
   * 3.3.1): the policy of {@link printPolicy} and the fixed headers.
   */
  static printHeaders(nonce: string | null): Record<string, string> {
    return { 'Content-Security-Policy': HtmlDocuments.printPolicy(nonce), ...FIXED_HEADERS };
  }

  /**
   * A print view's policy: the HTML view's of {@link POLICY}, except that the
   * sandbox allows modals (`print()` is one) besides scripts and nothing
   * else, and scripts run only with `nonce`: the one script the server puts
   * in the document, never the document's own. Nothing is lent, no files and
   * no network: a print document is self-contained. A null `nonce` runs no
   * script at all, for an answer that is no document.
   */
  static printPolicy(nonce: string | null): string {
    return POLICY.map((row) => {
      if (row.directive === 'sandbox') {
        return 'sandbox allow-modals allow-scripts';
      }
      if (row.directive === 'script-src') {
        return `script-src ${nonce === null ? "'none'" : `'nonce-${nonce}'`}`;
      }
      return `${row.directive} ${row.sources.join(' ')}`;
    }).join('; ');
  }

  /** The Content-Security-Policy value alone. */
  static policy(base: string | null, options: HtmlDocumentOptions = {}): string {
    return POLICY.map((row) => {
      const sources = [...row.sources];
      if (row.files && base !== null) {
        sources.push(base);
      }
      if (row.files && options.sources) {
        sources.push(...options.sources);
      }
      if (row.network && options.network) {
        sources.push('https:');
      }
      return `${row.directive} ${sources.join(' ')}`;
    }).join('; ');
  }

  /**
   * `html` with `scripts` put first in it, each as an inline `<script>`, in
   * the order given: right after the doctype when there is one (before it
   * would put the document in quirks mode), else at the very start. A byte
   * order mark is dropped: the response says its charset.
   */
  static withBridge(html: string, ...scripts: string[]): string {
    const text = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
    const tag = scripts.map(script => `<script>${script}</script>`).join('');
    const end = HtmlDocuments.doctypeEnd(text);
    return end < 0 ? tag + text : text.slice(0, end) + tag + text.slice(end);
  }

  /**
   * Where the doctype ends, when the document opens with one (after blank
   * space and comments), else -1. A scan rather than one pattern: a pattern
   * over any number of comments backtracks without end on a document that
   * has many and no doctype.
   */
  static doctypeEnd(text: string): number {
    let at = 0;
    for (;;) {
      while (at < text.length && /\s/.test(text[at])) {
        at++;
      }
      if (!text.startsWith('<!--', at)) {
        break;
      }
      const close = text.indexOf('-->', at + 4);
      if (close < 0) {
        return -1;
      }
      at = close + 3;
    }
    const doctype = DOCTYPE.exec(text.slice(at, at + 1024));
    return doctype ? at + doctype[0].length : -1;
  }

  /**
   * A script as it is put in a document: the file `name` on one line, its
   * comment lines dropped, so the page's own line numbers are unchanged.
   */
  static script(name: HtmlDocumentScript): string {
    let source = HtmlDocuments.scripts.get(name);
    if (source === undefined) {
      source = HtmlDocuments.compact(HtmlDocuments.readScript(name));
      HtmlDocuments.scripts.set(name, source);
    }
    return source;
  }

  /** The bridge as it is put in a document (`bridge.js`). */
  static bridgeScript(): string {
    return HtmlDocuments.script('bridge.js');
  }

  /** The workspace client as it is put in a package workspace's page, after the bridge (`workspace-client.js`). */
  static workspaceClientScript(): string {
    return HtmlDocuments.script('workspace-client.js');
  }

  /** Source on one line: comment lines dropped, the rest trimmed and joined. Every statement in a script of {@link SCRIPTS} ends with a semicolon for this. */
  static compact(source: string): string {
    return source
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line !== '' && !line.startsWith('//'))
      .join(' ');
  }

  /** The content type a view's file is served as, or null when it is no type a view may load. */
  static fileType(file: string): string | null {
    return FILE_TYPES[path.extname(file).toLowerCase()] ?? null;
  }

  /** Whether `file` may be a file view's document: an `.html` or `.htm` file. */
  static isDocument(file: string): boolean {
    return DOCUMENT_EXTENSIONS.includes(path.extname(file).toLowerCase());
  }

  /**
   * The text of the document's `<title>`, its entities read, or null when it
   * has none: the name a view gets when it was given none.
   */
  static titleOf(html: string): string | null {
    // A title is in the head: the start of the document is enough, and keeps the search short.
    const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html.slice(0, 64 * 1024));
    if (!match) {
      return null;
    }
    const text = match[1]
      .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => HtmlDocuments.codePoint(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, dec: string) => HtmlDocuments.codePoint(parseInt(dec, 10)))
      .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, name: string) => NAMED[name] ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    return text === '' ? null : text;
  }

  /**
   * A script of {@link SCRIPTS} from beside this module:
   * `server/src/html-view/` when the server runs from source,
   * `server/dist/html-view/` in a build, where `build:server` copies it. A
   * build that lacks the copy reads the source beside it; with neither,
   * documents go out without the script, which costs what it reports and
   * nothing of the isolation.
   */
  private static readScript(name: HtmlDocumentScript): string {
    if (!SCRIPTS.includes(name)) {
      return '';
    }
    const here = import.meta.dirname;
    const candidates = [path.join(here, name), path.resolve(here, '../../src/html-view', name)];
    for (const candidate of candidates) {
      try {
        return fs.readFileSync(candidate, 'utf8');
      } catch {
        // The next place.
      }
    }
    console.warn(`FluidCAD: the HTML view script ${name} is missing; pages will load without it.`);
    return '';
  }

  private static codePoint(value: number): string {
    return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
  }
}

const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Read at start, so a missing file shows in the log when the server comes up.
for (const name of SCRIPTS) {
  HtmlDocuments.script(name);
}
