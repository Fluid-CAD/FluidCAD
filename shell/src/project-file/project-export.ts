import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { ArchiveEntry } from '../../../server/src/files/archive-entry';
import { ProjectArchive, type PackedEntry } from '../../../server/src/project-store/project-archive';
import { Disk, ProjectFileError } from './disk';
import { ProjectImport } from './project-import';

export type ExportOptions = {
  /** Aborting it leaves things as they were. */
  signal?: AbortSignal;
  onPacked?: (packed: number, total: number) => void;
};

/** What is on the disk at one path of the project. */
type Found = { path: string; place: string; stat: fs.Stats };

/**
 * Packs a project's folder, as it is on the disk, into a project file, which
 * the browser version opens too (`ProjectArchive`). Files are read one after
 * the other as they are packed, so that a large project needs no more memory
 * than its largest file.
 */
export class ProjectExport {
  /**
   * What is true on this computer alone: which engine has the project open
   * now, and what was said to the agent, which nobody expects in a file they
   * pass on. And what is left of a project file when the app was killed.
   */
  private static readonly OF_THIS_COMPUTER = /^\.fluidcad\/(instance\.json(\..*)?|agent(\/.*)?)$|(^|\/)\.fluidcad-(exporting|unpacking)-[0-9a-f-]{36}$/;

  private constructor(
    /** With no link in it, as `file`. */
    private readonly root: string,
    /** Where the project file goes, which may be in the project itself. */
    private readonly file: string,
  ) {}

  /** What the project file of the project at `root` is called. */
  static fileNameOf(root: string): string {
    return ProjectArchive.fileNameOf(path.basename(root));
  }

  /**
   * Makes `file` the project file of the project at `root`. One that is there
   * stays as it is until the new one is complete.
   */
  static async write(root: string, file: string, options: ExportOptions = {}): Promise<void> {
    // Through a link, it is the file it leads to that is replaced.
    const place = await fs.promises.realpath(file).catch(() => path.resolve(file));
    try {
      await new ProjectExport(await fs.promises.realpath(root), place).write(options);
    } catch (error) {
      options.signal?.throwIfAborted();
      throw Disk.worded(error, `“${path.basename(file)}” could not be written.`);
    }
  }

  private async write({ signal, onPacked }: ExportOptions): Promise<void> {
    const unfinished = path.join(path.dirname(this.file), `.fluidcad-exporting-${randomUUID()}`);
    const discard = () => Disk.discard(unfinished);
    const found = await this.filesIn('', [this.root]);
    this.refuseTooLarge(found.length, found.reduce((sum, { stat }) => sum + (stat.isFile() ? stat.size : 0), 0));
    const files = found.filter(({ stat }) => stat.isFile()).length;
    let packed = 0;
    const entries = found.map((one) => this.entryOf(one, () => onPacked?.(++packed, files)));
    signal?.addEventListener('abort', discard);
    try {
      // On the disk before it takes the place of another, also should the power fail.
      await pipeline(await ProjectArchive.packStream(entries), fs.createWriteStream(unfinished, { flags: 'wx', flush: true }), { signal });
      this.refuseTooLarge(0, (await fs.promises.stat(unfinished)).size);
      signal?.throwIfAborted();
      await Disk.move(unfinished, this.file);
    } catch (error) {
      entries.forEach(({ content }) => content instanceof Readable && content.destroy());
      discard();
      throw error;
    } finally {
      signal?.removeEventListener('abort', discard);
    }
  }

  /** Everything to pack in `directory`; a link is what it leads to, since a project file has files and folders only. */
  private async filesIn(directory: string, above: string[]): Promise<Found[]> {
    const found: Found[] = [];
    for (const name of (await this.namesIn(directory)).sort()) {
      const one = await this.find(directory === '' ? name : `${directory}/${name}`);
      if (one === null) {
        continue;
      }
      if (one.stat.isFile()) {
        found.push(one);
      } else if (one.stat.isDirectory()) {
        const real = await fs.promises.realpath(one.place);
        // A link to a folder it is in itself would never end.
        if (!above.includes(real)) {
          found.push(one, ...await this.filesIn(one.path, [...above, real]));
        }
      }
    }
    return found;
  }

  private async namesIn(directory: string): Promise<string[]> {
    const place = path.join(this.root, directory);
    try {
      return await fs.promises.readdir(place);
    } catch (error) {
      throw Disk.worded(error, `The folder ${place} could not be read.`);
    }
  }

  /** Null for what a project file goes without, and for a link that leads nowhere. */
  private async find(name: string): Promise<Found | null> {
    const place = path.join(this.root, name);
    if (!ProjectArchive.isPacked(name) || ProjectExport.OF_THIS_COMPUTER.test(name) || place === this.file) {
      return null;
    }
    // Neither could be opened again: a name with a backslash, and one that is no text.
    if (!ArchiveEntry.isInside(name) || name.includes('\uFFFD')) {
      throw new ProjectFileError(`${place} has a name that cannot be in the ZIP file of a project. Rename it, and export the project again.`);
    }
    try {
      return { path: name, place, stat: await fs.promises.stat(place) };
    } catch (error) {
      if (['ENOENT', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        return null;
      }
      throw Disk.worded(error, `${place} could not be read.`);
    }
  }

  private entryOf({ path: name, place, stat }: Found, onRead: () => void): PackedEntry {
    return {
      path: name,
      mtimeMs: stat.mtimeMs,
      content: stat.isDirectory() ? null : Readable.from(ProjectExport.contentOf(place, onRead), { objectMode: false }),
    };
  }

  /** Opens the file when the first of it is wanted, and not with all the others. */
  private static async *contentOf(place: string, onRead: () => void): AsyncGenerator<Buffer> {
    try {
      yield* fs.createReadStream(place);
    } catch (error) {
      throw Disk.worded(error, `${place} could not be read.`);
    }
    onRead();
  }

  private refuseTooLarge(files: number, bytes: number): void {
    const { maxFiles, maxBytes } = ProjectArchive.FORMAT_LIMITS;
    if (files > maxFiles || bytes > maxBytes) {
      throw new ProjectFileError(`“${path.basename(this.root)}” is too large for a ZIP file, which holds up to ${ProjectImport.LIMITS}.`);
    }
  }
}
