import path from 'path';
import { platform } from '../../../lib/dist/platform/index.js';
import { normalizePath } from '../normalize-path.ts';

/**
 * Path containment for the file routes. The server binds to localhost but is
 * reachable by anything on the machine, so `PROJECT_PATH` is a real security
 * boundary, not a convenience: every path that arrives over HTTP is resolved
 * and asserted to be inside it before any file is touched.
 *
 * Symlinks are resolved before the check. A link inside the project pointing
 * at `/etc` would otherwise pass a purely lexical containment test.
 */

export class ProjectPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectPathError';
  }
}

export type ProjectFile = {
  /** Absolute, normalized, symlink-resolved path. */
  absPath: string;
  /** Path relative to the project root, forward slashes, no leading `./`. */
  relPath: string;
};

/**
 * `platform.files.canonical` fails on a path that doesn't exist yet, but a create or a
 * write targets exactly that. Resolve the deepest ancestor that does exist and
 * re-attach the missing tail, so a not-yet-created file is still checked
 * against the *real* location of its parent directory. The package data
 * store (`PackageData`) confines its folders with it too.
 */
export function realpathOfDeepestExisting(target: string): string {
  let current = path.resolve(target);
  const tail: string[] = [];
  for (;;) {
    try {
      return path.resolve(platform.files.canonical(current), ...tail);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) {
        return path.resolve(target);
      }
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

/**
 * Resolve a client-supplied path against the project root. Accepts both
 * project-relative and absolute paths (the UI holds absolute paths for the
 * current model, since that is what `scene-rendered` carries).
 *
 * @throws {ProjectPathError} when the path is missing, malformed, or lands
 * outside the project. Callers answer these with 403.
 */
export function resolveProjectFile(projectPath: string, requested: unknown): ProjectFile {
  if (!projectPath) {
    throw new ProjectPathError('This server was started without a project, so it cannot serve files.');
  }
  if (typeof requested !== 'string' || requested.trim() === '') {
    throw new ProjectPathError('A file path is required.');
  }
  if (requested.includes('\0')) {
    throw new ProjectPathError('Invalid file path.');
  }

  const root = realpathOfDeepestExisting(projectPath);
  const requestedAbs = path.isAbsolute(requested)
    ? path.resolve(requested)
    : path.resolve(root, requested);
  const absPath = realpathOfDeepestExisting(requestedAbs);

  const rel = path.relative(root, absPath);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ProjectPathError(`Path is outside the project: ${requested}`);
  }

  return { absPath: normalizePath(absPath), relPath: normalizePath(rel) };
}

/**
 * The project-relative form of an absolute path, or null when it sits
 * outside. Lexical only — used by the watcher and the tree walk, which already
 * produce paths from inside the root.
 */
export function toProjectRelative(projectPath: string, absPath: string): string | null {
  const rel = path.relative(path.resolve(projectPath), path.resolve(absPath));
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return normalizePath(rel);
}
