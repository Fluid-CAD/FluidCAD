import fs from 'fs';
import path from 'path';
import chokidar, { type FSWatcher } from 'chokidar';
import { normalizePath } from '../normalize-path.ts';
import { PackageData, PACKAGE_DATA_SCOPES, type PackageDataScope } from './package-data.ts';

/** Files of one package's folder that changed, as the page is told (`package-data-changed`). */
export type PackageDataChange = {
  /** The package whose folder it is, `@acme/nest`. */
  package: string;
  /** Which of its two folders. */
  scope: PackageDataScope;
  /** The files, from the package's folder of that scope, forward slashes, sorted. */
  paths: string[];
};

export type PackageDataWatcherOptions = {
  /** The open project; null watches the FluidCAD folder's `data/` alone. */
  project: string | null;
  onChange(change: PackageDataChange): void;
  /** How long a burst of changes is gathered into one message per package and scope; {@link PackageDataWatcher.BATCH_MS} by default. */
  batchMs?: number;
};

/**
 * Tells of every file that changes in the folders of the packages in use
 * (`PackageData`, workspace-improvements-plan WP D1), in both scopes: a git
 * pull in the project, a file edited by hand, another window, another
 * project's write in the FluidCAD folder, and the page's own writes too (the
 * page drops their echo). Added, changed and removed files are told alike,
 * by path. Only data files are told (`PackageData.isDataPath`): never a
 * write's temp file, a dot-entry, or a type a data folder does not take.
 *
 * It watches `<project>/data` and `data` in the FluidCAD folder from the
 * folder each is in, and descends only into `data/` and, in it, the folders
 * of the packages it is given ({@link watch}): the project's other files,
 * the FluidCAD folder's engines and packages, another package's folder and
 * anything else under `data/` are never watched. So a `data/` folder made,
 * removed or made again is seen like any of its files. (Chokidar given a
 * missing folder watches its parent too, but says it is ready before it
 * does, so a change made at once is lost.) When the folder `data/` is in is
 * missing too (a FluidCAD folder nothing has written to yet), the scope is
 * not watched until {@link noteWrite} says a write may have made it.
 *
 * Separate from the project watcher (`files/project-watcher.ts`), which
 * still reports the project folder's files to the editor as project files,
 * and which honours `.gitignore`: a project that ignores `data/` still
 * tells its workspaces.
 */
export class PackageDataWatcher {
  static readonly BATCH_MS = 100;

  private watchers: FSWatcher[] = [];
  private packages: readonly string[] = [];
  /** A scope could not be watched: its `data/` folder's parent is missing. */
  private blind = false;
  private closed = false;
  private readonly pending = new Map<string, { package: string; scope: PackageDataScope; paths: Set<string> }>();
  private timer: NodeJS.Timeout | null = null;
  private settled: Promise<void> = Promise.resolve();

  constructor(private readonly options: PackageDataWatcherOptions) {}

  /**
   * Watch the folders of exactly `packages`, and nothing when there is
   * none. The same set again changes nothing, unless a scope could not be
   * watched before. Settles once the watch is set up, so a change made
   * after it is seen.
   */
  watch(packages: readonly string[]): Promise<void> {
    const next = [...new Set(packages)].sort();
    const same = next.length === this.packages.length && next.every((name, index) => name === this.packages[index]);
    if (same && !this.blind) {
      return this.settled;
    }
    this.packages = next;
    return this.restart();
  }

  /** A write went through, and may have made a folder this could not watch: begin again when it could not. */
  noteWrite(): Promise<void> {
    return this.blind ? this.restart() : this.settled;
  }

  /** The packages watched, sorted. */
  watched(): readonly string[] {
    return this.packages;
  }

  /** Stop watching, and tell nothing more; a burst still gathering is dropped. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pending.clear();
    const watchers = this.watchers;
    this.watchers = [];
    await Promise.all(watchers.map((watcher) => watcher.close()));
  }

  private restart(): Promise<void> {
    const closing = this.watchers.map((watcher) => watcher.close());
    this.watchers = [];
    this.blind = false;
    const ready: Promise<void>[] = [];
    if (!this.closed && this.packages.length > 0) {
      for (const scope of PACKAGE_DATA_SCOPES) {
        const dataDir = PackageData.dataDir(scope, this.options.project);
        if (dataDir === null) {
          continue;
        }
        if (!fs.existsSync(path.dirname(dataDir))) {
          this.blind = true;
          continue;
        }
        const { watcher, settled } = this.watchScope(scope, dataDir, new Set(this.packages));
        this.watchers.push(watcher);
        ready.push(settled);
      }
    }
    this.settled = Promise.all([...closing, ...ready]).then((): void => undefined);
    return this.settled;
  }

  /**
   * A watch of one scope's `data/` folder, from the folder it is in: only
   * `data/` is descended into, and in it only the folders of `packages`.
   */
  private watchScope(scope: PackageDataScope, dataDir: string, packages: ReadonlySet<string>): { watcher: FSWatcher; settled: Promise<void> } {
    const parent = path.dirname(dataDir);
    const scopes = new Set([...packages].map((name) => name.slice(0, name.indexOf('/'))));
    const watcher = chokidar.watch(parent, {
      ignoreInitial: true,
      ignored: (target: string) => {
        const rel = PackageDataWatcher.relative(parent, target);
        if (rel === null) {
          return false;
        }
        const [top, ...parts] = rel.split('/');
        if (top !== PackageData.DIR) {
          return true;
        }
        if (parts.length === 0) {
          return false;
        }
        if (parts.some((part) => part.startsWith('.'))) {
          return true;
        }
        return parts.length === 1 ? !scopes.has(parts[0]) : !packages.has(`${parts[0]}/${parts[1]}`);
      },
    });
    const tell = (target: string): void => {
      const rel = PackageDataWatcher.relative(dataDir, target);
      const found = rel === null ? null : PackageData.locate(rel);
      if (found !== null && packages.has(found.package)) {
        this.queue(scope, found.package, found.path);
      }
    };
    watcher.on('add', tell);
    watcher.on('change', tell);
    watcher.on('unlink', tell);
    watcher.on('error', (err) => {
      console.warn(`FluidCAD: the packages' ${scope} data folders could not be watched: ${(err as Error)?.message ?? err}`);
    });
    const settled = new Promise<void>((resolve) => {
      watcher.once('ready', () => resolve());
    });
    return { watcher, settled };
  }

  private queue(scope: PackageDataScope, packageName: string, relPath: string): void {
    if (this.closed) {
      return;
    }
    const key = `${scope}\u0000${packageName}`;
    let entry = this.pending.get(key);
    if (entry === undefined) {
      entry = { package: packageName, scope, paths: new Set() };
      this.pending.set(key, entry);
    }
    entry.paths.add(relPath);
    if (this.timer === null) {
      this.timer = setTimeout(() => this.flush(), this.options.batchMs ?? PackageDataWatcher.BATCH_MS);
    }
  }

  private flush(): void {
    this.timer = null;
    const batches = [...this.pending.values()];
    this.pending.clear();
    for (const batch of batches) {
      try {
        this.options.onChange({ package: batch.package, scope: batch.scope, paths: [...batch.paths].sort() });
      } catch (err) {
        console.warn(`FluidCAD: a change of ${batch.package}'s ${batch.scope} folder could not be told: ${(err as Error)?.message ?? err}`);
      }
    }
  }

  /** `target` from `dataDir`, forward slashes; null for the folder itself or anything outside it. */
  private static relative(dataDir: string, target: string): string | null {
    const rel = path.relative(dataDir, target);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      return null;
    }
    return normalizePath(rel);
  }
}
