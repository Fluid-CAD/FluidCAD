// A chained option that takes no argument — `.symmetric()`: its chain, its read-back and its request check.

import type { ChainSegment } from '../ast/chain.ts';

/**
 * A chained option a statement writes bare when it is on and leaves out
 * when it is off: how the chain is written, read back, and read off a
 * dialog's request, in one wording for every tool.
 */
export class FlagOption {
  /** `name` is the chained method's. */
  constructor(readonly name: string) {}

  /** The chain a statement writes: `.<name>()` when on, nothing when off. */
  chain(on: boolean): string {
    return on ? `.${this.name}()` : '';
  }

  /**
   * Reads the chain back: on when the statement chains it, off when it
   * leaves it out. A chain given an argument is not one the dialog can
   * show, so the statement is refused.
   */
  read(segment: ChainSegment | undefined): { value: boolean } | { error: string } {
    if (segment && segment.args.length > 0) {
      return { error: `the .${this.name}() chain has arguments the dialog cannot edit` };
    }
    return { value: segment !== undefined };
  }

  /** A create request's field: absent (undefined or null) reads as off; anything else must be a boolean. */
  fromRequest(raw: unknown): { value: boolean } | { error: string } {
    const read = this.requested(raw);
    return 'error' in read ? read : { value: read.value ?? false };
  }

  /** An edit request's field: absent (undefined or null) keeps the statement's own, read as undefined; anything else must be a boolean. */
  editFromRequest(raw: unknown): { value: boolean | undefined } | { error: string } {
    return this.requested(raw);
  }

  private requested(raw: unknown): { value: boolean | undefined } | { error: string } {
    if (raw === undefined || raw === null) {
      return { value: undefined };
    }
    return typeof raw === 'boolean' ? { value: raw } : { error: `${this.name} must be a boolean` };
  }
}

/** `.symmetric()`: half the extent to each side — of an extrude's distance, a revolve's angle, a thicken's thickness. */
export const SYMMETRIC = new FlagOption('symmetric');
