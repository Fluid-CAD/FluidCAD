import { Bytes } from '../bytes.ts';
import { HtmlDocuments } from './html-document.ts';
import { HtmlViewError } from './html-views.ts';

/** A document held for printing (workspace plan 3.3.1). */
export type PrintView = {
  readonly id: string;
  /** The document as the host handed it. */
  readonly html: string;
  /** The title the host gave, on one line; null when it gave none. */
  readonly title: string | null;
  readonly createdAt: number;
};

/**
 * The script the server puts first in every print document, the only one
 * the policy runs (by its nonce). In a frame, the browser's way of printing,
 * it prints the document once it has loaded and tells the page hosting the
 * frame when the print starts and when it is over:
 *
 *   { channel: 'fluidcad-print', version: 1, type: 'beforeprint' | 'afterprint' }
 *
 * At the top of a window it does nothing: the desktop shell loads the
 * document in a hidden window of its own and prints it natively, and a
 * `print()` there would open a second dialog.
 *
 * The message goes to `parent` with target origin '*', as the bridge's do
 * (bridge.js): the document's origin is opaque, and the host accepts it only
 * from its own frame's window. `print()` returns before the dialog closes
 * in Chromium and Firefox (seen in the spike of 3.3.1), so `afterprint` is
 * the one sign that it closed; it comes whether the user printed or
 * cancelled. On one line, every statement ended with a semicolon.
 */
const PRINT_SCRIPT = [
  '(function () {',
  "'use strict';",
  'var host = window.parent;',
  'if (host === window) { return; }',
  "function tell(type) { host.postMessage({ channel: 'fluidcad-print', version: 1, type: type }, '*'); }",
  "addEventListener('beforeprint', function () { tell('beforeprint'); });",
  "addEventListener('afterprint', function () { tell('afterprint'); });",
  "addEventListener('load', function () { print(); });",
  '})();',
].join(' ');

/** The characters a title cannot hold as they are inside `<title>`. */
const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** A print document as it is served: the print script put in it, a title when it has none. */
export class PrintDocuments {
  /** A nonce for one answer: 128 random bits, in base64. */
  static nonce(): string {
    return Bytes.toBase64(crypto.getRandomValues(new Uint8Array(16)));
  }

  /** The print script, as it is put in a document ({@link PRINT_SCRIPT}). */
  static script(): string {
    return PRINT_SCRIPT;
  }

  /**
   * The document of `view` as one answer serves it: the print script with
   * `nonce` first (right after the doctype when there is one, as the bridge
   * goes in an HTML view), then `<title>` with the view's title when the
   * document has no title of its own, then the document as it was handed.
   *
   * First rather than appended: a document that ends inside an unclosed
   * `<script>`, or in the middle of a tag, swallows whatever is appended
   * after it, and the print would never start (seen in the spike, in
   * Chromium and Firefox). Nothing a document holds reaches a script that
   * comes before it. A byte order mark is dropped: the answer says its
   * charset.
   */
  static compose(view: PrintView, nonce: string): string {
    const text = view.html.charCodeAt(0) === 0xfeff ? view.html.slice(1) : view.html;
    let head = `<script nonce="${nonce}">${PRINT_SCRIPT}</script>`;
    if (view.title !== null && HtmlDocuments.titleOf(text) === null) {
      head += `<title>${PrintDocuments.escape(view.title)}</title>`;
    }
    const end = HtmlDocuments.doctypeEnd(text);
    return end < 0 ? head + text : text.slice(0, end) + head + text.slice(end);
  }

  /** `text` with the characters markup reads escaped. */
  static escape(text: string): string {
    return text.replace(/[&<>"']/g, character => ESCAPES[character]);
  }
}

/**
 * The documents the server holds for printing, in memory. A workspace hands
 * one over (`page.print`); the host loads it, in a hidden frame in a browser
 * or a hidden window in the desktop shell, and it prints itself or is
 * printed.
 *
 * Each goes once the print it was made for is over (the host removes it),
 * else {@link LIFETIME_MS} after it was handed over; at most
 * {@link MAX_VIEWS} are held, the oldest let go for a new one. A document is
 * at most {@link MAX_HTML_BYTES}. Ids are random (`crypto.randomUUID`): the
 * URL cannot be guessed.
 */
export class PrintViews {
  static readonly MAX_VIEWS = 8;
  static readonly MAX_HTML_BYTES = 4 * 1024 * 1024;
  static readonly LIFETIME_MS = 5 * 60 * 1000;
  static readonly MAX_TITLE_CHARS = 200;

  /** In the order handed over, the oldest first. */
  private readonly entries = new Map<string, PrintView>();

  /** `clock` tells the time in milliseconds; the tests give their own. */
  constructor(private readonly clock: () => number = Date.now) {}

  /**
   * Hold a document under a fresh id; the oldest goes when there are more
   * than {@link MAX_VIEWS}.
   *
   * @throws {HtmlViewError} 413 when the document is over {@link MAX_HTML_BYTES}.
   */
  add(input: { html: string; title?: string | null }): PrintView {
    const size = Bytes.sizeOfText(input.html);
    if (size > PrintViews.MAX_HTML_BYTES) {
      throw new HtmlViewError(413, `The document is ${size} bytes; a print takes at most ${PrintViews.MAX_HTML_BYTES} bytes (4 MiB). Make its pictures smaller.`, 'too-large');
    }
    this.prune();
    const view: PrintView = {
      id: crypto.randomUUID(),
      html: input.html,
      title: PrintViews.cleanTitle(input.title),
      createdAt: this.clock(),
    };
    this.entries.set(view.id, view);
    for (const id of this.entries.keys()) {
      if (this.entries.size <= PrintViews.MAX_VIEWS) {
        break;
      }
      this.entries.delete(id);
    }
    return view;
  }

  /** The document of `id`, or null when there is none or it has expired. */
  get(id: string): PrintView | null {
    this.prune();
    return this.entries.get(id) ?? null;
  }

  /** Forget a document: its print is over. False when there is none of that id. */
  remove(id: string): boolean {
    this.prune();
    return this.entries.delete(id);
  }

  /** The documents held now. */
  get size(): number {
    this.prune();
    return this.entries.size;
  }

  /** A title on one line, cut to {@link MAX_TITLE_CHARS}; null when there is nothing left. */
  static cleanTitle(title: string | null | undefined): string | null {
    const text = String(title ?? '').replace(/\s+/g, ' ').trim().slice(0, PrintViews.MAX_TITLE_CHARS);
    return text === '' ? null : text;
  }

  /** Let go of every document older than {@link LIFETIME_MS}. */
  private prune(): void {
    const now = this.clock();
    for (const [id, view] of this.entries) {
      if (now - view.createdAt >= PrintViews.LIFETIME_MS) {
        this.entries.delete(id);
      }
    }
  }
}
