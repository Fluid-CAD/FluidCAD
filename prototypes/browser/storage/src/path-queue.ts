import { pathsOverlap } from './paths.ts';

interface Pending {
  paths: string[];
  done: Promise<void>;
}

/**
 * Runs operations on different paths side by side and operations on the same
 * path in the order they were asked for. A directory counts as every path below
 * it, so renaming `parts/` waits for a write to `parts/a.js` and the reverse.
 */
export class PathQueue {
  private readonly pending = new Set<Pending>();

  run<T>(paths: string[], operation: () => Promise<T>): Promise<T> {
    const blockers = [...this.pending]
      .filter((other) => other.paths.some((a) => paths.some((b) => pathsOverlap(a, b))))
      .map((other) => other.done);
    const result = Promise.all(blockers).then(operation);
    const entry: Pending = { paths, done: result.then(() => {}, () => {}) };
    this.pending.add(entry);
    void entry.done.then(() => this.pending.delete(entry));
    return result;
  }
}
