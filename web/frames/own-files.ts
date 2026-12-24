/** A page as the app hands it to the shell. Mirrored in `ui/src/engine-transport/handed-page.ts`: the app does not import this code. */
export type HandedPage = {
  /** The document as the engine serves it, its bridge in it. */
  html: string;
  /** The document's path in the folder its files are in. */
  name: string;
  /** The files it may load, by their path in the folder. */
  files: Record<string, { type: string; bytes: ArrayBuffer }>;
  /** Files beside it that it was not handed: there were too many. */
  left: string[];
  /** Files are beside it that it is never handed: it is no page of a package. */
  isAlone: boolean;
};

/**
 * The files a page may load, which came with it: each is a `blob:` made
 * here, in the page's own frame. No server answers this frame, so an address
 * the page writes (`img/logo.png`) is looked up here and the blob's put in
 * its place, by every part of the shell that finds one.
 *
 * An address of the page's folder that no file has becomes one under
 * {@link root}, which the frame's policy refuses, saying which it was
 * (`LoadProblems`).
 */
export class OwnFiles {
  /** Stands for the page's folder. Nothing is there, and nothing may be loaded from it. */
  private readonly root: string;
  /** The folder of the shell, which the document's addresses are relative to for the browser. */
  private readonly shell: string;
  private readonly urls = new Map<string, string>();

  /** `shell` is the address of the shell's own document, `document` the path of the page's in its folder. */
  constructor(shell: string, private readonly document: string) {
    this.shell = new URL('.', shell).href;
    this.root = `${this.shell}~/`;
  }

  /** Gives `name` its address. */
  add(name: string, url: string): void {
    this.urls.set(name, url);
  }

  /** Every file and its address. */
  entries(): [name: string, url: string][] {
    return [...this.urls];
  }

  /**
   * The file of the page's folder that `address` means where it is written:
   * in the file `from`, or else in the document. Null for any other address.
   */
  nameOf(address: string, from: string = this.document): string | null {
    const url = this.resolve(address.trim(), from);
    return url === null ? null : OwnFiles.decoded(url.pathname.slice(new URL(this.root).pathname.length));
  }

  /** What to load for `address`, written as in {@link nameOf}; null when it is not of the page's folder and stays as it is. */
  urlOf(address: string, from: string = this.document): string | null {
    const url = this.resolve(address.trim(), from);
    const own = url && this.urls.get(this.nameOf(url.href)!);
    return url && (own === undefined ? url.href : own + url.hash);
  }

  /** Whether the page has the file. */
  has(name: string): boolean {
    return this.urls.has(name);
  }

  /** The address of the file `name` in {@link root}: what `import.meta.url` says in it. */
  addressOf(name: string): string {
    return new URL(name.split('/').map(encodeURIComponent).join('/'), this.root).href;
  }

  /** `address` under {@link root}, or null when it leads elsewhere. */
  private resolve(address: string, from: string): URL | null {
    if (address === '' || address.startsWith('#')) {
      return null;
    }
    const absolute = OwnFiles.parsed(address);
    // What a script made absolute by the document's own address is of the document's folder.
    const isOfDocument = absolute !== null && absolute.href.startsWith(this.shell) && !absolute.href.startsWith(this.root);
    const url = isOfDocument
      ? OwnFiles.parsed(absolute.href.slice(this.shell.length), this.addressOf(this.document))
      : absolute ?? OwnFiles.parsed(address, this.addressOf(from));
    return url?.href.startsWith(this.root) ? url : null;
  }

  private static parsed(address: string, base?: string): URL | null {
    try {
      return new URL(address, base);
    } catch {
      return null;
    }
  }

  private static decoded(path: string): string {
    try {
      return decodeURIComponent(path);
    } catch {
      return path;
    }
  }
}
