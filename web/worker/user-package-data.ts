import type { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import type { RouteReply } from '../../server/src/http/dispatch.ts';
import type { PackageDataChange } from '../../server/src/packages/package-data-watcher.ts';
import { PackageData, type PackageDataScope } from '../../server/src/packages/package-data.ts';
import { IndexedDbTable, type RecordTable } from '../../server/src/project-store/record-table.ts';
import { PackageDataWrites } from './package-data-writes.ts';
import { USER_HOME } from './user-home.ts';

/** A file a package keeps for the user: `@acme/nest/prices.json` is `prices.json` of `@acme/nest`. */
export interface PackageDataRecord {
  id: string;
  bytes: Uint8Array;
  mtimeMs: number;
}

/** What one tab tells the others: the files it wrote or removed. */
type Told = { ids: string[] };
type Channel = Pick<BroadcastChannel, 'postMessage' | 'close' | 'onmessage'>;

/**
 * What packages keep for the user, whatever the project (`~/.fluidcad/data`
 * on the desktop): in this browser's IndexedDB, for every project and tab of
 * its profile.
 *
 * The engine reads files at once, and a database answers later. So the
 * whole of it is put into the engine's files before the engine starts, and
 * read there. A request that changes some of it is answered once the change
 * is kept, and as refused when it could not be: the files are then again as
 * they are kept. So the next one begins only after that, or it would be undone
 * with this one, or pass for kept on this one's word. What another tab changed
 * is read again when that tab says so, and in its turn too.
 */
export class UserPackageData {
  private static readonly ROOT = `${USER_HOME}/${PackageData.DIR}`;
  private static readonly CHANNEL = 'fluidcad-package-data';

  private onChange: (change: PackageDataChange) => void = () => {};
  /** The packages whose changes are told. */
  private watched: ReadonlySet<string> = new Set();
  /** The time of each file as it is kept: `MemoryFiles` never gives two changes the same. */
  private times = new Map<string, number>();
  /** Settles when everything begun so far is over. */
  private last: Promise<unknown> = Promise.resolve();

  private constructor(
    private readonly files: MemoryFiles,
    private readonly table: RecordTable<PackageDataRecord>,
    private readonly channel: Channel,
  ) {}

  /** Puts everything kept into `files`. Where the browser keeps nothing there is nothing, and a write is refused. */
  static async open(
    files: MemoryFiles,
    table: RecordTable<PackageDataRecord> = new IndexedDbTable('files'),
    channel: Channel = new BroadcastChannel(UserPackageData.CHANNEL),
  ): Promise<UserPackageData> {
    const data = new UserPackageData(files, table, channel);
    files.loadDirectory(UserPackageData.ROOT);
    (await table.all().catch((): PackageDataRecord[] => [])).forEach((record) => data.put(record));
    channel.onmessage = ({ data: told }: MessageEvent<Told>) => void data.inTurn(() => data.adopt(told.ids));
    return data;
  }

  /** Tells `onChange` of each change of the packages it is given, in the project (`noteProjectFile`) and here, as the desktop's `PackageDataWatcher` does. */
  watch(onChange: (change: PackageDataChange) => void) {
    this.onChange = onChange;
    return {
      watch: async (packages: readonly string[]) => { this.watched = new Set(packages); },
      noteWrite: async () => {},
      close: async () => this.channel.close(),
    };
  }

  /** A file of the project changed: one of a package's own is told. */
  noteProjectFile({ path }: ProjectFileEvent): void {
    if (path.startsWith(`${PackageData.DIR}/`)) {
      this.tell('project', [path.slice(PackageData.DIR.length + 1)]);
    }
  }

  /** Has `write`, a request that changes files here, done and what it changed kept. Answers its reply, or a refusal when the browser would not keep it. */
  keep(write: () => Promise<RouteReply>): Promise<RouteReply> {
    return this.inTurn(async () => this.store(await write()));
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = this.last.then(work);
    this.last = done.catch(() => {});
    return done;
  }

  private async store(reply: RouteReply): Promise<RouteReply> {
    const now = this.listing();
    const ids = [...new Set([...now.keys(), ...this.times.keys()])].filter((id) => now.get(id) !== this.times.get(id));
    if (ids.length === 0) {
      return reply;
    }
    this.times = now;
    try {
      await Promise.all(ids.map((id) => this.table.update(id, () => this.recordOf(id))));
    } catch (err) {
      await this.read(ids);
      return UserPackageData.refusal(err);
    }
    this.channel.postMessage({ ids } satisfies Told);
    // After the answer, by which the page knows its own write.
    setTimeout(() => this.tell('user', ids), 0);
    return reply;
  }

  private async adopt(ids: string[]): Promise<void> {
    await this.read(ids);
    this.tell('user', ids);
  }

  /** Reads `ids` again as they are kept. */
  private async read(ids: string[]): Promise<void> {
    await Promise.all(ids.map(async (id) => {
      const record = await this.table.get(id).catch((): null => null);
      if (record === null) {
        this.files.unload(`${UserPackageData.ROOT}/${id}`);
        this.times.delete(id);
      } else {
        this.put(record);
      }
    }));
  }

  private put({ id, bytes, mtimeMs }: PackageDataRecord): void {
    this.files.load(`${UserPackageData.ROOT}/${id}`, bytes, mtimeMs);
    this.times.set(id, mtimeMs);
  }

  private recordOf(id: string): PackageDataRecord | null {
    const file = `${UserPackageData.ROOT}/${id}`;
    const stat = this.files.stat(file);
    return stat && { id, bytes: this.files.readBytes(file), mtimeMs: stat.mtimeMs };
  }

  private tell(scope: PackageDataScope, ids: string[]): void {
    const changes = new Map<string, string[]>();
    for (const file of ids.map((id) => PackageData.locate(id)).filter((found) => found !== null && this.watched.has(found.package))) {
      changes.set(file.package, [...changes.get(file.package) ?? [], file.path]);
    }
    changes.forEach((paths, name) => this.onChange({ package: name, scope, paths: paths.sort() }));
  }

  /** The time of every file kept, by its id. */
  private listing(directory = ''): Map<string, number> {
    const times = new Map<string, number>();
    for (const { name, kind } of this.files.list(`${UserPackageData.ROOT}/${directory}`)) {
      const id = `${directory}${name}`;
      if (kind === 'directory') {
        this.listing(`${id}/`).forEach((time, inside) => times.set(inside, time));
      } else {
        times.set(id, this.files.stat(`${UserPackageData.ROOT}/${id}`)!.mtimeMs);
      }
    }
    return times;
  }

  private static refusal(err: unknown): RouteReply {
    const isFull = (err as Error | null)?.name === 'QuotaExceededError';
    return PackageDataWrites.refusal(isFull
      ? 'This browser has no room left for the file, so it was not kept.'
      : 'This browser keeps no files for FluidCAD here, as in a private window, so the file was not kept.');
  }
}
