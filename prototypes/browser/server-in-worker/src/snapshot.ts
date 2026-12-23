// The in-memory project: what plan feature 4 calls the snapshot. Everything
// answers synchronously; `onWrite` is where a store would write through.

export type Entry = { bytes: Uint8Array; mtimeMs: number };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export class Snapshot {
  readonly files = new Map<string, Entry>();
  readonly directories = new Set<string>(['/']);
  onWrite: ((path: string, bytes: Uint8Array | null) => void) | null = null;
  /** Every operation asked for, by name — what the interface has to offer. */
  readonly calls = new Map<string, number>();
  /** With tracing on, every operation's stack, for trace-hot.mjs to map to its call site. */
  trace: { operation: string; stack: string }[] | null = null;
  private clock = 1_700_000_000_000;

  count(operation: string): void {
    this.calls.set(operation, (this.calls.get(operation) ?? 0) + 1);
    this.trace?.push({ operation, stack: new Error().stack ?? '' });
  }

  write(path: string, content: string | Uint8Array): void {
    const bytes = typeof content === 'string' ? encoder.encode(content) : content;
    this.files.set(path, { bytes, mtimeMs: (this.clock += 1000) });
    this.mkdir(path.slice(0, path.lastIndexOf('/')) || '/');
    this.onWrite?.(path, bytes);
  }

  mkdir(path: string): void {
    for (let at = path; at && at !== '/'; at = at.slice(0, at.lastIndexOf('/'))) {
      this.directories.add(at);
    }
  }

  remove(path: string): void {
    this.files.delete(path);
    this.directories.delete(path);
    this.onWrite?.(path, null);
  }

  text(path: string): string | null {
    const entry = this.files.get(path);
    return entry ? decoder.decode(entry.bytes) : null;
  }

  children(path: string): string[] {
    const prefix = path === '/' ? '/' : `${path}/`;
    const names = new Set<string>();
    for (const known of [...this.files.keys(), ...this.directories]) {
      if (known.startsWith(prefix) && known !== path) {
        names.add(known.slice(prefix.length).split('/')[0]);
      }
    }
    return [...names].sort();
  }
}

/** One per worker: the `fs` shim reads the same one the host evaluates from. */
export const snapshot = new Snapshot();
