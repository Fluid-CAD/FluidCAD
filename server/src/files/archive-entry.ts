import type { JSZipObject } from 'jszip';

const FILE_TYPE = 0o170000;
const SYMBOLIC_LINK = 0o120000;

/** What to know of an entry of a ZIP from anywhere before it becomes a file. */
export class ArchiveEntry {
  /** The name the archive gives it. JSZip's own `name` has the `..` taken out, which hides that it was there. */
  static nameOf(entry: JSZipObject): string {
    return entry.unsafeOriginalName ?? entry.name;
  }

  /** Whether `name` is a relative POSIX path that stays inside the directory it is unpacked to. */
  static isInside(name: string): boolean {
    return !(
      name.length === 0 ||
      name.includes('\\') ||
      name.includes('\u0000') ||
      name.startsWith('/') ||
      /^[A-Za-z]:/.test(name) ||
      name.split('/').includes('..')
    );
  }

  static isLink({ unixPermissions }: JSZipObject): boolean {
    if (unixPermissions === null || unixPermissions === undefined) {
      return false;
    }
    const mode = typeof unixPermissions === 'string' ? parseInt(unixPermissions, 8) : unixPermissions;
    return (mode & FILE_TYPE) === SYMBOLIC_LINK;
  }
}
