/** How an engine's page asks the shell to print (`fluidcadDesktop.printHtml`). */
export type PrintHtmlOptions = {
  /** A PDF saved where the user picks, instead of the system print dialog. */
  pdf?: boolean;
};

/** What printing came to, as the page is told it. */
export type PrintHtmlResult =
  | { result: 'printed' | 'cancelled' }
  | { result: 'saved'; path: string }
  | { result: 'failed'; error: string };

/** A print view's path on its engine: `/api/print-view/<id>`, and nothing after it. */
const PRINT_VIEW_PATH = /^\/api\/print-view\/[A-Za-z0-9-]+$/;

/** Characters no file name holds on one of the three systems, and control characters. */
const NOT_IN_NAMES = /[\u0000-\u001f\u007f<>:"/\\|?*]+/g;

/** The longest name a PDF is offered under, before `.pdf`. */
const MAX_NAME_CHARS = 120;

/**
 * The checks on a print an engine's page asks for (workspace plan 3.3.1),
 * made before any window is: what may be printed, what the options are, and
 * what the native print's answer means. Kept apart from the window that
 * prints, so they are tested without Electron.
 */
export class PrintRequests {
  /**
   * Whether a page at `documentUrl` may have the shell print `url`: a print
   * view of the engine that served the page. The same HTTP origin, the path
   * `/api/print-view/<id>`, no query, no fragment, no credentials. The page
   * is engine-versioned and could be anything; this keeps the hidden window
   * to the one kind of document the engine makes to be printed.
   */
  static allowed(url: string, documentUrl: string): boolean {
    let target: URL;
    let page: URL;
    try {
      target = new URL(url);
      page = new URL(documentUrl);
    } catch {
      return false;
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return false;
    }
    // A URL with no origin of its own (`data:`, `file:`, a shell document) reads as "null": it matches nothing.
    if (page.origin === 'null' || target.origin !== page.origin) {
      return false;
    }
    if (target.username !== '' || target.password !== '' || target.search !== '' || target.hash !== '') {
      return false;
    }
    return PRINT_VIEW_PATH.test(target.pathname);
  }

  /** The options the page passed: `{ pdf: true }` saves a PDF, anything else opens the print dialog. */
  static options(raw: unknown): { pdf: boolean } {
    const pdf = typeof raw === 'object' && raw !== null && (raw as PrintHtmlOptions).pdf === true;
    return { pdf };
  }

  /**
   * What `webContents.print`'s callback says, as the page is told it: the
   * job sent, the dialog cancelled, or the reason it failed.
   */
  static outcome(success: boolean, failureReason?: string): PrintHtmlResult {
    if (success) {
      return { result: 'printed' };
    }
    if (failureReason === 'cancelled') {
      return { result: 'cancelled' };
    }
    return { result: 'failed', error: failureReason ? `The print failed: ${failureReason}.` : 'The print failed.' };
  }

  /**
   * The file name a PDF is offered under: the document's title made a file
   * name, else "Print". `title` is what the window reads as the title, which
   * for a document with none is its URL (`url`), not a name.
   */
  static pdfName(title: string, url: string): string {
    const text = title.trim();
    const named = text !== '' && !url.includes(text);
    const base = named
      ? text.replace(NOT_IN_NAMES, ' ').replace(/\s+/g, ' ').replace(/^[.\s]+/, '').slice(0, MAX_NAME_CHARS).trim()
      : '';
    return `${base === '' ? 'Print' : base}.pdf`;
  }
}
