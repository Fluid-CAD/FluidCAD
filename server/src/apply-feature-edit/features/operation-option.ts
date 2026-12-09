// The operation of a feature that takes only some of them — `fill(…).new()`: its chain, its read-back and its request check.

import { readOperation, renderOpChains, type ResultChains } from '../render/chains.ts';

/**
 * The operations a feature takes, the add first — the default, which a
 * statement leaves out: how the chain is written and read back, through the
 * chains every feature with an operation shares ({@link renderOpChains},
 * {@link readOperation}), and read off a dialog's request, in the wording
 * of the other chained options (`WordOption`, `FlagOption`).
 */
export class OperationOption<Op extends ResultChains['op']> {
  /** `ops` the operations the feature takes, the add first. */
  constructor(readonly ops: readonly Op[]) {}

  /** Whether `value` is one of the operations. */
  has(value: unknown): value is Op {
    return (this.ops as readonly unknown[]).includes(value);
  }

  /** The chain a statement writes for `op`: nothing for an add, else `.remove()` or `.new()`. */
  chain(op: Op): string {
    return renderOpChains({ op, thin: null });
  }

  /**
   * Reads the operation back off a statement's recognized chains: an add
   * when it names none. A statement naming two is refused.
   */
  read(recognized: ReadonlyMap<string, unknown>): { value: Op } | { error: string } {
    const read = readOperation(recognized, this.ops);
    return 'error' in read ? read : { value: read.op };
  }

  /** A create request's `op`: absent (undefined or null) reads as the add; anything else must be one of the operations. */
  fromRequest(raw: unknown): { value: Op } | { error: string } {
    const read = this.requested(raw);
    return 'error' in read ? read : { value: read.value ?? this.ops[0] };
  }

  /** An edit request's `op`: absent (undefined or null) keeps the statement's own, read as undefined; anything else must be one of the operations. */
  editFromRequest(raw: unknown): { value: Op | undefined } | { error: string } {
    return this.requested(raw);
  }

  /** The refusal of a value that is none of the operations. */
  get refusal(): string {
    return `op must be ${this.ops.map(op => `"${op}"`).join(' or ')}`;
  }

  private requested(raw: unknown): { value: Op | undefined } | { error: string } {
    if (raw === undefined || raw === null) {
      return { value: undefined };
    }
    return this.has(raw) ? { value: raw } : { error: this.refusal };
  }
}
