import JSZip from 'jszip';
import type { ProjectSnapshot, ProjectStore } from './project-store.ts';
import { isSkippedName, pathSegments, ProjectPathError } from './paths.ts';

/** `.fluidproj`: a plain ZIP of the project's directory. */

/** Already-compressed formats are stored as they are; deflating them again costs time and saves nothing. */
const COMPRESSED = /\.(png|jpe?g|gif|webp|avif|woff2?|zip|gz|3mf|fluidpkg|mp4|webm)$/i;
const DEFLATE_LEVEL = 6;
/** Names an operating system adds to an archive it makes from a folder. */
const ARCHIVE_NOISE = /(^|\/)(__MACOSX(\/|$)|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;
const PROJECT_MARKER = 'fluidcad.json';
const UNIX_TYPE_MASK = 0o170000;
const UNIX_SYMLINK = 0o120000;

/** ZIP times carry no zone and every tool reads them as local; JSZip writes the UTC clock face, so it is handed a shifted time. */
function zipDate(mtime: number): Date {
  return new Date(mtime - new Date(mtime).getTimezoneOffset() * 60_000);
}

export async function packProject(snapshot: ProjectSnapshot, { level = DEFLATE_LEVEL } = {}): Promise<Blob> {
  const zip = new JSZip();
  for (const directory of [...snapshot.directories].sort()) {
    zip.file(`${directory}/`, null, { dir: true, date: zipDate(Date.now()) });
  }
  for (const [path, file] of [...snapshot.files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    zip.file(path, file.bytes, {
      createFolders: false,
      date: zipDate(file.mtime),
      compression: COMPRESSED.test(path) ? 'STORE' : 'DEFLATE',
    });
  }
  return zip.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level } });
}

/**
 * Reads the archive's entries and refuses the whole file when one of them would
 * land outside the project. Nothing is written until every entry has passed.
 */
export async function readProjectFile(archive: Blob | ArrayBuffer | Uint8Array): Promise<{ files: Map<string, JSZip.JSZipObject>; directories: Set<string> }> {
  const zip = await JSZip.loadAsync(archive);
  const files = new Map<string, JSZip.JSZipObject>();
  const directories = new Set<string>();
  for (const entry of Object.values(zip.files)) {
    // JSZip rewrites `../x` to `x` on load and keeps the archive's own name aside.
    const name = (entry as { unsafeOriginalName?: string }).unsafeOriginalName ?? entry.name;
    if (ARCHIVE_NOISE.test(name)) {
      continue;
    }
    const path = entry.dir ? name.replace(/\/$/, '') : name;
    const segments = pathSegments(path);
    if (typeof entry.unixPermissions === 'number' && (entry.unixPermissions & UNIX_TYPE_MASK) === UNIX_SYMLINK) {
      throw new ProjectPathError(path, 'it is a symbolic link');
    }
    if (segments.some(isSkippedName)) {
      continue;
    }
    if (entry.dir) {
      directories.add(path);
    } else {
      files.set(path, entry);
    }
  }
  return withoutWrappingFolder(files, directories);
}

export async function unpackProject(archive: Blob | ArrayBuffer | Uint8Array, store: ProjectStore): Promise<{ files: number }> {
  const { files, directories } = await readProjectFile(archive);
  for (const directory of [...directories].sort()) {
    await store.mkdir(directory);
  }
  for (const [path, entry] of files) {
    await store.write(path, await entry.async('uint8array'), { expected: null });
  }
  return { files: files.size };
}

/** Zipping a folder in Finder or with `zip -r` puts everything under the folder's name; the project is one level down. */
function withoutWrappingFolder<T>(files: Map<string, T>, directories: Set<string>): { files: Map<string, T>; directories: Set<string> } {
  const tops = new Set([...files.keys(), ...directories].map((path) => path.split('/')[0]));
  const [top] = tops;
  if (tops.size !== 1 || !files.has(`${top}/${PROJECT_MARKER}`)) {
    return { files, directories };
  }
  const strip = (path: string): string => path.slice(top.length + 1);
  return {
    files: new Map([...files].map(([path, entry]) => [strip(path), entry])),
    directories: new Set([...directories].filter((path) => path !== top).map(strip)),
  };
}
