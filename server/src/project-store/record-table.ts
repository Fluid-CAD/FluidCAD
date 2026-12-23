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

const DATABASE = 'fluidcad-projects';
const VERSION = 1;
/** Projects in the browser's own storage, and folders the user picked. */
const TABLES = ['projects', 'folders'] as const;

export class IndexedDbTable<T extends { id: string }> implements RecordTable<T> {
  constructor(private readonly name: (typeof TABLES)[number]) {}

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
    const database = await IndexedDbTable.open();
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

  private static open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => TABLES.forEach((name) => request.result.createObjectStore(name, { keyPath: 'id' }));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
}
