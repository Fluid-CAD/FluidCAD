import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { holdsProject } from '../../../launcher/src/projects/folder-kind';
import { isWindowsName } from '../../../launcher/src/projects/scaffold';
import { ProjectNames } from '../../../server/src/project-names';
import { ProjectArchive, ProjectArchiveError, type OpenedArchive } from '../../../server/src/project-store/project-archive';
import { StorePath } from '../../../server/src/project-store/store-path';
import { Disk, ProjectFileError } from './disk';

export type UnpackOptions = {
  /** Aborting it leaves nothing behind. */
  signal?: AbortSignal;
  onWritten?: (written: number, total: number) => void;
};

/**
 * A project file on its way to a folder. The format, and what of a file from
 * anywhere is not to be trusted, are `ProjectArchive`'s, which the browser
 * version uses too; what only a real disk has is dealt with here.
 */
export class ProjectImport {
  /** `ProjectArchive.FORMAT_LIMITS`, for the user. */
  static readonly LIMITS = '2 GB in 65,534 files';

  private constructor(
    private readonly fileName: string,
    private readonly archive: OpenedArchive,
  ) {}

  /** What the project of `file` is called. */
  static nameOf(file: string): string {
    return ProjectArchive.projectNameOf(path.basename(file));
  }

  /** Reads `file`, and refuses it with a {@link ProjectFileError} when it can be told already that it makes no project here. */
  static async open(file: string, platform: NodeJS.Platform = process.platform): Promise<ProjectImport> {
    const fileName = path.basename(file);
    const archive = await ProjectImport.read(file).catch((error) => {
      throw Disk.worded(ProjectImport.refusalOf(error, fileName) ?? error, `“${fileName}” could not be read.`);
    });
    const paths = [...archive.sizes.keys()];
    if (!archive.sizes.has(ProjectNames.CONFIG) && !holdsProject(paths.filter((name) => !name.includes('/')))) {
      throw new ProjectFileError(`There is no FluidCAD project in “${fileName}”: it has no model file at its top.`);
    }
    if (platform === 'win32') {
      const impossible = [...paths, ...archive.directories].filter((name) => !name.split('/').every(isWindowsName));
      if (impossible.length > 0) {
        throw new ProjectFileError(`“${fileName}” has names Windows does not allow: ${ProjectImport.some(impossible)}. Rename them where the project comes from, and export it again.`);
      }
    }
    return new ProjectImport(fileName, archive);
  }

  /**
   * Makes the folder `target` of it, which must not exist. It is there with
   * everything in it or not at all: the files are written to a hidden folder
   * beside it, which gets the name at the end. Before the first is, all of
   * them were found intact.
   */
  async unpackTo(target: string, { signal, onWritten }: UnpackOptions = {}): Promise<void> {
    const parent = path.dirname(target);
    const unfinished = path.join(parent, `.fluidcad-unpacking-${randomUUID()}`);
    const discard = () => Disk.discard(unfinished);
    signal?.addEventListener('abort', discard);
    try {
      for (const file of this.archive.sizes.keys()) {
        signal?.throwIfAborted();
        await this.contentOf(file);
      }
      signal?.throwIfAborted();
      await fs.promises.mkdir(unfinished);
      this.refuseClashes(unfinished);
      await this.write(unfinished, { signal, onWritten });
      signal?.throwIfAborted();
      if (Disk.isTaken(target)) {
        throw new ProjectFileError(`${target} was made by another program in the meantime. Open “${this.fileName}” again.`);
      }
      await Disk.move(unfinished, target);
    } catch (error) {
      discard();
      signal?.throwIfAborted();
      throw Disk.worded(error, `“${this.fileName}” could not be unpacked in ${parent}.`);
    } finally {
      signal?.removeEventListener('abort', discard);
    }
  }

  private async write(folder: string, { signal, onWritten }: UnpackOptions): Promise<void> {
    for (const directory of StorePath.outermostFirst(this.archive.directories)) {
      await fs.promises.mkdir(path.join(folder, directory));
    }
    let written = 0;
    for (const file of StorePath.inWriteOrder(this.archive.sizes.keys())) {
      signal?.throwIfAborted();
      await fs.promises.writeFile(path.join(folder, file), await this.contentOf(file), { flag: 'wx' });
      onWritten?.(++written, this.archive.sizes.size);
    }
  }

  private async contentOf(file: string): Promise<Uint8Array> {
    try {
      return await this.archive.unpack(file);
    } catch (error) {
      throw ProjectImport.refusalOf(error, this.fileName) ?? error;
    }
  }

  /** Two names that differ in capital letters only are one file on most disks of Windows and macOS. */
  private refuseClashes(unfinished: string): void {
    const seen = new Map<string, string>();
    const clashes: string[] = [];
    for (const name of [...this.archive.directories, ...this.archive.sizes.keys()]) {
      const folded = StorePath.folded(name);
      const other = seen.get(folded);
      if (other !== undefined) {
        clashes.push(`${other} and ${name}`);
      }
      seen.set(folded, name);
    }
    const isOneToTheDisk = clashes.length > 0 && fs.existsSync(path.join(path.dirname(unfinished), path.basename(unfinished).toUpperCase()));
    if (isOneToTheDisk) {
      throw new ProjectFileError(`“${this.fileName}” has names this disk takes for one: ${ProjectImport.some(clashes)}. Rename one of them where the project comes from, and export it again.`);
    }
  }

  private static async read(file: string): Promise<OpenedArchive> {
    const { maxBytes } = ProjectArchive.FORMAT_LIMITS;
    if ((await fs.promises.stat(file)).size > maxBytes) {
      throw new ProjectArchiveError('too-large', 'The project file is too large.');
    }
    return ProjectArchive.open(await fs.promises.readFile(file), ProjectArchive.FORMAT_LIMITS);
  }

  private static refusalOf(error: unknown, fileName: string): ProjectFileError | null {
    if (!(error instanceof ProjectArchiveError)) {
      return null;
    }
    return new ProjectFileError(ProjectImport.wordsOf(error, fileName), { cause: error });
  }

  private static wordsOf({ code, message }: ProjectArchiveError, fileName: string): string {
    switch (code) {
      case 'not-a-zip':
        return `“${fileName}” is not a project file. A project file ends in .fluidproj, or is a project's folder as a ZIP file.`;
      case 'unsafe-path':
        return `“${fileName}” was not opened: it has files that do not belong inside a project.`;
      case 'too-large':
        return `“${fileName}” is too large: a project file holds up to ${ProjectImport.LIMITS}.`;
      case 'damaged':
        return `“${fileName}” is damaged. Download or copy it again.`;
      case 'empty':
        return `“${fileName}” has no files in it.`;
      default:
        return message;
    }
  }

  private static some(names: string[]): string {
    return `${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}`;
  }
}
