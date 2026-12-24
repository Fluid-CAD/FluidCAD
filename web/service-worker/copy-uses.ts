/** What is remembered of the versions, to know which copies to give up. */
interface Uses {
  /** When each version was last opened, in milliseconds since the epoch, by its folder. */
  openedAt: Record<string, number>;
  /** The folders of the versions the user's projects are pinned to; null until the start page said so. */
  pinned: string[] | null;
  /** When there was last no room for a copy. */
  fullAt: number | null;
}

const NONE: Uses = { openedAt: {}, pinned: null, fullAt: null };
/** No name of a copy (`KeptCopy`), so none is taken for one. */
const CACHE = 'fluidcad-uses';
const KEY = '/uses';

/** The versions of the last while that are kept whether a project needs them or not: one goes back to look. */
const RECENT = 2;

/** Which versions are in use, as far as is known. In a cache of its own, being all a service worker and its site always have. */
export class CopyUses {
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: CacheStorage) {}

  opened(folder: string): Promise<void> {
    return this.change((uses) => ({ ...uses, openedAt: { ...uses.openedAt, [folder]: Date.now() } }));
  }

  pinned(folders: string[]): Promise<void> {
    return this.change((uses) => ({ ...uses, pinned: folders }));
  }

  wasFull(): Promise<void> {
    return this.change((uses) => ({ ...uses, fullAt: Date.now() }));
  }

  async fullAt(): Promise<number | null> {
    return (await this.read()).fullAt;
  }

  /** Of `folders`, those no project is known to need, and that were not opened lately. */
  async unneeded(folders: string[]): Promise<string[]> {
    const { pinned } = await this.read();
    if (pinned === null) {
      return [];
    }
    const recent = (await this.byAge(folders)).slice(-RECENT);
    return folders.filter((folder) => !pinned.includes(folder) && !recent.includes(folder));
  }

  /** `folders`, the one opened longest ago first, and before that those that were never. */
  async byAge(folders: string[]): Promise<string[]> {
    const { openedAt } = await this.read();
    return [...folders].sort((a, b) => (openedAt[a] ?? 0) - (openedAt[b] ?? 0));
  }

  private change(change: (uses: Uses) => Uses): Promise<void> {
    const written = this.writing.then(async () => {
      const uses = change(await this.read());
      await (await this.storage.open(CACHE)).put(KEY, new Response(JSON.stringify(uses)));
    }).catch(() => {
      // It is a help, and no more.
    });
    this.writing = written;
    return written;
  }

  private async read(): Promise<Uses> {
    try {
      const kept = await (await this.storage.open(CACHE)).match(KEY);
      return kept ? { ...NONE, ...await kept.json() } : NONE;
    } catch {
      return NONE;
    }
  }
}
