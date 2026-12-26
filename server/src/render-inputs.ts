import { platform, type FileStat } from '../../lib/dist/platform/index.js';
import { normalizePath } from './normalize-path.ts';
import type { SceneHost } from './host/scene-host.ts';

/** What a path that cannot be read hashes to — so a file appearing or vanishing is a change. */
const MISSING = 'missing';

/**
 * Everything a finished render was built from: the content of every input
 * file, and the param overrides it ran with. A cached render may be served
 * again iff this still matches — see {@link RenderInputs.isCurrent}.
 */
export type RenderFingerprint = {
  /**
   * Absolute path → content hash ({@link MISSING} for an unreadable path). A
   * folder the render looked through (the project's `fonts/`) hashes to its
   * files with their times, so one that appears in it is a change.
   */
  files: ReadonlyMap<string, string>;
  /** The session's param overrides, canonically serialized. */
  params: string;
};

export type RenderInputSources = {
  /** The file the render ran (the live-render overlay prefix is tolerated). */
  entryFile: string;
  /** Inputs the module graph cannot see: project config, files the engine read. */
  extraFiles: readonly string[];
  /** The session's param overrides, canonically serialized. */
  params: string;
  /**
   * Files the render evaluated as other text than their buffer or disk
   * holds — an assembly preview's edited entry (`SceneHost.RenderOverlay`):
   * fingerprinted as what was evaluated, so the render is served again
   * exactly when the editor's buffer comes to hold that text (Apply).
   */
  contents?: ReadonlyMap<string, string>;
};

/**
 * Pull-based validation for cached renders. Rather than guessing which
 * cached renders an event might have made stale (and dropping them), a cache
 * entry carries the fingerprint of its inputs and is checked at the moment it
 * is asked for: viewing a file changes nothing, so it invalidates nothing;
 * editing a helper module no session ever opened changes a hash, so every
 * render built from it misses.
 *
 * This fingerprints input FILES. It plays no part in matching scene objects
 * between renders — that stays the engine's compare.
 *
 * A file's content is its live editor buffer when the host holds one — that
 * is what the module loader runs — else its bytes on disk. Disk hashes are
 * memoized by (mtime, size), so validating a render is a `stat` per input.
 */
export class RenderInputs {
  private readonly diskHashes = new Map<string, { mtimeMs: number; size: number; hash: string }>();

  constructor(private readonly host: SceneHost) {}

  /**
   * Fingerprint a render that just succeeded. Null when the inputs cannot be
   * enumerated — a host that knows its module graph but reports nothing for
   * this entry — in which case the render must not be cached.
   */
  capture(sources: RenderInputSources): RenderFingerprint | null {
    const entry = normalizePath(sources.entryFile.replace('virtual:live-render:', ''));
    const inputs = new Set<string>();
    if (this.host.getModuleDependencies) {
      const dependencies = this.host.getModuleDependencies(entry);
      if (dependencies.length === 0) {
        return null;
      }
      for (const dependency of dependencies) {
        inputs.add(normalizePath(dependency));
      }
    }
    // A host without a module graph (a packed, immutable bundle) still pins
    // the entry itself.
    inputs.add(entry);
    for (const extra of sources.extraFiles) {
      inputs.add(normalizePath(extra));
    }
    const files = new Map<string, string>();
    for (const file of inputs) {
      const evaluated = sources.contents?.get(file);
      files.set(file, evaluated !== undefined ? RenderInputs.hashOf(evaluated) : this.contentHash(file));
    }
    return { files, params: sources.params };
  }

  /** Whether a render with this fingerprint would be built from the same inputs today. */
  isCurrent(fingerprint: RenderFingerprint, params: string): boolean {
    if (fingerprint.params !== params) {
      return false;
    }
    for (const [file, hash] of fingerprint.files) {
      if (this.contentHash(file) !== hash) {
        return false;
      }
    }
    return true;
  }

  /** Hash of the file's bytes on disk, or of what a folder holds; null when it cannot be read. */
  diskHash(file: string): string | null {
    let stats: FileStat | null = null;
    try {
      stats = platform.files.stat(file);
    } catch {
      // Not to be told: as good as gone.
    }
    if (!stats) {
      this.diskHashes.delete(file);
      return null;
    }
    if (stats.kind === 'directory') {
      return RenderInputs.hashOf(RenderInputs.listing(file));
    }
    const known = this.diskHashes.get(file);
    if (known && known.mtimeMs === stats.mtimeMs && known.size === stats.size) {
      return known.hash;
    }
    let hash: string;
    try {
      hash = RenderInputs.hashOf(platform.files.readBytes(file));
    } catch {
      this.diskHashes.delete(file);
      return null;
    }
    this.diskHashes.set(file, { mtimeMs: stats.mtimeMs, size: stats.size, hash });
    return hash;
  }

  static hashOf(content: string | Uint8Array): string {
    return platform.sha1(content);
  }

  /** A line for each file under `folder`, with its size and time. */
  private static listing(folder: string): string {
    try {
      return platform.files.list(folder).map(({ name, kind }) => {
        const entry = `${folder}/${name}`;
        if (kind === 'directory') {
          return RenderInputs.listing(entry);
        }
        const stats = platform.files.stat(entry);
        return `${entry} ${stats?.size} ${stats?.mtimeMs}\n`;
      }).sort().join('');
    } catch {
      return '';
    }
  }

  private contentHash(file: string): string {
    const buffer = this.host.getBuffer(file);
    if (buffer !== null) {
      return RenderInputs.hashOf(buffer);
    }
    return this.diskHash(file) ?? MISSING;
  }
}
