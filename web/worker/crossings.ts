import { StorePath } from '../../server/src/project-store/store-path.ts';

/**
 * Tells one of two sides that keep the same files which of the other's
 * changes were made without knowing of its own last one to the same path.
 * Both count the messages about files they sent and heard, over a channel
 * that keeps their order.
 */
export class Crossings {
  private sent = 0;
  private received = 0;
  /** The number of the last message that was about each path. */
  private readonly told = new Map<string, number>();

  /** How many of the other side's messages this one has heard: goes with every message it sends. */
  get heard(): number {
    return this.received;
  }

  /** A message about `paths` is sent now. */
  send(paths: Iterable<string>): void {
    this.sent++;
    for (const path of paths) {
      this.told.set(path, this.sent);
    }
  }

  /** A message came, whose sender had heard `heard` of this side's. */
  receive(heard: number): void {
    this.received++;
    for (const [path, number] of this.told) {
      if (number <= heard) {
        this.told.delete(path);
      }
    }
  }

  /** The paths at or in `path` of which the other side does not yet know what this one told. */
  unheard(path: string): string[] {
    return [...this.told.keys()].filter((told) => StorePath.isIn(path, told));
  }
}
