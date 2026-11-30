// offset surface request validation.

import {
  OFFSET_SURFACE_DISTANCE,
  OFFSET_SURFACE_ROWS,
  type OffsetSurfaceRow,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';

/**
 * The offset surface request: its distance — a number or an expression, its
 * sign the side, zero a copy — and the picks of its faces row (surfaces
 * whole by their statements' call sites, faces of bodies).
 */
export type OffsetSurfaceRequest = {
  rows: RowInputs<OffsetSurfaceRow>;
  distance: ValueExpr;
};

/** An edit of an offset surface: the faces re-picked, and the distance; each absent keeps the statement's own. */
export type OffsetSurfaceEditRequest = {
  rows: RowEditInputs<OffsetSurfaceRow>;
  distance?: ValueExpr;
};

/** The distance field of a request body, as sent. */
type DistanceField = { distance?: unknown } | null | undefined;

export function validateOffsetSurface(body: unknown): OffsetSurfaceRequest | { error: string } {
  const rows = OperandInputs.validateRows(body, OFFSET_SURFACE_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  const distance = (body as DistanceField)?.distance;
  const refusal = OFFSET_SURFACE_DISTANCE.error(distance);
  return refusal !== null ? { error: refusal } : { rows, distance: distance as ValueExpr };
}

/**
 * An edit's faces and distance: the faces absent or `{kind: "keep"}` to keep
 * the statement's own arguments — none stays none — else the whole new
 * list; the distance absent or null to keep the statement's own, else
 * written in its place, zero too.
 */
export function validateOffsetSurfaceEdit(body: unknown): OffsetSurfaceEditRequest | { error: string } {
  const rows = OperandInputs.validateRowEdits(body, OFFSET_SURFACE_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  const distance = (body as DistanceField)?.distance;
  if (distance === undefined || distance === null) {
    return { rows };
  }
  const refusal = OFFSET_SURFACE_DISTANCE.error(distance);
  return refusal !== null ? { error: refusal } : { rows, distance: distance as ValueExpr };
}
