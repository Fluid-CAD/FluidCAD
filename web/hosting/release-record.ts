import { EngineVersions } from '../start/engine-versions.ts';

/** A file of a released version, as the host is to give it out. */
export interface ReleasedFile {
  type: string;
  bytes: number;
  /** SHA-256 of the content, which is what it is stored under. */
  hash: string;
  /** The same file compressed with Brotli, where that is worth it: a file of its own in the bucket. */
  brotli?: { bytes: number; hash: string };
  /** Where the file's content security policy is: in a header, and then the file is never given out without one, or in the page itself. */
  policy: 'header' | 'page' | 'none';
}

/** All that is to know of a released version. It is stored last, once every file is there: without it the version does not exist. */
export interface ReleaseRecord {
  /** The version's own `headers.txt` (`SiteHeaders.VERSION_FILE`). */
  headers: string;
  /** By path in the version's folder. */
  files: Record<string, ReleasedFile>;
}

/**
 * How the bucket is laid out:
 *
 *   files/<hash>              the files of all versions, each once
 *   releases/v<version>.json  a version, {@link ReleaseRecord}
 *   releases.json             `{ "versions": ["0.3.0"] }`, those the start page was ever told of
 *
 * Only the last one ever changes.
 */
export class Bucket {
  static readonly RELEASED = 'releases.json';

  static fileKey(hash: string): string {
    return `files/${hash}`;
  }

  static recordKey(version: string): string {
    return `releases/${EngineVersions.folderOf(version)}.json`;
  }
}
