import type { FileChange, MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import { classifyFile } from '../../server/src/files/file-tree.ts';
import { createProjectIgnore } from '../../server/src/files/project-ignore.ts';
import { toProjectRelative } from '../../server/src/files/project-paths.ts';
import { Crossings } from './crossings.ts';
import type { Adopted, PageToWorker, ProjectCopy, WorkerToPage } from './messages.ts';

type Tell = (message: Extract<WorkerToPage, { type: 'changes' | 'is-stored' }>) => void;

/**
 * The engine's copy of the project. The page has the one that is stored, so
 * nothing is lost with the worker: each change goes to the page as it is
 * made, in the middle of a render too, and what another program changed comes
 * from there.
 */
export class EngineProject {
  /** The project's path in the engine's files. */
  readonly root: string;
  private readonly crossings = new Crossings();
  private readonly detach: () => void;
  private listener: (event: ProjectFileEvent) => void = () => {};
  private hasChanged = false;
  /** Who waits for the page to say that something is stored. */
  private readonly asked = new Map<number, (why: string | null) => void>();
  private lastAsked = 0;
  /** The time of each file as last told to {@link listener}: `MemoryFiles` never gives two changes the same. */
  private times: Map<string, number>;

  constructor({ root, files: contents, directories }: ProjectCopy, private readonly files: MemoryFiles, private readonly tell: Tell) {
    this.root = root;
    files.loadDirectory(root);
    directories.forEach((path) => files.loadDirectory(`${root}/${path}`));
    for (const [path, { content, mtimeMs }] of Object.entries(contents)) {
      files.load(`${root}/${path}`, content, mtimeMs);
    }
    this.times = this.listing();
    files.takeChanges();
    this.detach = files.onChange(() => this.pass(files.takeChanges()));
  }

  /** Tells `listener` of each file the engine changed, as the desktop's watcher does. */
  onFileEvent(listener: (event: ProjectFileEvent) => void): void {
    this.listener = listener;
  }

  /** A call the engine answered is over: what it changed is as it stays. */
  settle(): void {
    if (!this.hasChanged) {
      return;
    }
    this.hasChanged = false;
    const before = this.times;
    this.times = this.listing();
    const gone = [...before.keys()].filter((path) => !this.times.has(path));
    const written = [...this.times].filter(([path, time]) => before.get(path) !== time).map(([path]) => path);
    const ignore = createProjectIgnore(this.root);
    for (const path of [...gone, ...written].filter((file) => !ignore.isIgnored(file, false))) {
      const type = !this.times.has(path) ? 'file-removed' : before.has(path) ? 'file-changed' : 'file-added';
      this.listener({
        type, path, absPath: `${this.root}/${path}`, kind: classifyFile(path),
        ...(type === 'file-removed' ? {} : { mtimeMs: this.times.get(path) }),
      });
    }
  }

  /** Takes over what another program made of a path, unless the engine changed it too: the page then has a conflict, for the user to settle. */
  adopt({ adopted: { path, now }, heard }: Extract<PageToWorker, { type: 'adopted' }>): void {
    this.crossings.receive(heard);
    if (this.crossings.unheard(path).length > 0) {
      return;
    }
    this.load(path, now);
    // The page tells the event of it itself.
    this.forgetTimes(path);
  }

  /** Tells all there is at `path`, as if it had just been made. */
  tellAll(path: string): void {
    const absPath = `${this.root}/${path}`;
    const stat = this.files.stat(absPath);
    if (stat?.kind === 'file') {
      this.send([{ kind: 'write', path: absPath, bytes: this.files.readBytes(absPath), mtimeMs: stat.mtimeMs }]);
    } else if (stat !== null) {
      this.send([{ kind: 'make-directory', path: absPath }]);
      this.files.list(absPath).forEach(({ name }) => this.tellAll(`${path}/${name}`));
    }
  }

  /** Resolves once the page has stored what the engine last did at `path`, a file, or with why it could not, for the user. */
  whyNotStored(path: string): Promise<string | null> {
    return new Promise((resolve) => {
      const id = ++this.lastAsked;
      this.asked.set(id, resolve);
      this.tell({ type: 'is-stored', id, path });
    });
  }

  noteStored({ id, why }: Extract<PageToWorker, { type: 'stored' }>): void {
    this.asked.get(id)?.(why);
    this.asked.delete(id);
  }

  close(): void {
    this.settle();
    this.detach();
  }

  private pass(changes: FileChange[]): void {
    this.hasChanged = true;
    const ours = changes.filter((change) => (change.kind === 'move' ? [change.from, change.to] : [change.path]).some((path) => toProjectRelative(this.root, path) !== null));
    if (ours.length > 0) {
      this.send(ours);
    }
  }

  private send(changes: FileChange[]): void {
    const paths = changes.flatMap((change) => (change.kind === 'move' ? [change.from, change.to] : [change.path]));
    this.tell({ type: 'changes', changes, heard: this.crossings.heard });
    this.crossings.send(paths.map((path) => toProjectRelative(this.root, path)).filter((path) => path !== null));
  }

  private load(path: string, now: Adopted['now']): void {
    const absPath = `${this.root}/${path}`;
    if (now === null) {
      this.files.unload(absPath);
    } else if (now === 'directory') {
      this.files.loadDirectory(absPath);
    } else {
      this.files.load(absPath, now.content, now.mtimeMs);
    }
  }

  private forgetTimes(path: string): void {
    const stat = this.files.stat(`${this.root}/${path}`);
    if (stat?.kind === 'file') {
      this.times.set(path, stat.mtimeMs);
    } else {
      this.times.delete(path);
    }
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
