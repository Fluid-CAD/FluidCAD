import type { MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import { classifyFile } from '../../server/src/files/file-tree.ts';
import { createProjectIgnore } from '../../server/src/files/project-ignore.ts';
import type { ProjectContents, ProjectFile } from './messages.ts';

/**
 * A project in the engine's files, and what is behind them. This is the one
 * place that knows where a project comes from and goes to: another store
 * takes `MemoryProject`'s place in `main.ts` and nowhere else.
 */
export interface EngineProject {
  /** The project's path in the engine's files. */
  readonly root: string;
  /** Tells `listener` of each file changed, as the desktop's watcher does: the engine's own changes too. */
  onFileEvent(listener: (event: ProjectFileEvent) => void): void;
  /** A call the engine answered is over: what it changed is as it stays. */
  settle(): void;
  /** Resolves once every change is where it is kept. */
  close(): Promise<void>;
}

/** A project no store is behind: the page is told each change, and keeps the files for the engine that comes after this one. */
export class MemoryProject implements EngineProject {
  readonly root: string;
  private readonly files: MemoryFiles;
  private readonly tell: (changed: Record<string, ProjectFile | null>) => void;
  private listener: (event: ProjectFileEvent) => void = () => {};
  /** The time of each file as last told: `MemoryFiles` never gives two changes the same. */
  private times: Map<string, number>;

  constructor(name: string, contents: ProjectContents, files: MemoryFiles, tell: (changed: Record<string, ProjectFile | null>) => void) {
    this.root = `/projects/${name}`;
    this.files = files;
    this.tell = tell;
    files.loadDirectory(this.root);
    for (const [path, { content, mtimeMs }] of Object.entries(contents)) {
      files.load(`${this.root}/${path}`, content, mtimeMs);
    }
    this.times = this.listing();
  }

  onFileEvent(listener: (event: ProjectFileEvent) => void): void {
    this.listener = listener;
  }

  settle(): void {
    if (this.files.takeChanges().length === 0) {
      return;
    }
    const before = this.times;
    this.times = this.listing();
    const gone = [...before.keys()].filter((path) => !this.times.has(path));
    const written = [...this.times].filter(([path, time]) => before.get(path) !== time).map(([path]) => path);
    if (gone.length + written.length === 0) {
      return;
    }
    const changed: Record<string, ProjectFile | null> = {};
    gone.forEach((path) => { changed[path] = null; });
    written.forEach((path) => { changed[path] = { content: this.files.readBytes(`${this.root}/${path}`), mtimeMs: this.times.get(path) }; });
    this.tell(changed);
    const ignore = createProjectIgnore(this.root);
    for (const path of [...gone, ...written].filter((file) => !ignore.isIgnored(file, false))) {
      const type = !this.times.has(path) ? 'file-removed' : before.has(path) ? 'file-changed' : 'file-added';
      this.listener({
        type, path, absPath: `${this.root}/${path}`, kind: classifyFile(path),
        ...(type === 'file-removed' ? {} : { mtimeMs: this.times.get(path) }),
      });
    }
  }

  async close(): Promise<void> {
    this.settle();
  }

  /** The time of every file, by its path from the root. */
  private listing(directory = ''): Map<string, number> {
    const times = new Map<string, number>();
    for (const { name, kind } of this.files.list(`${this.root}/${directory}`)) {
      const path = `${directory}${name}`;
      if (kind === 'directory') {
        this.listing(`${path}/`).forEach((time, inside) => times.set(inside, time));
      } else {
        times.set(path, this.files.stat(`${this.root}/${path}`)!.mtimeMs);
      }
    }
    return times;
  }
}
