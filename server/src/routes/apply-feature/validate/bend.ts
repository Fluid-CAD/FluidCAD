// bend request validation (create and edit).

import {
  BEND_ALIGN,
  BEND_KEEP,
  BEND_ROWS,
  bendOptionsError,
  FLIP,
  type BendOptions,
  type BendRow,
} from '../../../apply-feature-edit/index.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';
import { optional } from './flange.ts';

/**
 * The bend request: the picks of its lines row (a line of a sketch, by its
 * sketch and its own statement; a curve whole by its call site; a straight
 * edge of a body) and its options — each left out reads as its default.
 */
export type BendRequest = BendOptions & {
  rows: RowInputs<BendRow>;
};

/** An edit of a bend: every option restated; the lines given anew, or absent to keep the statement's own. */
export type BendEditRequest = BendOptions & {
  rows: RowEditInputs<BendRow>;
};

/** The option fields both bend requests carry, as sent. */
type BendFields = {
  angle?: unknown;
  flip?: unknown;
  keep?: unknown;
  align?: unknown;
  radius?: unknown;
  kFactor?: unknown;
} | null | undefined;

/**
 * The options a request gives: the angle, the radius and the K-factor
 * absent or null to leave them to the default and the rules; the flip, the
 * side kept and the alignment absent or null for their defaults. A literal
 * the engine refuses is refused here in its terms.
 */
export function validateBendOptions(body: unknown): BendOptions | { error: string } {
  const fields = body as BendFields;
  const flip = FLIP.fromRequest(fields?.flip);
  if ('error' in flip) {
    return flip;
  }
  const keep = BEND_KEEP.fromRequest(fields?.keep);
  if ('error' in keep) {
    return keep;
  }
  const align = BEND_ALIGN.fromRequest(fields?.align);
  if ('error' in align) {
    return align;
  }
  const options: BendOptions = {
    angle: optional(fields?.angle),
    flip: flip.value,
    keep: keep.value,
    align: align.value,
    radius: optional(fields?.radius),
    kFactor: optional(fields?.kFactor),
  };
  const refusal = bendOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/** A create's lines and options: at least one line. */
export function validateBend(body: unknown): BendRequest | { error: string } {
  const options = validateBendOptions(body);
  if ('error' in options) {
    return options;
  }
  const rows = OperandInputs.validateRows(body, BEND_ROWS.kinds);
  return 'error' in rows ? rows : { ...options, rows };
}

/**
 * An edit's lines and options: the lines absent or `{kind: "keep"}` to keep
 * the statement's own argument, else the whole new list, which holds at
 * least one line; every option as a create sends it.
 */
export function validateBendEdit(body: unknown): BendEditRequest | { error: string } {
  const options = validateBendOptions(body);
  if ('error' in options) {
    return options;
  }
  const rows = OperandInputs.validateRowEdits(body, BEND_ROWS.kinds);
  return 'error' in rows ? rows : { ...options, rows };
}
