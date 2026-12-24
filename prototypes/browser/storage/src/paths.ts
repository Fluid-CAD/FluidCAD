/** Project paths are relative, `/`-separated and already normalised: `packages/@a/b/part.js`. */

export class ProjectPathError extends Error {
  readonly path: string;
  constructor(path: string, reason: string) {
    super(`"${path}" is not a project path: ${reason}`);
    this.name = 'ProjectPathError';
    this.path = path;
  }
}

/** Returns the path's segments, or throws. Never rewrites a path into a safe one. */
export function pathSegments(path: string): string[] {
  if (path === '') {
    throw new ProjectPathError(path, 'it is empty');
  }
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) {
    throw new ProjectPathError(path, 'it is absolute');
  }
  if (/[\\\0]/.test(path)) {
    throw new ProjectPathError(path, 'it holds a backslash or a null character');
  }
  const segments = path.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') {
      throw new ProjectPathError(path, `it holds the segment "${segment}"`);
    }
  }
  return segments;
}

/** True when the two paths are the same entry, or one holds the other. */
export function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

const SKIPPED_NAMES = new Set(['node_modules', '.git']);

/** Entries the project store never lists, reads or packs, wherever they sit in the tree. */
export function isSkippedName(name: string): boolean {
  return SKIPPED_NAMES.has(name) || name.endsWith('.crswap');
}
