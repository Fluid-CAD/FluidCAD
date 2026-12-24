import type { FileChange, MemoryFiles } from '../../lib/dist/platform/memory-files.js';
import { toProjectRelative } from '../../server/src/files/project-paths.ts';
import type { ProjectFileEvent } from '../../server/src/files/project-watcher.ts';
import { StorePath } from '../../server/src/project-store/store-path.ts';
import { Crossings } from '../worker/crossings.ts';
import type { PageToWorker, ProjectCopy, WorkerToPage } from '../worker/messages.ts';

export type ToEngine = (message: Extract<PageToWorker, { type: 'adopted' | 'file-event' | 'tell' }>) => void;

/**
 * The project as the page has it, which is the one that is stored: the
 * engine's copy is made of it, and followed change by change. So an engine
 * that hangs, crashes or is started again takes nothing with it.
 */
export class ProjectMirror {
  private crossings = new Crossings();
  private toEngine: ToEngine = () => {};

  constructor(
    /** What the store behind the project works on. */
    private readonly files: MemoryFiles,
    readonly root: string,
    /** A change of the engine's to `path` crossed one another program made. */
    private readonly onCrossed: (path: string) => void = () => {},
    /** Resolves once the file at `path` is stored as it is now, or with why it could not be, for the user. */
    readonly whyNotStored: (path: string) => Promise<string | null> = async () => null,
  ) {}

  /** The project as it is now, for an engine that is reached by `toEngine` from here on. */
  copyFor(toEngine: ToEngine): ProjectCopy {
    this.crossings = new Crossings();
    this.toEngine = toEngine;
    const copy: ProjectCopy = { root: this.root, files: {}, directories: [] };
    this.collect(copy, '');
    return copy;
  }

  /** Does what the engine did. */
  follow({ changes, heard }: Extract<WorkerToPage, { type: 'changes' }>): void {
    this.crossings.receive(heard);
    for (const change of changes) {
      for (const path of ProjectMirror.pathsOf(change)) {
        const relative = toProjectRelative(this.root, path);
        if (relative !== null) {
          this.crossings.unheard(relative).forEach(this.onCrossed);
        }
      }
      try {
        this.files.replay(change);
      } catch (error) {
        this.askAgain(change, error);
      }
    }
  }

  /** Passes on that another program changed `path`. */
  adopted(path: string): void {
    const absPath = `${this.root}/${path}`;
    const stat = this.files.stat(absPath);
    const now = stat === null ? null : stat.kind === 'directory' ? 'directory' : { content: this.files.readBytes(absPath), mtimeMs: stat.mtimeMs };
    this.toEngine({ type: 'adopted', adopted: { path, now }, heard: this.crossings.heard });
    this.crossings.send([path]);
  }

  event(event: ProjectFileEvent): void {
    this.toEngine({ type: 'file-event', event });
  }

  /** The engine moved something another program had removed here: only the engine has it now. */
  private askAgain(change: FileChange, error: unknown): void {
    const path = change.kind === 'move' ? toProjectRelative(this.root, change.to) : null;
    if (path === null) {
      throw error;
    }
    this.toEngine({ type: 'tell', path });
  }

  /** All but what an unfinished installation left, of no use to a later engine. */
  private collect(copy: ProjectCopy, directory: string): void {
    for (const { name, kind } of this.files.list(`${this.root}/${directory}`)) {
      const path = `${directory}${name}`;
      if (kind === 'file') {
        copy.files[path] = { content: this.files.readBytes(`${this.root}/${path}`), mtimeMs: this.files.stat(`${this.root}/${path}`).mtimeMs };
      } else if (!StorePath.isScratch(path)) {
        copy.directories.push(path);
        this.collect(copy, `${path}/`);
      }
    }
  }

  private static pathsOf(change: FileChange): string[] {
    return change.kind === 'move' ? [change.from, change.to] : [change.path];
  }
}
