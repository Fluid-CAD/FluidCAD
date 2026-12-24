import path from 'path';
import { platform, type FileEntry } from '../../../lib/dist/platform/index.js';
import { ProjectNames } from '../project-names.ts';
import { ScratchOwner } from './scratch-owner.ts';

/**
 * Private working directories under `<root>/.tmp`, one per inspected
 * archive, copy or replace, the launcher's `EngineScratch` pattern. Being
 * inside the root they install into keeps the final rename on one
 * filesystem, so a package appears whole or not at all.
 *
 * The owning process id leads the directory name (`ScratchOwner`): that is
 * how a later start tells a directory abandoned mid-install (its process is
 * gone) from one still in use, and {@link sweep} removes only the former.
 */
export class PackageScratch {
  static readonly DIR_NAME = ProjectNames.PACKAGE_SCRATCH;

  private constructor(readonly dir: string) {}

  /** `<root>/.tmp`. */
  static rootOf(root: string): string {
    return path.join(root, PackageScratch.DIR_NAME);
  }

  static create(root: string): PackageScratch {
    const dir = path.join(PackageScratch.rootOf(root), `${ScratchOwner.PREFIX}${crypto.randomUUID()}`);
    platform.files.makeDirectory(dir);
    return new PackageScratch(dir);
  }

  /** A path inside this directory. */
  file(...segments: string[]): string {
    return path.join(this.dir, ...segments);
  }

  /**
   * Delete the directory and everything in it. Installed files are
   * read-only; they are made writable first, which Windows needs to delete
   * them at all.
   */
  dispose(): void {
    platform.files.removeTree(this.dir);
    // The last one out takes `.tmp` with it, so a project's packages/
    // folder holds only packages between installs.
    try {
      platform.files.removeEmptyDirectory(path.dirname(this.dir));
    } catch {
      // Another operation's directory is still in it.
    }
  }

  /**
   * Delete what processes that are gone left behind under `<root>/.tmp`: a
   * killed install can strand a whole package's files there. Returns the
   * entries removed.
   */
  static sweep(root: string): string[] {
    const scratchRoot = PackageScratch.rootOf(root);
    let entries: FileEntry[];
    try {
      entries = platform.files.list(scratchRoot);
    } catch {
      return [];
    }
    const removed: string[] = [];
    for (const { name } of entries) {
      if (ScratchOwner.isRunning(name)) {
        continue;
      }
      try {
        platform.files.removeTree(path.join(scratchRoot, name));
        removed.push(name);
      } catch {
        // Housekeeping: the next start tries again.
      }
    }
    try {
      platform.files.removeEmptyDirectory(scratchRoot);
    } catch {
      // Still in use, or not empty.
    }
    return removed;
  }
}
