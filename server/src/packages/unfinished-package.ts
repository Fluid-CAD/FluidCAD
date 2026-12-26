import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';

/**
 * The part of a package that a browser leaves in the project when its tab
 * ends while the package is stored, or removed: some of its files, and no
 * `manifest.json`. On a disk a package appears whole or not at all, so there
 * such a folder is always the user's own ({@link isExpected}).
 */
export class UnfinishedPackage {
  /** Whether the project is kept where a package is stored file by file. Said once, before the engine starts. */
  static isExpected = false;

  /** Whether all there is at `directory` is of the package unpacked at `tree`, so that nothing is lost with it. */
  static isAt(directory: string, tree: string): boolean {
    return UnfinishedPackage.isExpected && platform.files.stat(directory)?.kind === 'directory' && UnfinishedPackage.isPartOf(directory, tree);
  }

  private static isPartOf(directory: string, tree: string): boolean {
    return platform.files.list(directory).every(({ name, kind }) => {
      const [left, whole] = [path.join(directory, name), path.join(tree, name)];
      if (platform.files.stat(whole)?.kind !== kind) {
        return false;
      }
      if (kind === 'directory') {
        return UnfinishedPackage.isPartOf(left, whole);
      }
      // A new file is there before anything is written to it.
      const [bytes, wanted] = [platform.files.readBytes(left), platform.files.readBytes(whole)];
      return bytes.length === 0 || (bytes.length === wanted.length && bytes.every((byte, i) => byte === wanted[i]));
    });
  }
}
