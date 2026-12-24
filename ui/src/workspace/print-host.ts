import { desktop, type DesktopPrintResult } from '../desktop';
import { engineFetch } from '../engine-transport/engine-transport';
import { putFrame } from '../engine-transport/handed-page';

/**
 * What a print came to, as a workspace's frame is told it. The desktop's
 * native print says whether it `printed` or the user `cancelled`, or that
 * it `saved` a PDF. A browser does not say: its print is `closed` once its
 * dialog closed, whether it printed or not.
 */
export type PrintOutcome = 'printed' | 'cancelled' | 'saved' | 'closed';

/** A document a workspace asked to print (`page.print`), checked. */
export type PrintRequest = {
  /** The whole document. Its own scripts do not run, so it holds everything inline. */
  html: string;
  /** The title it prints under when it has no `<title>`; null for none. */
  title: string | null;
  /** On the desktop, a PDF saved where the user picks instead of the print dialog. A browser's dialog offers Save as PDF itself. */
  pdf: boolean;
};

/** How the desktop shell prints a print view natively: `fluidcadDesktop.printHtml`. */
export type NativePrint = (url: string, options: { pdf?: boolean }) => Promise<DesktopPrintResult>;

/** What the print host needs of the page; each defaults to the page's own. */
export type PrintHostDeps = {
  /** How the print view routes are called. */
  fetch?: typeof engineFetch;
  /** The desktop shell's native print; null in a browser, and in a shell older than the page. */
  nativePrint?: () => NativePrint | null;
  /** Where the hidden frame is put. */
  container?: () => HTMLElement;
};

/**
 * Prints a document a workspace hands over (`page.print`, workspace plan
 * 3.3.1, WP C2) as a page of its own, so that it prints alone, with its own
 * `@page` rules. The engine holds it as a print view (`POST
 * /api/print-view`) and serves it with a policy under which none of its
 * own scripts runs, only the engine's print script; once the print is over,
 * whatever it came to, the engine is told to forget it (`DELETE`).
 *
 * On the desktop the shell prints the view natively, from a hidden window of
 * its own (`printHtml`): the system's print dialog, or with `pdf` a Save
 * dialog for a PDF, and it says what came of it.
 *
 * In a browser, and in a shell older than the page, the view is loaded in a
 * hidden frame of the app's page, sandboxed to scripts and modals only, whose
 * print script prints it once it has loaded and says `beforeprint` and
 * `afterprint`. Only those messages, from that frame's window, are heard.
 * `print()` returns at once in Chromium and Firefox, so the print is over at
 * `afterprint`, which comes whether the user printed or cancelled. The print
 * must start within {@link START_MS}, and its dialog may stay open for
 * {@link DIALOG_MS}; then the frame comes down. A `load` of the frame after
 * the document's is the document gone elsewhere (a meta refresh) and takes
 * the frame down at once, as `SandboxedFrame` does. An abort (the workspace
 * closed) takes it down too.
 */
export class PrintHost {
  /** The print view routes, from the page's address. */
  static readonly ROUTE = 'api/print-view';
  /** How long the frame has to start its print: until its `beforeprint`. */
  static readonly START_MS = 60_000;
  /** How long a browser's print dialog may stay open, once it opened. */
  static readonly DIALOG_MS = 30 * 60_000;
  /** The tag of the print script's messages; their shape is version 1. */
  static readonly CHANNEL = 'fluidcad-print';
  /** The hidden frame's sandbox: its print script runs, and may print. Nothing else: no same origin, no navigation of the app. */
  static readonly SANDBOX = 'allow-modals allow-scripts';

  private readonly fetch: typeof engineFetch;
  private readonly nativePrint: () => NativePrint | null;
  private readonly container: () => HTMLElement;

  constructor(deps: PrintHostDeps = {}) {
    this.fetch = deps.fetch ?? engineFetch;
    this.nativePrint = deps.nativePrint ?? PrintHost.desktopPrint;
    this.container = deps.container ?? (() => document.body);
  }

  /** The desktop shell's native print, bound; null when the page has none. */
  static desktopPrint(): NativePrint | null {
    const api = desktop();
    return api?.printHtml ? (url, options) => api.printHtml!(url, options) : null;
  }

  /**
   * Print `request`: resolves to what it came to once its dialog closed;
   * rejects with a sentence when it could not be printed, or when `signal`
   * aborted first (the frame comes down; a native dialog the shell holds
   * stays up until the user closes it).
   */
  async print(request: PrintRequest, signal: AbortSignal): Promise<PrintOutcome> {
    const id = await this.hold(request);
    try {
      if (signal.aborted) {
        throw PrintHost.aborted();
      }
      const native = this.nativePrint();
      return native ? await PrintHost.printNatively(native, id, request.pdf) : await this.printInFrame(id, signal);
    } finally {
      void this.forget(id);
    }
  }

  /** The document held by the engine as a print view: its id. Rejects with the engine's sentence. */
  private async hold(request: PrintRequest): Promise<string> {
    const response = await this.fetch(PrintHost.ROUTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request.title === null ? { html: request.html } : { html: request.html, title: request.title }),
    });
    const body = await response.json().catch(() => null) as { id?: unknown; error?: unknown } | null;
    if (!response.ok || typeof body?.id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(body.id)) {
      throw new Error(typeof body?.error === 'string' ? body.error : `The document could not be held for printing (HTTP ${response.status}).`);
    }
    return body.id;
  }

  /** The print is over: the engine forgets the view. What it answers changes nothing. */
  private async forget(id: string): Promise<void> {
    try {
      await this.fetch(`${PrintHost.ROUTE}/${id}`, { method: 'DELETE' });
    } catch {
      // The view is dropped after its lifetime anyway.
    }
  }

  /** The shell prints the view at its absolute address (it prints nothing else), and says what came of it. */
  private static async printNatively(native: NativePrint, id: string, pdf: boolean): Promise<PrintOutcome> {
    const url = new URL(`${PrintHost.ROUTE}/${id}`, document.baseURI).href;
    const answer = await native(url, { pdf });
    if (answer?.result === 'printed' || answer?.result === 'cancelled' || answer?.result === 'saved') {
      return answer.result;
    }
    throw new Error(answer?.result === 'failed' && typeof answer.error === 'string' && answer.error !== '' ? answer.error : 'The document could not be printed.');
  }

  /** The view in a hidden frame of the page, which prints itself: `closed` at its `afterprint`. */
  private printInFrame(id: string, signal: AbortSignal): Promise<PrintOutcome> {
    return new Promise<PrintOutcome>((resolve, reject) => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', PrintHost.SANDBOX);
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('aria-hidden', 'true');
      frame.tabIndex = -1;
      frame.title = 'Print';
      // Laid out, so it prints, but not seen and not in the way.
      frame.className = 'fixed left-0 top-0 w-px h-px opacity-0 border-0 pointer-events-none';

      let loads = 0;
      let timer = setTimeout(() => finish(new Error(`The print did not start in ${PrintHost.START_MS / 1000} seconds.`)), PrintHost.START_MS);
      const finish = (outcome: PrintOutcome | Error) => {
        clearTimeout(timer);
        window.removeEventListener('message', heard);
        signal.removeEventListener('abort', aborted);
        given.stop();
        frame.remove();
        if (outcome instanceof Error) {
          reject(outcome);
        } else {
          resolve(outcome);
        }
      };
      const heard = (event: MessageEvent) => {
        if (event.source === null || event.source !== frame.contentWindow) {
          return;
        }
        const data = event.data as { channel?: unknown; version?: unknown; type?: unknown } | null;
        if (data === null || typeof data !== 'object' || data.channel !== PrintHost.CHANNEL || data.version !== 1) {
          return;
        }
        if (data.type === 'beforeprint') {
          // The dialog is up: the user may take their time, within reason.
          clearTimeout(timer);
          timer = setTimeout(() => finish(new Error(`The print dialog was open for ${PrintHost.DIALOG_MS / 60_000} minutes, so the print was given up.`)), PrintHost.DIALOG_MS);
        } else if (data.type === 'afterprint') {
          finish('closed');
        }
      };
      const aborted = () => finish(PrintHost.aborted());
      frame.addEventListener('load', () => {
        loads += 1;
        if (loads > given.loads) {
          finish(new Error('The document to print tried to leave its frame.'));
        }
      });
      window.addEventListener('message', heard);
      signal.addEventListener('abort', aborted);
      const given = putFrame(this.container(), frame, `${PrintHost.ROUTE}/${id}`, { shell: 'print' });
    });
  }

  private static aborted(): Error {
    return new Error('The workspace closed before the print was over.');
  }
}
