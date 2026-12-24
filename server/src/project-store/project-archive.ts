import type JSZip from 'jszip';
import type { JSZipObject } from 'jszip';
import type { MemoryFiles } from '../../../lib/dist/platform/memory-files.js';
import { ArchiveEntry } from '../files/archive-entry.ts';
import { PROJECT_CONFIG_FILENAME } from '../project-config.ts';
import { DirectoryFiles, type TreeLimits } from './directory-files.ts';
import { ProjectStore } from './project-store.ts';
import { StorePath } from './store-path.ts';

export type ProjectArchiveErrorCode = 'not-a-zip' | 'unsafe-path' | 'too-large' | 'damaged' | 'empty' | 'in-the-way';

/** A refusal of a project file, or of unpacking one. Nothing was written. */
export class ProjectArchiveError extends Error {
  /** @param paths For `in-the-way`, the files that are. */
  constructor(readonly code: ProjectArchiveErrorCode, message: string, readonly paths: string[] = []) {
    super(message);
    this.name = 'ProjectArchiveError';
  }
}

/** A project out of its folder, by paths relative to it. */
export interface ProjectContents {
  files: Map<string, Uint8Array>;
  /** Every one, those that hold files included. */
  directories: Set<string>;
}

/** An entry of an archive to be made; no `bytes` for a folder. */
interface ArchivedEntry {
  name: string;
  bytes: Uint8Array | null;
  options: JSZip.JSZipFileOptions;
}

/** What JSZip knows of an entry it has not unpacked, which it declares nowhere: the sizes and the checksum the archive claims. */
interface PackedData {
  uncompressedSize: number;
  crc32: number;
  compression: { magic: string };
  compressedContent: Uint8Array<ArrayBuffer>;
}

/**
 * The project file (`.fluidproj`): a plain ZIP of the project's folder, that
 * any tool opens. Reading one takes a folder zipped by any tool, too.
 */
export class ProjectArchive {
  static readonly EXTENSION = '.fluidproj';

  /** Higher ones take much longer and save next to nothing on source files and small meshes. */
  private static readonly LEVEL = 1;
  /** Compressed already. */
  private static readonly COMPRESSED = /\.(png|jpe?g|gif|webp|avif|woff2?|zip|gz|3mf|fluidpkg|fluidproj|mp4|webm)$/i;
  /** What an operating system adds to an archive, or keeps in a folder, for itself. */
  private static readonly NOISE = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i;
  /** What tells a project's folder from one that holds it. */
  private static readonly MARKS = [PROJECT_CONFIG_FILENAME, 'init.js'];
  private static readonly STORED = '\x00\x00';
  /** The years a ZIP has room for. */
  private static readonly YEARS = { first: 1980, last: 2107 };

  /** What the project file of the project called `name` is called. */
  static fileNameOf(name: string): string {
    return `${name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')}${ProjectArchive.EXTENSION}`;
  }

  /**
   * Packs the project at `root` as the engine has it now. What a store leaves
   * out, `node_modules` and `.git`, is not in it.
   */
  static async pack(files: MemoryFiles, root: string): Promise<Blob> {
    // All taken before the first wait, so it is the project of one moment.
    const entries: ArchivedEntry[] = [];
    ProjectArchive.collect(entries, files, root, '');
    const zip = new (await ProjectArchive.zipLibrary())();
    entries.forEach(({ name, bytes, options }) => zip.file(name, bytes, options));
    return zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: ProjectArchive.LEVEL } });
  }

  /**
   * Unpacks a project file in memory. It may come from anywhere, so all of it
   * is checked before the caller gets any: that every entry is a file or a
   * folder inside the project, what it unpacks to, and that it is intact.
   */
  static async read(archive: Blob | Uint8Array, limits: TreeLimits = ProjectStore.LIMITS): Promise<ProjectContents> {
    const packedBytes = archive instanceof Uint8Array ? archive.length : archive.size;
    if (packedBytes > limits.maxBytes) {
      throw ProjectArchive.tooLarge();
    }
    const zip = await ProjectArchive.open(archive instanceof Uint8Array ? archive : new Uint8Array(await archive.arrayBuffer()));
    const { entries, directories } = ProjectArchive.withoutWrapper(ProjectArchive.entriesOf(zip));
    ProjectArchive.addParents(entries, directories);
    const claimed = [...entries.values()].reduce((sum, entry) => sum + ProjectArchive.claimOf(entry), 0);
    if (entries.size > limits.maxFiles || claimed > limits.maxBytes) {
      throw ProjectArchive.tooLarge();
    }
    if (entries.size === 0) {
      throw new ProjectArchiveError('empty', 'There are no files in this project file.');
    }
    const files = new Map<string, Uint8Array>();
    for (const [path, entry] of entries) {
      files.set(path, await ProjectArchive.unpacked(path, ProjectArchive.dataOf(entry)));
    }
    return { files, directories };
  }

  /**
   * Puts the contents in the project of an open store, which stores them in
   * its own time. Refused as `in-the-way` when the project has other files
   * under these names. A tab that ends before all is stored leaves some of
   * the files, and unpacking once more adds the rest.
   */
  static unpackInto(store: ProjectStore, contents: ProjectContents): void {
    const inTheWay = ProjectArchive.inTheWay(store, contents);
    if (inTheWay.length > 0) {
      throw new ProjectArchiveError('in-the-way', `This folder has other files of these names: ${inTheWay.slice(0, 3).join(', ')}${inTheWay.length > 3 ? ', …' : ''}.`, inTheWay);
    }
    ProjectArchive.addMissing(store, contents);
  }

  /** Puts in the project what it lacks of the contents, or has as an empty file: what a tab that ended while it stored them leaves. */
  static addMissing({ files, root }: ProjectStore, contents: ProjectContents): void {
    const kindAt = (path: string) => files.stat(`${root}/${path}`)?.kind;
    const isBelowFile = (path: string) => StorePath.parentsOf(path).some((parent) => kindAt(parent) === 'file');
    for (const path of StorePath.outermostFirst(contents.directories)) {
      if (kindAt(path) === undefined && !isBelowFile(path)) {
        files.makeDirectory(`${root}/${path}`);
      }
    }
    for (const path of StorePath.inWriteOrder(contents.files.keys())) {
      const bytes = contents.files.get(path);
      const existing = files.stat(`${root}/${path}`);
      const isMissing = existing === null ? !isBelowFile(path) : existing.kind === 'file' && existing.size === 0 && bytes.length > 0;
      if (isMissing) {
        files.write(`${root}/${path}`, bytes);
      }
    }
  }

  /** Loaded when the first project file is made or opened: half of what the start page would weigh, and most visits need none of it. */
  private static async zipLibrary(): Promise<typeof JSZip> {
    return (await import('jszip')).default;
  }

  private static collect(entries: ArchivedEntry[], files: MemoryFiles, root: string, directory: string): void {
    for (const { name, kind } of files.list(directory === '' ? root : `${root}/${directory}`).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = directory === '' ? name : `${directory}/${name}`;
      if (StorePath.isSkipped(path) || StorePath.isLeftover(path) || ProjectArchive.NOISE.test(path)) {
        continue;
      }
      const date = ProjectArchive.dateOf(files.stat(`${root}/${path}`).mtimeMs);
      if (kind === 'directory') {
        entries.push({ name: `${path}/`, bytes: null, options: { dir: true, date } });
        ProjectArchive.collect(entries, files, root, path);
      } else {
        const compression = ProjectArchive.COMPRESSED.test(path) ? 'STORE' : 'DEFLATE';
        entries.push({ name: path, bytes: files.readBytes(`${root}/${path}`), options: { createFolders: false, date, compression } });
      }
    }
  }

  /** A time in a ZIP has no zone and is read as local, and JSZip writes the UTC one: this one's UTC is the local time of `mtimeMs`. */
  private static dateOf(mtimeMs: number): Date {
    const local = new Date(mtimeMs - new Date(mtimeMs).getTimezoneOffset() * 60_000);
    const { first, last } = ProjectArchive.YEARS;
    return new Date(Math.min(Math.max(local.getTime(), Date.UTC(first, 0, 1)), Date.UTC(last, 11, 31)));
  }

  private static async open(bytes: Uint8Array): Promise<JSZip> {
    const library = await ProjectArchive.zipLibrary();
    try {
      return await library.loadAsync(bytes);
    } catch (error) {
      throw new ProjectArchiveError('not-a-zip', `This is not a project file, or it is damaged: ${(error as Error).message.split(' : ')[0]}`);
    }
  }

  private static entriesOf(zip: JSZip): { entries: Map<string, JSZipObject>; directories: Set<string> } {
    const entries = new Map<string, JSZipObject>();
    const directories = new Set<string>();
    for (const entry of Object.values(zip.files)) {
      const name = ArchiveEntry.nameOf(entry);
      if (!ArchiveEntry.isInside(name)) {
        throw new ProjectArchiveError('unsafe-path', `This project file holds ${JSON.stringify(name)}, which is outside the project.`);
      }
      if (ArchiveEntry.isLink(entry)) {
        throw new ProjectArchiveError('unsafe-path', `This project file holds a link, ${JSON.stringify(name)}. A project has files and folders only.`);
      }
      const path = name.split('/').filter((segment) => segment !== '' && segment !== '.').join('/');
      if (path === '' || ProjectArchive.NOISE.test(path)) {
        continue;
      }
      if (entry.dir) {
        directories.add(path);
      } else {
        entries.set(path, entry);
      }
    }
    return { entries, directories };
  }

  /** A folder zipped by hand is in the archive under its own name. */
  private static withoutWrapper({ entries, directories }: { entries: Map<string, JSZipObject>; directories: Set<string> }): { entries: Map<string, JSZipObject>; directories: Set<string> } {
    const tops = new Set([...entries.keys(), ...directories].map((path) => path.split('/')[0]));
    const [top] = tops;
    const isWrapped = tops.size === 1 && ProjectArchive.MARKS.some((mark) => entries.has(`${top}/${mark}`));
    const inside = (path: string) => (isWrapped ? path.slice(top.length + 1) : path);
    const isKept = (path: string) => path !== '' && !StorePath.isSkipped(path) && !StorePath.isLeftover(path);
    return {
      entries: new Map([...entries].map(([path, entry]): [string, JSZipObject] => [inside(path), entry]).filter(([path]) => isKept(path))),
      directories: new Set([...directories].map(inside).filter(isKept)),
    };
  }

  private static addParents(entries: Map<string, unknown>, directories: Set<string>): void {
    [...entries.keys(), ...directories].forEach((path) => StorePath.parentsOf(path).forEach((parent) => directories.add(parent)));
    for (const path of directories) {
      if (entries.has(path)) {
        throw new ProjectArchiveError('damaged', `In this project file, ${path} is both a file and a folder.`);
      }
    }
  }

  /** Null for a file the archive says is empty, of which JSZip keeps nothing. */
  private static dataOf(entry: JSZipObject): PackedData | null {
    const { _data: data } = entry as unknown as { _data: Partial<PackedData> };
    return data.compressedContent === undefined ? null : data as PackedData;
  }

  /** What the entry says it unpacks to. JSZip reads a size from 2 GB up as a negative one. */
  private static claimOf(entry: JSZipObject): number {
    const size = ProjectArchive.dataOf(entry)?.uncompressedSize ?? 0;
    return size >= 0 ? size : Infinity;
  }

  /**
   * The entry's bytes, no more than the archive says there are. JSZip itself
   * would unpack all there is first, and never answer when that is less.
   */
  private static async unpacked(path: string, data: PackedData | null): Promise<Uint8Array> {
    if (data === null) {
      return new Uint8Array();
    }
    const { compression, compressedContent, uncompressedSize, crc32 } = data;
    const bytes = compression.magic === ProjectArchive.STORED ? compressedContent.slice() : await ProjectArchive.inflated(compressedContent, uncompressedSize);
    if (bytes?.length !== uncompressedSize || ProjectArchive.checksumOf(bytes) !== crc32 >>> 0) {
      throw new ProjectArchiveError('damaged', `This project file is damaged: ${path} cannot be unpacked.`);
    }
    return bytes;
  }

  /** Null for what is no deflated content of `size` bytes. */
  private static async inflated(content: Uint8Array<ArrayBuffer>, size: number): Promise<Uint8Array | null> {
    const chunks: Uint8Array[] = [];
    let length = 0;
    const reader = new Blob([content]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    try {
      for (let next = await reader.read(); !next.done; next = await reader.read()) {
        length += next.value.length;
        if (length > size) {
          await reader.cancel();
          return null;
        }
        chunks.push(next.value);
      }
    } catch {
      return null;
    }
    const bytes = new Uint8Array(length);
    chunks.reduce((at, chunk) => {
      bytes.set(chunk, at);
      return at + chunk.length;
    }, 0);
    return bytes;
  }

  private static readonly CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
    let value = byte;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    return value;
  });

  /** The CRC-32 a ZIP keeps of each file. */
  private static checksumOf(bytes: Uint8Array): number {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc = (crc >>> 8) ^ ProjectArchive.CRC_TABLE[(crc ^ byte) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /** The project's files that are not the ones the contents have at their place, or would be one with them on a disk that ignores case. */
  private static inTheWay({ files, root, unreadable }: ProjectStore, contents: ProjectContents): string[] {
    const names = new Map<string, string>();
    [...contents.files.keys(), ...contents.directories].forEach((path) => names.set(StorePath.folded(path), path));
    const found = [...unreadable.keys()].filter((path) => names.has(StorePath.folded(path)));
    const visit = (directory: string): void => {
      for (const { name, kind } of files.list(directory === '' ? root : `${root}/${directory}`)) {
        const path = directory === '' ? name : `${directory}/${name}`;
        const ours = names.get(StorePath.folded(path));
        if (kind === 'directory') {
          if (ours !== undefined && contents.files.has(ours)) {
            found.push(path);
          } else if (ours !== undefined) {
            visit(path);
          }
          continue;
        }
        const bytes = files.readBytes(`${root}/${path}`);
        const isOurs = ours === path && contents.files.has(ours) && (bytes.length === 0 || DirectoryFiles.sameBytes(bytes, contents.files.get(ours)));
        if (ours !== undefined && !isOurs) {
          found.push(path);
        }
      }
    };
    visit('');
    return found.sort();
  }

  private static tooLarge(): ProjectArchiveError {
    return new ProjectArchiveError('too-large', 'This project file unpacks to more than a browser can hold.');
  }
}
