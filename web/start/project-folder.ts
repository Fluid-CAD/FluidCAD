import { folderKind, type FolderKind } from '../../launcher/src/projects/folder-kind.ts';
import { DirectoryFiles, type FileStamp } from '../../server/src/project-store/directory-files.ts';
import type { ProjectContents } from '../../server/src/project-store/project-archive.ts';
import { StorePath } from '../../server/src/project-store/store-path.ts';

/** The folder has files that are not the project's; `paths` names them. */
export class FolderNotEmptyError extends Error {
  constructor(readonly paths: string[]) {
    super('The folder is not empty.');
    this.name = 'FolderNotEmptyError';
  }
}

export interface FillOptions {
  onWritten?: (written: number, total: number) => void;
  /** Aborting it leaves the folder as it was. */
  signal?: AbortSignal;
}

/** A folder the user picked, as a place for a project. */
export class ProjectFolder {
  private readonly disk: DirectoryFiles;

  constructor(private readonly handle: FileSystemDirectoryHandle) {
    this.disk = new DirectoryFiles(handle);
  }

  async kind(): Promise<FolderKind> {
    return folderKind(await this.names());
  }

  isThere(): Promise<boolean> {
    return this.disk.isThere();
  }

  /** The names of the files at its top. */
  async files(): Promise<string[]> {
    const names: string[] = [];
    for await (const [name, { kind }] of this.handle.entries()) {
      if (kind === 'file') {
        names.push(name);
      }
    }
    return names;
  }

  async read(path: string): Promise<Uint8Array | null> {
    return (await this.disk.read(path))?.bytes ?? null;
  }

  /** Replaces one file, or makes it. Throws when another program changes it at the same time. */
  async write(path: string, bytes: Uint8Array): Promise<void> {
    await this.disk.write(path, bytes, await this.disk.stat(path));
  }

  /**
   * Puts a project in the folder, which has to be empty, or hold some of
   * these very files: what a tab that ended half way leaves. When it fails or
   * is cancelled, what it wrote is removed again.
   */
  async fill(contents: ProjectContents, { onWritten, signal }: FillOptions = {}): Promise<void> {
    const present = await this.presentOf(contents);
    const madeDirectories: string[] = [];
    const written: [string, FileStamp][] = [];
    try {
      const { directories } = await this.disk.list();
      const wanted = new Set([...contents.directories, ...[...contents.files.keys()].flatMap((path) => StorePath.parentsOf(path))]);
      for (const path of StorePath.outermostFirst(wanted)) {
        if (!directories.has(path)) {
          madeDirectories.push(path);
          await this.disk.makeDirectory(path);
        }
      }
      let done = 0;
      for (const path of StorePath.inWriteOrder(contents.files.keys())) {
        signal?.throwIfAborted();
        const bytes = contents.files.get(path);
        const there = present.get(path);
        if (there === undefined || there.size !== bytes.length) {
          written.push([path, await this.disk.write(path, bytes, there ?? null)]);
        }
        onWritten?.(++done, contents.files.size);
      }
      signal?.throwIfAborted();
    } catch (error) {
      await this.removeAgain(written, madeDirectories);
      throw error;
    }
  }

  /** Which of the files are there: whole, or empty as one that was begun is. */
  private async presentOf(contents: ProjectContents): Promise<Map<string, FileStamp>> {
    const isWanted = (name: string) => [...contents.files.keys(), ...contents.directories].some((path) => path === name || path.startsWith(`${name}/`));
    const isNothing = (name: string) => folderKind([name]) === 'empty';
    const inTheWay = (await this.names()).filter((name) => !isNothing(name) && !isWanted(name) && !StorePath.isLeftover(name));
    const { files, unreadable } = await this.disk.list();
    const present = new Map<string, FileStamp>();
    for (const [path, stamp] of files) {
      const bytes = contents.files.get(path);
      if (bytes !== undefined && (stamp.size === 0 || DirectoryFiles.sameBytes((await this.disk.read(path))?.bytes ?? bytes, bytes))) {
        present.set(path, stamp);
      } else if (!isNothing(path.split('/').at(-1)) && !inTheWay.includes(path)) {
        inTheWay.push(path);
      }
    }
    inTheWay.push(...unreadable.keys());
    if (inTheWay.length > 0) {
      throw new FolderNotEmptyError(inTheWay);
    }
    return present;
  }

  private async removeAgain(written: [string, FileStamp][], madeDirectories: string[]): Promise<void> {
    // One that another program changed since stays, and so does a folder with something in it.
    for (const [path, stamp] of written) {
      await this.disk.remove(path, stamp).catch(() => {});
    }
    for (const path of madeDirectories.reverse()) {
      await this.disk.removeDirectory(path).catch(() => {});
    }
  }

  private async names(): Promise<string[]> {
    const names: string[] = [];
    for await (const name of this.handle.keys()) {
      names.push(name);
    }
    return names;
  }
}
