import type { OwnFiles } from './own-files.ts';

/** How the document's own bridge tells the app of an error (`server/src/html-view/bridge.js`). */
const CHANNEL = 'fluidcad-frame';

/**
 * Says why a file the page asked for did not come. The browser knows only
 * that the policy refused an address, one under the shell's folder that the
 * page never wrote.
 */
export class LoadProblems {
  /** As many as the bridge tells. */
  private static readonly MAX = 20;
  private readonly told = new Set<string>();

  /** `left`: the files beside the page that it was not handed. `isAlone`: it was handed none, whatever there is. */
  constructor(private readonly files: OwnFiles, private readonly left: ReadonlySet<string>, private readonly isAlone: boolean) {}

  /** Listens from now on, before the bridge does. */
  listen(): void {
    window.addEventListener('securitypolicyviolation', (event) => {
      const name = this.files.nameOf(event.blockedURI);
      if (name !== null) {
        event.stopImmediatePropagation();
        this.tell(event.effectiveDirective === 'connect-src'
          ? `The page may not fetch '${name}': it has no connections, not even to its own files. Load it as a script, a style or a picture.`
          : this.missing(name));
      }
    }, true);
    window.addEventListener('error', ({ target }) => {
      if (target instanceof Element) {
        const address = target.getAttribute('src') ?? target.getAttribute('href') ?? '';
        const name = this.files.nameOf(address);
        if (name !== null) {
          this.tell(this.missing(name));
        } else if (/^https:/i.test(address)) {
          this.tell(`${address} could not be loaded. In the browser version a site has to let others use its files (Cross-Origin-Resource-Policy, or CORS and a crossorigin attribute).`);
        }
      }
    }, true);
  }

  tell(message: string): void {
    if (this.told.size < LoadProblems.MAX && !this.told.has(message)) {
      this.told.add(message);
      window.parent.postMessage({ channel: CHANNEL, version: 1, type: 'error', message }, '*');
    }
  }

  private missing(name: string): string {
    if (this.isAlone) {
      return `'${name}' was not given to the page: in the browser version, an HTML view loads no files beside it. Put it in the page itself: a script or a style inline, a picture as a data: address.`;
    }
    return this.left.has(name)
      ? `'${name}' was not given to the page: a browser hands it only so many files, the nearest first, and there are more beside it.`
      : `The page has no file '${name}' that it could load.`;
  }
}
