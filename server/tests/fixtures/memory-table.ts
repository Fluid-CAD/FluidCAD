import type { RecordTable } from '../../src/project-store/record-table.ts';

/** What `IndexedDbTable` is in a browser, which clones what goes in and out. A handle is no plain object: it stays the one it is. */
export class MemoryTable<T extends { id: string }> implements RecordTable<T> {
  private readonly records = new Map<string, T>();

  async all(): Promise<T[]> {
    return [...this.records.values()].map((record) => ({ ...record }));
  }

  async get(id: string): Promise<T | null> {
    const record = this.records.get(id);
    return record ? { ...record } : null;
  }

  async update(id: string, change: (record: T | null) => T | null): Promise<T | null> {
    const next = change(await this.get(id));
    if (next === null) {
      this.records.delete(id);
    } else {
      this.records.set(id, { ...next });
    }
    return next;
  }
}
