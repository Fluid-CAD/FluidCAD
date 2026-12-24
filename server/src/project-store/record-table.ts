/**
 * Records kept by their `id`, across visits and shared by every tab of the
 * app. {@link IndexedDbTable} is the one a browser uses; what is behind it
 * is a parameter for the tests, which have none.
 */
export interface RecordTable<T extends { id: string }> {
  all(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  /**
   * Replaces the record with what `change` makes of it, in one step whatever
   * other tabs do: it is given null when there is none, and answers null to
   * remove it. Resolves with that answer once it is kept.
   */
  update(id: string, change: (record: T | null) => T | null): Promise<T | null>;
}

/**
 * Every version of the app at this address opens the same databases, old
 * ones too. So neither a database's version nor its tables ever change, for a
 * browser refuses the older version of one that is newer: what is to be kept
 * besides goes in a database of its own.
 */
const VERSION = 1;
const TABLES = {
  /** Projects in the browser's own storage, and folders the user picked. */
  'fluidcad-projects': ['projects', 'folders'],
  /** What the user set, whatever the project. */
  'fluidcad-preferences': ['preferences'],
  /** The editor's settings, as the desktop has them in `~/.fluidcad/preferences.json`. */
  'fluidcad-settings': ['settings'],
  /** Text typed and not saved. */
  'fluidcad-drafts': ['drafts'],
  /** A picture of each project. */
  'fluidcad-thumbnails': ['thumbnails'],
  /** What packages keep for the user: the desktop's `~/.fluidcad/data`, one record a file. */
  'fluidcad-package-data': ['files'],
} as const;

type Database = keyof typeof TABLES;

export class IndexedDbTable<T extends { id: string }> implements RecordTable<T> {
  private readonly database: Database;

  constructor(private readonly name: (typeof TABLES)[Database][number]) {
    this.database = (Object.keys(TABLES) as Database[]).find((database) => (TABLES[database] as readonly string[]).includes(name));
  }

  all(): Promise<T[]> {
    return this.transact('readonly', (table, answer) => {
      const request = table.getAll();
      request.onsuccess = () => answer(request.result as T[]);
    });
  }

  get(id: string): Promise<T | null> {
    return this.transact('readonly', (table, answer) => {
      const request = table.get(id);
      request.onsuccess = () => answer((request.result as T | undefined) ?? null);
    });
  }

  update(id: string, change: (record: T | null) => T | null): Promise<T | null> {
    return this.transact('readwrite', (table, answer) => {
      const request = table.get(id);
      request.onsuccess = () => {
        const next = change((request.result as T | undefined) ?? null);
        if (next === null) {
          table.delete(id);
        } else {
          table.put(next);
        }
        answer(next);
      };
    });
  }

  /** Resolves with what `work` answered once the transaction is over, and rejects when it did not go through. */
  private async transact<R>(mode: IDBTransactionMode, work: (table: IDBObjectStore, answer: (result: R) => void) => void): Promise<R> {
    // Opened each time: an open connection would keep a tab with a newer version of the app from starting.
    const database = await this.open();
    try {
      return await new Promise<R>((resolve, reject) => {
        const transaction = database.transaction(this.name, mode);
        let result: R;
        transaction.oncomplete = () => resolve(result);
        transaction.onabort = () => reject(transaction.error);
        work(transaction.objectStore(this.name), (answered) => { result = answered; });
      });
    } finally {
      database.close();
    }
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.database, VERSION);
      request.onupgradeneeded = () => TABLES[this.database].forEach((name) => request.result.createObjectStore(name, { keyPath: 'id' }));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
