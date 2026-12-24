import { CopyUses } from './copy-uses.ts';
import { KeptCopy, type Fetch } from './kept-copy.ts';
import { OfflinePage } from './offline-page.ts';
import { SERVICE_WORKER, SITE_FILES, type CopyState, type SiteFiles } from './site-files.ts';

export interface SiteCopiesOptions {
  /** The address the site is at, with a slash at its end. */
  root: string;
  storage: CacheStorage;
  fetch(request: string | Request, init?: RequestInit): Promise<Response>;
  /** The addresses of the site's pages that are open, in whichever tab. */
  openPages(): Promise<string[]>;
}

/** A file of the site: of a version, whose folder is named, or of the start page, whose is the empty name. */
type Place = { folder: string; path: string };

/** For the start page while there is a copy: a release is seen at the next visit in any case. */
const PATIENCE_MS = 3_000;
/** A browser ends a service worker that takes long over one message; the page asks again. */
const SLICE_MS = 20_000;
/** After there was no room for a copy. */
const FULL_FOR_MS = 24 * 60 * 60 * 1000;

/**
 * The copies of the site that let it start without a network. A copy is one
 * folder in one build, and serves only once it is whole.
 *
 * It holds the site's own files and nothing else: a project is in the
 * browser's file storage or on the disk, and what is asked of the hub or of
 * an engine never comes by here.
 */
export class SiteCopies {
  private readonly uses: CopyUses;
  /** The whole copies of each folder, the newest first; read once. */
  private readonly whole = new Map<string, Promise<KeptCopy[]>>();
  private keeping: Promise<unknown> = Promise.resolve();
  /** The files that are on their way into a copy (`KeptCopy.complete`). */
  private readonly coming = new Map<string, () => Promise<Response | null>>();

  constructor(private readonly options: SiteCopiesOptions) {
    this.uses = new CopyUses(options.storage);
  }

  /** The answer to `request`, or null when it is none of ours and the browser is to go on as if nobody had asked. */
  answer(request: Request): Promise<Response> | null {
    const place = request.method === 'GET' && !request.headers.has('range') ? this.placeOf(request.url) : null;
    if (place === null) {
      return null;
    }
    return place.folder === '' && !KeptCopy.isNamedByContent(place.path) ? this.newest(request, place) : this.kept(request, place);
  }

  /** Has a whole copy of `folder` as the site has it now. One at a time; never rejects. */
  keep(folder: string): Promise<CopyState> {
    const kept = this.keeping.then(() => this.bringUpToDate(folder)).catch((): CopyState => 'failed');
    this.keeping = kept;
    return kept;
  }

  async notePins(folders: string[]): Promise<void> {
    await this.uses.pinned(folders);
    await this.sweep();
  }

  /** Gives up every copy no tab is using, and the ones that are not whole. */
  async makeRoom(): Promise<void> {
    const open = await this.openFolders();
    for (const copy of await this.all()) {
      if (!open.has(copy.folder) || !await copy.isWhole()) {
        await this.drop(copy);
      }
    }
    await this.uses.wasFull();
  }

  /** What an earlier form of this worker left. */
  async dropOld(): Promise<void> {
    await Promise.all((await KeptCopy.old(this.options.storage)).map((name) => this.options.storage.delete(name)));
  }

  /** Null for what is not the site's, and for what no copy has as it is of use only at once. */
  private placeOf(address: string): Place | null {
    const { root } = this.options;
    const url = address.split(/[?#]/)[0];
    if (!url.startsWith(root)) {
      return null;
    }
    const [, folder = '', path] = /^(?:(v\d[^/]*)\/)?(.*)$/.exec(url.slice(root.length))!;
    return path === SITE_FILES || (folder === '' && path === SERVICE_WORKER)
      ? null
      : { folder, path: path.replace(/(^|\/)index\.html$/, '$1') };
  }

  /** From the copy first: a version never changes. */
  private async kept(request: Request, place: Place): Promise<Response> {
    if (place.path === '') {
      void this.uses.opened(place.folder);
    }
    return await this.match(place) ?? await this.arriving(request, place) ?? await this.fromSite(request, place);
  }

  /** From the site first, for a release to be seen, and from the copy where the site does not answer, or takes its time. */
  private async newest(request: Request, place: Place): Promise<Response> {
    const kept = await this.match(place);
    if (kept === null) {
      return this.fromSite(request, place);
    }
    const asked = this.options.fetch(request).then((response) => (response.status >= 500 ? kept : response), () => kept);
    return Promise.race([asked, new Promise<Response>((resolve) => setTimeout(resolve, PATIENCE_MS, kept))]);
  }

  private async fromSite(request: Request, { folder, path }: Place): Promise<Response> {
    try {
      // WebKit does not pass on what a page asked for a worker's script with; its address does as well.
      return await this.options.fetch(request.destination === 'worker' ? request.url : request);
    } catch (error) {
      // In the place of a file with a policy of its own, as a sandboxed frame's, nothing else is ever given.
      if (request.mode === 'navigate' && /(^|\/)$/.test(path)) {
        return OfflinePage.response(folder === '' ? null : folder.slice(1), this.options.root);
      }
      throw error;
    }
  }

  /**
   * A file that is on its way into a copy just now, once it is there. A page
   * that asked for it beside that would have it from the same entry of the
   * browser's cache, and in Chromium one of the two is cut off where that
   * entry gets too large, as the kernel is for a window that keeps nothing.
   * Only what is named by its content: that is the same file in any build.
   */
  private async arriving({ url }: Request, { path }: Place): Promise<Response | null> {
    return KeptCopy.isNamedByContent(path) ? await this.coming.get(url)?.() ?? null : null;
  }

  private async match({ folder, path }: Place): Promise<Response | null> {
    for (const copy of await this.wholeOf(folder)) {
      const response = await copy.match(path);
      if (response !== null) {
        return response;
      }
    }
    return null;
  }

  private wholeOf(folder: string): Promise<KeptCopy[]> {
    let whole = this.whole.get(folder);
    if (whole === undefined) {
      whole = this.readWhole(folder).catch((): KeptCopy[] => []);
      this.whole.set(folder, whole);
    }
    return whole;
  }

  private async readWhole(folder: string): Promise<KeptCopy[]> {
    const whole: KeptCopy[] = [];
    for (const copy of (await this.all()).filter((candidate) => candidate.folder === folder)) {
      if (await copy.isWhole()) {
        whole.unshift(copy);
      }
    }
    return whole;
  }

  private async bringUpToDate(folder: string): Promise<CopyState> {
    const { root, storage } = this.options;
    const files = await this.filesOf(folder);
    if (files === null) {
      return (await this.wholeOf(folder)).length > 0 ? 'whole' : 'failed';
    }
    const fullAt = await this.uses.fullAt();
    const copy = KeptCopy.of(storage, root, folder, files.build);
    if (fullAt !== null && Date.now() - fullAt < FULL_FOR_MS && !await copy.isWhole()) {
      await copy.drop();
      return 'full';
    }
    const state = await this.complete(copy, files);
    this.whole.delete(folder);
    if (state === 'whole') {
      await this.dropOthers(copy);
      await this.sweep();
    }
    return state;
  }

  private async complete(copy: KeptCopy, files: SiteFiles): Promise<CopyState> {
    const until = Date.now() + SLICE_MS;
    const get: Fetch = (url, init) => this.options.fetch(url, init);
    for (;;) {
      try {
        return await copy.complete(files, get, () => Date.now() > until, this.coming) ? 'whole' : 'part';
      } catch (error) {
        if ((error as Error).name !== 'QuotaExceededError') {
          return 'failed';
        }
      }
      if (!await this.dropOldest(copy.folder)) {
        // The user's projects are kept in the same space, and need it more.
        await copy.drop();
        await this.uses.wasFull();
        return 'full';
      }
    }
  }

  /** What the site has in `folder` now, or null when it cannot be asked, or does not say. */
  private async filesOf(folder: string): Promise<SiteFiles | null> {
    try {
      const response = await this.options.fetch(`${this.options.root}${folder === '' ? '' : `${folder}/`}${SITE_FILES}`, { cache: 'no-cache' });
      const said = response.status === 200 ? await response.json() as SiteFiles : null;
      return typeof said?.build === 'string' && typeof said.files === 'object' ? said : null;
    } catch {
      return null;
    }
  }

  /** The builds before `newest`, once no tab has one of them open: it asks for more of its files as it goes. */
  private async dropOthers(newest: KeptCopy): Promise<void> {
    const pages = (await this.openPages()).filter((folder) => folder === newest.folder).length;
    for (const copy of await this.all()) {
      if (copy.folder === newest.folder && copy.build !== newest.build && (pages <= 1 || !await copy.isWhole())) {
        await this.drop(copy);
      }
    }
  }

  /** Gives up the versions nothing needs. */
  private async sweep(): Promise<void> {
    const open = await this.openFolders();
    const copies = (await this.all()).filter(({ folder }) => folder !== '');
    const unneeded = await this.uses.unneeded([...new Set(copies.map(({ folder }) => folder))]);
    for (const copy of copies) {
      if (unneeded.includes(copy.folder) && !open.has(copy.folder)) {
        await this.drop(copy);
      }
    }
  }

  /** For want of room: the version that was opened longest ago, but for `wanted` and those a tab has open. Answers whether there was one. */
  private async dropOldest(wanted: string): Promise<boolean> {
    const open = await this.openFolders();
    const copies = (await this.all()).filter(({ folder }) => folder !== '' && folder !== wanted && !open.has(folder));
    const [oldest] = await this.uses.byAge(copies.map(({ folder }) => folder));
    const dropped = copies.filter(({ folder }) => folder === oldest);
    await Promise.all(dropped.map((copy) => this.drop(copy)));
    return dropped.length > 0;
  }

  private async drop(copy: KeptCopy): Promise<void> {
    await copy.drop();
    this.whole.delete(copy.folder);
  }

  private all(): Promise<KeptCopy[]> {
    return KeptCopy.all(this.options.storage, this.options.root);
  }

  private async openFolders(): Promise<Set<string>> {
    return new Set(await this.openPages());
  }

  /** The folder of each page that is open. */
  private async openPages(): Promise<string[]> {
    return (await this.options.openPages()).map((url) => this.placeOf(url)?.folder).filter((folder) => folder !== undefined);
  }
}
