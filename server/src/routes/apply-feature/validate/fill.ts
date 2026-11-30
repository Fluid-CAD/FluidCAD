// fill request validation.

import {
  FILL_CONTINUITY,
  FILL_ROWS,
  type FillContinuity,
  type FillRow,
} from '../../../apply-feature-edit/index.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';

/**
 * The fill request: the picks of its boundary (sketches and curves whole by
 * their statements' call sites, edges of bodies), how it meets the faces
 * beside it — position when left out — the faces to be continuous with
 * (surfaces whole, faces of bodies; none when left out) and its guides
 * (curves as the boundary's, and vertices; none when left out).
 */
export type FillRequest = {
  rows: RowInputs<FillRow>;
  continuity: FillContinuity;
};

/** An edit of a fill: each row re-picked — a chained one emptied by an empty list — and the continuity; each absent keeps the statement's own. */
export type FillEditRequest = {
  rows: RowEditInputs<FillRow>;
  continuity?: FillContinuity;
};

/** The continuity field of a request body, as sent. */
type ContinuityField = { continuity?: unknown } | null | undefined;

/**
 * A create's rows and continuity. At position continuity the statement
 * writes no `.adjacent(…)`, where it has no effect: whatever the row holds
 * is left out, so nothing is resolved for it.
 */
export function validateFill(body: unknown): FillRequest | { error: string } {
  const continuity = FILL_CONTINUITY.fromRequest((body as ContinuityField)?.continuity);
  if ('error' in continuity) {
    return continuity;
  }
  const rows = OperandInputs.validateRows(body, FILL_ROWS.kinds, FILL_ROWS.optional);
  if ('error' in rows) {
    return rows;
  }
  return { rows: continuity.value === 'g0' ? { ...rows, adjacent: [] } : rows, continuity: continuity.value };
}

/**
 * An edit's rows and continuity: a row absent or `{kind: "keep"}` to keep
 * the statement's own arguments, else its whole new list — an empty one
 * removes `.adjacent(…)` or `.guides(…)`; the continuity absent or null to
 * keep the statement's own. An edit that sets position continuity writes no
 * `.adjacent(…)`: the row it sends is left out.
 */
export function validateFillEdit(body: unknown): FillEditRequest | { error: string } {
  const continuity = FILL_CONTINUITY.editFromRequest((body as ContinuityField)?.continuity);
  if ('error' in continuity) {
    return continuity;
  }
  const rows = OperandInputs.validateRowEdits(body, FILL_ROWS.kinds, FILL_ROWS.optional);
  if ('error' in rows) {
    return rows;
  }
  if (continuity.value === 'g0') {
    delete rows.adjacent;
  }
  return { rows, ...(continuity.value !== undefined ? { continuity: continuity.value } : {}) };
}
