import { LateLoads } from './late-loads.ts';
import { LoadProblems } from './load-problems.ts';
import { OwnFiles, type HandedPage } from './own-files.ts';
import { OwnMarkup } from './own-markup.ts';
import { OwnScripts } from './own-scripts.ts';
import { OwnStyles } from './own-styles.ts';

/** The tag of what the shell and the app say to each other; their shape is version 1. */
const CHANNEL = 'fluidcad-shell';

/**
 * The document every HTML view and every page of a package's workspace starts
 * as, where no server can answer a frame: it takes the page from the app and
 * becomes it.
 *
 * What holds the page in is none of this code, which shares the page's
 * window and could be undone by it, but what this document was served with
 * (`web/frame-build.ts`), which stays when it is written anew: `sandbox`,
 * for an origin of its own, and the engine's policy for such a page, with
 * `blob:` where the desktop has the address of the page's files. A page can
 * make a `blob:` of nothing it could not have written in its own markup.
 *
 * What a page is handed has its own origin, so it can read what is in it. A
 * package's page can on the desktop too (`package-ui.ts` serves `ui/` to any
 * origin); an HTML view there only shows the files beside it, so here it is
 * handed none (`HandedPage`).
 *
 * This code runs before the page's: it takes one page, from the window the
 * frame is in, of this site, and only `frame-ancestors` lets a window frame it.
 */
class PageShell {
  static start(): void {
    const host = window.parent;
    if (host === window) {
      return;
    }
    const take = (event: MessageEvent) => {
      if (event.source === host && event.origin === location.origin && event.data?.channel === CHANNEL && event.data.type === 'page') {
        window.removeEventListener('message', take);
        PageShell.show(event.data);
      }
    };
    window.addEventListener('message', take);
    // After this document's own load: the page's is the frame's second.
    window.addEventListener('load', () => setTimeout(() => host.postMessage({ channel: CHANNEL, version: 1, type: 'ready' }, '*'), 0));
  }

  private static show({ html, name, files: handed, left, isAlone }: HandedPage): void {
    const files = new OwnFiles(location.href, name);
    PageShell.make(files, handed);
    const problems = new LoadProblems(files, new Set(left), isAlone);
    const early: string[] = [];
    const markup = new OwnMarkup(files, (message) => early.push(message));
    const text = markup.document(html);
    OwnScripts.install(files);
    LateLoads.install(markup);
    // Opening it takes every listener off, so the page's own come after these.
    document.open();
    problems.listen();
    early.forEach((message) => problems.tell(message));
    document.write(text);
    document.close();
  }

  /** Makes every file one the page can load: the styles last, each after those it takes in, for the addresses in them. */
  private static make(files: OwnFiles, handed: HandedPage['files']): void {
    const styles = new Map<string, string>();
    for (const [name, { type, bytes }] of Object.entries(handed)) {
      if (type.startsWith('text/css')) {
        styles.set(name, new TextDecoder().decode(bytes));
      } else if (!type.startsWith('text/javascript')) {
        files.add(name, PageShell.blob(bytes, type));
      }
    }
    // A script imports by name, so all have to be there, whatever is in them yet.
    const scripts = Object.entries(handed).filter(([, { type }]) => type.startsWith('text/javascript'));
    scripts.forEach(([name]) => files.add(name, ''));
    scripts.forEach(([name, { type, bytes }]) => files.add(name, PageShell.blob(OwnScripts.rewrite(new TextDecoder().decode(bytes), files, name), type)));
    styles.forEach((_, name) => PageShell.makeStyle(name, styles, files, new Set()));
  }

  private static makeStyle(name: string, styles: Map<string, string>, files: OwnFiles, within: Set<string>): void {
    if (files.has(name) || within.has(name) || !styles.has(name)) {
      return;
    }
    const css = styles.get(name)!;
    within.add(name);
    OwnStyles.imports(css, files, name).forEach((taken) => PageShell.makeStyle(taken, styles, files, within));
    files.add(name, PageShell.blob(OwnStyles.rewrite(css, files, name), 'text/css; charset=utf-8'));
  }

  private static blob(content: BlobPart, type: string): string {
    return URL.createObjectURL(new Blob([content], { type }));
  }
}

PageShell.start();
