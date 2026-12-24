import type JSZip from 'jszip';
import type { JSZipObject } from 'jszip';
import { ArchiveEntry } from '../files/archive-entry.ts';
import { ProjectNames } from '../project-names.ts';
import { StorePath } from './store-path.ts';
import { PAGE_LIMITS, type TreeLimits } from './tree-limits.ts';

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

/** A project file that was opened and found to hold a project's files and folders only, none of them unpacked yet. */
export interface OpenedArchive {
  /** What each file unpacks to, in bytes. */
  sizes: Map<string, number>;
  /** Every one, those that hold files included. */
  directories: Set<string>;
  /** The bytes of the file at `path`. Throws when they are not what the archive says. */
  unpack(path: string): Promise<Uint8Array>;
}

/** The files to pack, in memory: the engine's `MemoryFiles`. */
export interface PackedFiles {
  list(directory: string): { name: string; kind: string }[];
  stat(path: string): { mtimeMs: number } | null;
  readBytes(path: string): Uint8Array;
}

/** A file or folder to pack, by its path relative to the project. */
export interface PackedEntry {
  path: string;
  mtimeMs: number;
  /** Null for a folder. A stream is read when its turn comes. */
  content: Uint8Array | NodeJS.ReadableStream | null;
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
  /**
   * The most a project file can hold where memory is no matter. JSZip takes a
   * size or a place in the archive from 2 GB up for a negative one, and
   * 65,535 entries for a mark that their number is elsewhere.
   */
  static readonly FORMAT_LIMITS: Readonly<TreeLimits> = { maxFiles: 65_534, maxBytes: 2 ** 31 - 1 };

  /** Higher levels take much longer and save next to nothing on source files and small meshes. */
  private static readonly DEFLATE = { compression: 'DEFLATE', compressionOptions: { level: 1 } } as const;
  /** Compressed already. */
  private static readonly COMPRESSED = /\.(png|jpe?g|gif|webp|avif|woff2?|zip|gz|3mf|fluidpkg|fluidproj|mp4|webm)$/i;
  /** What an operating system adds to an archive, or keeps in a folder, for itself. */
  private static readonly NOISE = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i;
  /** What tells a project's folder from one that holds it. */
  private static readonly MARKS = [ProjectNames.CONFIG, 'init.js'];
  private static readonly STORED = '\x00\x00';
  /** The years a ZIP has room for. */
  private static readonly YEARS = { first: 1980, last: 2107 };

  /** What the project file of the project called `name` is called. */
  static fileNameOf(name: string): string {
    return `${name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')}${ProjectArchive.EXTENSION}`;
  }

  /** What the project of a project file is called: "Lamp" for `Lamp.fluidproj`, and for the `Lamp (1).fluidproj` of a second download. */
  static projectNameOf(fileName: string): string {
    return fileName.replace(/\.(fluidproj|zip)$/i, '').replace(/ ?\(\d+\)$/, '').trim().slice(0, 200) || 'Project';
  }

  /** Whether a project file has what is at `path`: not what a store leaves out, `node_modules` and `.git`, nor what is no file of the project. */
  static isPacked(path: string): boolean {
    return !StorePath.isSkipped(path) && !StorePath.isLeftover(path) && !ProjectArchive.NOISE.test(path);
  }

  /** Packs the project at `root` as the engine has it now. */
  static async pack(files: PackedFiles, root: string): Promise<Blob> {
    // All taken before the first wait, so it is the project of one moment.
    const entries: PackedEntry[] = [];
    ProjectArchive.collect(entries, files, root, '');
    const zip = await ProjectArchive.zipOf(entries);
    return zip.generateAsync({ type: 'blob', mimeType: 'application/zip' });
  }

  /** The project file of these entries as it is made, for one that need not fit in memory. Only under Node. */
  static async packStream(entries: Iterable<PackedEntry>): Promise<NodeJS.ReadableStream> {
    return (await ProjectArchive.zipOf(entries)).generateNodeStream();
  }

  /**
   * Unpacks a project file in memory. It may come from anywhere, so all of it
   * is checked before the caller gets any: what {@link open} checks, and that
   * it is intact.
   */
  static async read(archive: Blob | Uint8Array, limits: TreeLimits = PAGE_LIMITS): Promise<ProjectContents> {
    const { sizes, directories, unpack } = await ProjectArchive.open(archive, limits);
    const files = new Map<string, Uint8Array>();
    for (const path of sizes.keys()) {
      files.set(path, await unpack(path));
    }
    return { files, directories };
  }

  /** Checks that every entry of a project file is a file or a folder inside the project, and what they say they unpack to. */
  static async open(archive: Blob | Uint8Array, limits: TreeLimits): Promise<OpenedArchive> {
    const packedBytes = archive instanceof Uint8Array ? archive.length : archive.size;
    if (packedBytes > limits.maxBytes) {
      throw ProjectArchive.tooLarge();
    }
    const zip = await ProjectArchive.load(archive instanceof Uint8Array ? archive : new Uint8Array(await archive.arrayBuffer()));
    const { entries, directories } = ProjectArchive.withoutWrapper(ProjectArchive.entriesOf(zip));
    ProjectArchive.addParents(entries, directories);
    const sizes = new Map([...entries].map(([path, entry]): [string, number] => [path, ProjectArchive.claimOf(entry)]));
    const claimed = [...sizes.values()].reduce((sum, size) => sum + size, 0);
    if (sizes.size > limits.maxFiles || claimed > limits.maxBytes) {
      throw ProjectArchive.tooLarge();
    }
    if (entries.size === 0) {
      throw new ProjectArchiveError('empty', 'There are no files in this project file.');
    }
    return { sizes, directories, unpack: (path) => ProjectArchive.unpacked(path, ProjectArchive.dataOf(entries.get(path)!)) };
  }

  /** Loaded when the first project file is made or opened: half of what the start page would weigh, and most visits need none of it. */
  private static async zipLibrary(): Promise<typeof JSZip> {
    return (await import('jszip')).default;
  }

  private static async zipOf(entries: Iterable<PackedEntry>): Promise<JSZip> {
    const zip = new (await ProjectArchive.zipLibrary())();
    for (const { path, mtimeMs, content } of entries) {
      const date = ProjectArchive.dateOf(mtimeMs);
      if (content === null) {
        zip.file(`${path}/`, null, { dir: true, date });
      } else {
        const isSmall = ProjectArchive.COMPRESSED.test(path);
        zip.file(path, content, { createFolders: false, date, ...(isSmall ? { compression: 'STORE' } : ProjectArchive.DEFLATE) });
      }
    }
    return zip;
  }

  private static collect(entries: PackedEntry[], files: PackedFiles, root: string, directory: string): void {
    for (const { name, kind } of files.list(directory === '' ? root : `${root}/${directory}`).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = directory === '' ? name : `${directory}/${name}`;
      if (!ProjectArchive.isPacked(path)) {
        continue;
      }
      const { mtimeMs } = files.stat(`${root}/${path}`)!;
      entries.push({ path, mtimeMs, content: kind === 'directory' ? null : files.readBytes(`${root}/${path}`) });
      if (kind === 'directory') {
        ProjectArchive.collect(entries, files, root, path);
      }
    }
  }

  /** A time in a ZIP has no zone and is read as local, and JSZip writes the UTC one: this one's UTC is the local time of `mtimeMs`. */
  private static dateOf(mtimeMs: number): Date {
    const local = new Date(mtimeMs - new Date(mtimeMs).getTimezoneOffset() * 60_000);
    const { first, last } = ProjectArchive.YEARS;
    return new Date(Math.min(Math.max(local.getTime(), Date.UTC(first, 0, 1)), Date.UTC(last, 11, 31)));
  }

  private static async load(bytes: Uint8Array): Promise<JSZip> {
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
    if (bytes === null || bytes.length !== uncompressedSize || ProjectArchive.checksumOf(bytes) !== crc32 >>> 0) {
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

  private static tooLarge(): ProjectArchiveError {
    return new ProjectArchiveError('too-large', 'This project file unpacks to more than a browser can hold.');
  }
}
