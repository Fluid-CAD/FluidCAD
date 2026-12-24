import type { SiteFiles } from './site-files.ts';

export type Fetch = (request: string, init?: RequestInit) => Promise<Response>;

/** Another form of these caches gets another number, and the old ones go. */
const PREFIX = 'fluidcad-1 ';
/** Where a copy says that it is whole. No file of the site has this name. */
const MARK = '~whole';
const AT_ONCE = 4;

/** A copy of one folder of the site, in one build. It is no use until it is whole, which it says itself, last of all. */
export class KeptCopy {
  private constructor(readonly folder: string, readonly build: string, private readonly root: string, private readonly storage: CacheStorage) {}

  static of(storage: CacheStorage, root: string, folder: string, build: string): KeptCopy {
    return new KeptCopy(folder, build, root, storage);
  }

  /** Every copy there is, whole or not, the oldest first. */
  static async all(storage: CacheStorage, root: string): Promise<KeptCopy[]> {
    return (await storage.keys())
      .filter((name) => name.startsWith(PREFIX))
      .map((name) => name.slice(PREFIX.length).split('@'))
      .map(([folder, build]) => new KeptCopy(folder, build, root, storage));
  }

  /** Caches of ours in a form that is no longer in use. */
  static async old(storage: CacheStorage): Promise<string[]> {
    return (await storage.keys()).filter((name) => /^fluidcad-\d+ /.test(name) && !name.startsWith(PREFIX));
  }

  async isWhole(): Promise<boolean> {
    return await (await this.open()).match(this.urlOf(MARK)) !== undefined;
  }

  async match(path: string): Promise<Response | null> {
    return await (await this.open()).match(this.urlOf(path), { ignoreVary: true }) ?? null;
  }

  /**
   * Gets what is missing, until `isLate`. Resolves with whether the copy is whole then; rejects when a file cannot be had, or stored.
   *
   * @param coming Has each file that is on its way, by its address and for as long as it is: what has it once it is here, or null when it did not come.
   */
  async complete({ files }: SiteFiles, fetch: Fetch, isLate: () => boolean, coming: Map<string, () => Promise<Response | null>>): Promise<boolean> {
    const cache = await this.open();
    const has = new Set((await cache.keys()).map(({ url }) => url));
    const missing = Object.keys(files).filter((path) => !has.has(this.urlOf(path)));
    const next = async (): Promise<void> => {
      while (missing.length > 0 && !isLate()) {
        const path = missing.shift()!;
        const url = this.urlOf(path);
        const stored = this.store(cache, path, files[path], fetch);
        coming.set(url, () => stored.then(() => this.match(path), (): null => null));
        await stored.finally(() => coming.delete(url));
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, next));
    if (missing.length > 0) {
      return false;
    }
    if (!has.has(this.urlOf(MARK))) {
      await cache.put(this.urlOf(MARK), new Response(null));
    }
    return true;
  }

  async drop(): Promise<void> {
    await this.storage.delete(this.name);
  }

  private get name(): string {
    return `${PREFIX}${this.folder}@${this.build}`;
  }

  private open(): Promise<Cache> {
    return this.storage.open(this.name);
  }

  private urlOf(path: string): string {
    return `${this.root}${this.folder === '' ? '' : `${this.folder}/`}${path}`;
  }

  private async store(cache: Cache, path: string, size: number | null, fetch: Fetch): Promise<void> {
    // A file named by its content is had from the browser's own cache, where the page left it.
    if (await this.storeOnce(cache, path, size, () => fetch(this.urlOf(path), { cache: KeptCopy.isNamedByContent(path) ? 'default' : 'no-cache' }))) {
      return;
    }
    if (!await this.storeOnce(cache, path, size, () => fetch(this.urlOf(path), { cache: 'reload' }))) {
      throw new Error(`${this.urlOf(path)} is not the file the site was built with.`);
    }
  }

  private async storeOnce(cache: Cache, path: string, size: number | null, get: () => Promise<Response>): Promise<boolean> {
    const response = await get();
    // The page of a network one has to log in to is an answer as well. Ours all have this header, and need it.
    if (response.status !== 200 || response.headers.get('Cross-Origin-Embedder-Policy') === null) {
      throw new Error(`${this.urlOf(path)} was answered with ${response.status}.`);
    }
    let received = 0;
    const count = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        received += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const headers = new Headers(response.headers);
    // Of the file on its way, no longer of what is stored.
    ['Content-Encoding', 'Content-Length'].forEach((name) => headers.delete(name));
    await cache.put(this.urlOf(path), new Response(response.body?.pipeThrough(count) ?? null, { headers }));
    if (size !== null && received !== size) {
      await cache.delete(this.urlOf(path));
      return false;
    }
    return true;
  }

  static isNamedByContent(path: string): boolean {
    return /^(assets\/|engine\/(worker|kernel|fonts)-)/.test(path);
  }
}
