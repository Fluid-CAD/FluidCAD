/** The browser's caches, in memory, with as much room as {@link FakeCaches.room} says in bytes. */
export class FakeCaches {
  room = Infinity;
  private readonly caches = new Map<string, Map<string, { bytes: ArrayBuffer; status: number; headers: [string, string][] }>>();

  /** As the browser's type has it, of which only what a service worker of ours uses is here. */
  get storage(): CacheStorage {
    return {
      keys: async () => [...this.caches.keys()],
      delete: async (name: string) => this.caches.delete(name),
      open: async (name: string) => this.open(name),
    } as unknown as CacheStorage;
  }

  /** The addresses in each cache. */
  get contents(): Record<string, string[]> {
    return Object.fromEntries([...this.caches].map(([name, files]) => [name, [...files.keys()]]));
  }

  private get used(): number {
    return [...this.caches.values()].flatMap((files) => [...files.values()]).reduce((sum, { bytes }) => sum + bytes.byteLength, 0);
  }

  private open(name: string): object {
    const files = this.caches.get(name) ?? new Map();
    this.caches.set(name, files);
    return {
      keys: async () => [...files.keys()].map((url) => ({ url })),
      match: async (url: string) => {
        const file = files.get(url);
        return file && new Response(file.bytes, { status: file.status, headers: file.headers });
      },
      put: async (url: string, response: Response) => {
        const bytes = await response.arrayBuffer();
        if (this.used - (files.get(url)?.bytes.byteLength ?? 0) + bytes.byteLength > this.room) {
          throw new DOMException('No room', 'QuotaExceededError');
        }
        files.set(url, { bytes, status: response.status, headers: [...response.headers] });
      },
      delete: async (url: string) => files.delete(url),
    };
  }
}
