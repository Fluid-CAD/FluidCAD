// jog request validation (create and edit).

import {
  FIXED_LENGTH,
  FLIP,
  JOG_KEEP,
  JOG_MEASURE,
  JOG_ROWS,
  jogOptionsError,
  type JogOptions,
  type JogRow,
} from '../../../apply-feature-edit/index.ts';
import type { ValueExpr } from '../../../apply-feature-edit/value-expr.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';
import { optional } from './flange.ts';

/**
 * The jog request: the pick of its line row (a line of a sketch, by its
 * sketch and its own statement; a curve whole by its call site; a straight
 * edge of a body), its offset and its options — each option left out reads
 * as its default.
 */
export type JogRequest = JogOptions & {
  rows: RowInputs<JogRow>;
};

/** An edit of a jog: the offset and every option restated; the line given anew, or absent to keep the statement's own. */
export type JogEditRequest = JogOptions & {
  rows: RowEditInputs<JogRow>;
};

/** The fields both jog requests carry, as sent. */
type JogFields = {
  offset?: unknown;
  measure?: unknown;
  angle?: unknown;
  flip?: unknown;
  keep?: unknown;
  fixedLength?: unknown;
  radius?: unknown;
  kFactor?: unknown;
} | null | undefined;

/**
 * The options a request gives: the offset, a number or an expression; the
 * angle, the radius and the K-factor absent or null to leave them to the
 * default and the rules; the measure, the flip, the side kept and the fixed
 * length absent or null for their defaults. A literal the engine refuses is
 * refused here in its terms.
 */
export function validateJogOptions(body: unknown): JogOptions | { error: string } {
  const fields = body as JogFields;
  const flip = FLIP.fromRequest(fields?.flip);
  if ('error' in flip) {
    return flip;
  }
  const fixedLength = FIXED_LENGTH.fromRequest(fields?.fixedLength);
  if ('error' in fixedLength) {
    return fixedLength;
  }
  const keep = JOG_KEEP.fromRequest(fields?.keep);
  if ('error' in keep) {
    return keep;
  }
  const measure = JOG_MEASURE.fromRequest(fields?.measure);
  if ('error' in measure) {
    return measure;
  }
  const options: JogOptions = {
    offset: fields?.offset as ValueExpr,
    measure: measure.value,
    angle: optional(fields?.angle),
    flip: flip.value,
    keep: keep.value,
    fixedLength: fixedLength.value,
    radius: optional(fields?.radius),
    kFactor: optional(fields?.kFactor),
  };
  const refusal = jogOptionsError(options);
  return refusal ? { error: refusal } : options;
}

/** A create's line and options: exactly one line. */
export function validateJog(body: unknown): JogRequest | { error: string } {
  const options = validateJogOptions(body);
  if ('error' in options) {
    return options;
  }
  const rows = OperandInputs.validateRows(body, JOG_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  return rows.line.length === 1 ? { ...options, rows } : { error: 'a jog takes one line' };
}

/**
 * An edit's line and options: the line absent or `{kind: "keep"}` to keep
 * the statement's own argument, else the new pick, exactly one; the offset
 * and every option as a create sends them.
 */
export function validateJogEdit(body: unknown): JogEditRequest | { error: string } {
  const options = validateJogOptions(body);
  if ('error' in options) {
    return options;
  }
  const rows = OperandInputs.validateRowEdits(body, JOG_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  return rows.line !== undefined && rows.line.length !== 1 ? { error: 'a jog takes one line' } : { ...options, rows };
}
