import path from 'path';
import { platform, type FileEntry } from '../../../lib/dist/platform/index.js';
import { PackageIntegrity } from './package-integrity.ts';
import { PackagePins, type PinnedPackage } from './package-pins.ts';

/** One file the in-page editor's language service is given. */
export type PackageTypeFile = {
  /** `file:///node_modules/@scope/name/<package path>`. */
  uri: string;
  content: string;
};

/** `GET /api/packages/types`. */
export type PackageTypesPayload = {
  /**
   * Which packages, at which directory and contents, the files describe:
   * the page registers the files again only when this changes.
   */
  key: string;
  files: PackageTypeFile[];
  /** Total bytes, so the page can log what it paid for. */
  bytes: number;
};

/**
 * The pinned packages' sources for the in-page editor (Monaco), the way
 * `GET /api/engine/types` gives it the engine's declarations: every `.js`
 * (and `.d.ts`, if a package ships any) file of each pin's installed
 * directory, published under `file:///node_modules/@scope/name/…`.
 *
 * That `node_modules` path exists only in the page's language service, so
 * it is harmless to Vite (research M1). It is what lets the package's own
 * `fluidcad/*` imports find the engine's declarations, which the page keeps
 * under `file:///node_modules/fluidcad`: `standoff(` then completes with
 * the types inferred from the package's JavaScript.
 *
 * Only pins count (K7): a library package the project doesn't pin isn't
 * importable, so it isn't typed. A pin installed nowhere has no files.
 */
export class PackageTypeLibs {
  /** Where the page's language service finds a package by its name. */
  static readonly LIB_ROOT = 'file:///node_modules';

  /** What a package contributes to the language service: its JavaScript, and any declarations. */
  private static readonly TYPED = /\.(?:js|mjs|d\.ts)$/;

  static of(project: string | null): PackageTypesPayload {
    const files: PackageTypeFile[] = [];
    const key: string[] = [];
    for (const pin of PackageTypeLibs.installedPins(project)) {
      key.push(`${pin.name}@${pin.version}:${pin.directory}:${PackageTypeLibs.integrityOf(pin.directory!)}`);
      for (const rel of PackageTypeLibs.typedFiles(pin.directory!)) {
        try {
          files.push({
            uri: `${PackageTypeLibs.LIB_ROOT}/${pin.name}/${rel}`,
            content: platform.files.readText(path.join(pin.directory!, rel)),
          });
        } catch {
          // A file that vanished mid-read just isn't offered.
        }
      }
    }
    return {
      key: key.join('\n'),
      files,
      bytes: files.reduce((sum, file) => sum + file.content.length, 0),
    };
  }

  /** The project's pins that are installed somewhere (the project copy first, then the library); none when the map is broken. */
  private static installedPins(project: string | null): PinnedPackage[] {
    if (!project) {
      return [];
    }
    try {
      return PackagePins.availability(project).filter((pin) => pin.directory !== null);
    } catch {
      return [];
    }
  }

  /** The package-relative paths of the files the language service reads, sorted. Dot entries are skipped. */
  private static typedFiles(dir: string, prefix = ''): string[] {
    let entries: FileEntry[];
    try {
      entries = platform.files.list(path.join(dir, prefix));
    } catch {
      return [];
    }
    const found: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) {
        continue;
      }
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.kind === 'directory') {
        found.push(...PackageTypeLibs.typedFiles(dir, rel));
      } else if (entry.kind === 'file' && PackageTypeLibs.TYPED.test(entry.name)) {
        found.push(rel);
      }
    }
    return found.sort();
  }

  private static integrityOf(directory: string): string {
    try {
      return PackageIntegrity.of(directory);
    } catch {
      return '';
    }
  }
}
