import { BrowserWindow, dialog, type WebContents } from 'electron';
import fs from 'fs';
import { inLastDirectory, rememberDirectory } from '../dialog-directory';
import { PrintRequests, type PrintHtmlResult } from './print-requests';

/**
 * Native printing for an engine's page (workspace plan 3.3.1, step 3). The
 * page hands the engine a document to print, which serves it as a print view
 * (`/api/print-view/<id>`); the shell loads that in a hidden window of its
 * own and prints it, with the system's print dialog or as a PDF the user
 * saves, then closes the window. The document prints alone, at the size and
 * margins of its own `@page` rules.
 *
 * The window is as closed as a window gets: no preload (the document gets
 * no bridge of any kind), a sandboxed renderer, scripts off (the document's
 * own are refused by its policy already, and the server's print script is
 * for a frame), no navigation (a `<meta http-equiv="refresh">` would
 * otherwise take it to another page, seen in the spike), no new windows.
 */
export class PrintWindow {
  /** How long a print view may take to load before the print is given up. */
  static readonly LOAD_TIMEOUT_MS = 30_000;

  /** The pages, by WebContents id, with a print open: one at a time each. */
  private static readonly printing = new Set<number>();

  /**
   * Print `url` for the page `sender`, as `options` say: answers once the
   * dialog has closed. Refused for anything but a print view of the engine
   * that served the page ({@link PrintRequests.allowed}), and while the page
   * has a print open already.
   */
  static async print(sender: WebContents, url: unknown, options: unknown): Promise<PrintHtmlResult> {
    if (typeof url !== 'string' || !PrintRequests.allowed(url, sender.getURL())) {
      return { result: 'failed', error: 'The shell prints only a print view of the engine that served this page.' };
    }
    const id = sender.id;
    if (PrintWindow.printing.has(id)) {
      return { result: 'failed', error: 'A print is open for this window already.' };
    }
    PrintWindow.printing.add(id);
    const { pdf } = PrintRequests.options(options);
    const owner = BrowserWindow.fromWebContents(sender);
    const window = PrintWindow.create(owner);
    // The page's window closes or the page goes: so does its print.
    const close = () => {
      if (!window.isDestroyed()) {
        window.destroy();
      }
    };
    sender.once('destroyed', close);
    try {
      await PrintWindow.load(window, url);
      return pdf ? await PrintWindow.savePdf(window, owner, url) : await PrintWindow.printNatively(window);
    } catch (err) {
      return { result: 'failed', error: err instanceof Error ? err.message : String(err) };
    } finally {
      if (!sender.isDestroyed()) {
        sender.removeListener('destroyed', close);
      }
      close();
      PrintWindow.printing.delete(id);
    }
  }

  /** The hidden window a print view is loaded in, locked where it is. */
  private static create(owner: BrowserWindow | null): BrowserWindow {
    const window = new BrowserWindow({
      show: false,
      ...(owner ? { parent: owner } : {}),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        javascript: false,
      },
    });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Every navigation the document starts, of the window or of a frame; `loadURL` is not one.
    contents.on('will-frame-navigate', (event) => event.preventDefault());
    return window;
  }

  /**
   * Load the print view, refusing anything but the document itself: an
   * expired or unknown id answers 404 with a message, which is no print.
   */
  private static async load(window: BrowserWindow, url: string): Promise<void> {
    let status = 0;
    window.webContents.once('did-navigate', (_event, _url, httpResponseCode) => {
      status = httpResponseCode;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The print view took too long to load.')), PrintWindow.LOAD_TIMEOUT_MS);
    });
    try {
      await Promise.race([window.loadURL(url), late]);
    } finally {
      clearTimeout(timer);
    }
    if (status !== 200) {
      throw new Error(status === 404 ? 'The print view is gone: it was printed already, or it expired.' : `The print view answered ${status}.`);
    }
  }

  /**
   * The system print dialog on the hidden window: printed or cancelled when
   * it closes. A window destroyed meanwhile (its page went) is cancelled.
   */
  private static printNatively(window: BrowserWindow): Promise<PrintHtmlResult> {
    return new Promise((resolve) => {
      window.once('closed', () => resolve({ result: 'cancelled' }));
      window.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        resolve(PrintRequests.outcome(success, failureReason));
      });
    });
  }

  /**
   * The document as a PDF, at its own `@page` size (Letter otherwise, seen in
   * the spike), saved where the user picks in the Save dialog.
   */
  private static async savePdf(window: BrowserWindow, owner: BrowserWindow | null, url: string): Promise<PrintHtmlResult> {
    const data = await window.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true });
    const options = inLastDirectory<Electron.SaveDialogOptions>({
      defaultPath: PrintRequests.pdfName(window.webContents.getTitle(), url),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    const choice = owner && !owner.isDestroyed()
      ? await dialog.showSaveDialog(owner, options)
      : await dialog.showSaveDialog(options);
    if (choice.canceled || !choice.filePath) {
      return { result: 'cancelled' };
    }
    rememberDirectory(choice.filePath);
    await fs.promises.writeFile(choice.filePath, data);
    return { result: 'saved', path: choice.filePath };
  }
}
