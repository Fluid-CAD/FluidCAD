// composite curve request validation.

import { COMPOSITE_CURVE_ROWS, type CompositeCurveRow } from '../../../apply-feature-edit/index.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';

/**
 * The composite curve request: the picks of its pieces, in the order the
 * curve is to be walked — each a sketch or a curve whole (by its statement's
 * call site) or an edge of a body. The tool has no options.
 */
export type CompositeCurveRequest = {
  rows: RowInputs<CompositeCurveRow>;
};

/**
 * An edit of a composite curve: the pieces left out to keep the statement's
 * own, or the whole new list in its new order — each entry one of the
 * statement's pieces by its place, or a new pick.
 */
export type CompositeCurveEditRequest = {
  rows: RowEditInputs<CompositeCurveRow>;
};

export function validateCompositeCurve(body: unknown): CompositeCurveRequest | { error: string } {
  const rows = OperandInputs.validateRows(body, COMPOSITE_CURVE_ROWS.kinds);
  return 'error' in rows ? rows : { rows };
}

/**
 * An edit's pieces: `parts` absent or `{kind: "keep"}` to keep the
 * statement's own argument list, else the new list — `{kind: "verbatim",
 * sourceIndex}` for a piece the statement has, a pick for a new one. An
 * empty list is refused: a curve has at least one piece.
 */
export function validateCompositeCurveEdit(body: unknown): CompositeCurveEditRequest | { error: string } {
  const rows = OperandInputs.validateRowEdits(body, COMPOSITE_CURVE_ROWS.kinds);
  return 'error' in rows ? rows : { rows };
}
