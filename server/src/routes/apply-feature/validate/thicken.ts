// thicken request validation.

import {
  SYMMETRIC,
  THICKEN_ROWS,
  THICKEN_THICKNESS,
  validEditOp,
  type ThickenRow,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import { validateScopeEdits, validateScopeLocs, type EditScopeTargetInput, type SketchLoc } from '../locations.ts';
import { OperandInputs, type RowEditInputs, type RowInputs } from '../operand-inputs.ts';

/** The operation a thicken's result takes: fused, cut out, or kept as a body of its own. */
type ThickenOp = 'add' | 'remove' | 'new';

/**
 * The thicken request: the picks of its surfaces row (surfaces whole by
 * their statements' call sites, faces of surfaces and solids), its
 * thickness — a number or an expression, its sign the side — whether it
 * goes half to each side, its operation, and the solids its `.scope(…)`
 * names (none for a body of its own).
 */
export type ThickenRequest = {
  rows: RowInputs<ThickenRow>;
  op: ThickenOp;
  thickness: ValueExpr;
  symmetric: boolean;
  scope: SketchLoc[];
};

/**
 * An edit of a thicken: the surfaces re-picked, the thickness, the
 * operation and `.symmetric()`, each absent keeping the statement's own;
 * the scope a full replacement list, absent keeping the statement's chain.
 */
export type ThickenEditRequest = {
  rows: RowEditInputs<ThickenRow>;
  op?: ThickenOp;
  thickness?: ValueExpr;
  symmetric?: boolean;
  scope?: EditScopeTargetInput[];
};

/** The option fields of a request body, as sent. */
type ThickenFields = { op?: unknown; thickness?: unknown; symmetric?: unknown } | null | undefined;

/** The refusal of an operation that is none of the three. */
const OP_SHAPE = 'op must be "add", "remove" or "new"';

export function validateThicken(body: unknown): ThickenRequest | { error: string } {
  const rows = OperandInputs.validateRows(body, THICKEN_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  const { op, thickness, symmetric } = (body as ThickenFields) ?? {};
  if (!validEditOp(op)) {
    return { error: OP_SHAPE };
  }
  const refusal = THICKEN_THICKNESS.error(thickness);
  if (refusal !== null) {
    return { error: refusal };
  }
  const half = SYMMETRIC.fromRequest(symmetric);
  if ('error' in half) {
    return half;
  }
  const scope = validateScopeLocs(body, op);
  if ('error' in scope) {
    return scope;
  }
  return { rows, op, thickness: thickness as ValueExpr, symmetric: half.value, scope: scope.scope };
}

/**
 * An edit's fields: the surfaces row absent or `{kind: "keep"}` to keep the
 * statement's own argument, else its new elements; the thickness, the
 * operation and `symmetric` absent or null to keep the statement's own,
 * else written in its place — a literal zero thickness refused in the
 * engine's words; the scope as every dialog that writes the chain sends it.
 */
export function validateThickenEdit(body: unknown): ThickenEditRequest | { error: string } {
  const rows = OperandInputs.validateRowEdits(body, THICKEN_ROWS.kinds);
  if ('error' in rows) {
    return rows;
  }
  const { op, thickness, symmetric } = (body as ThickenFields) ?? {};
  const edit: ThickenEditRequest = { rows };
  if (op !== undefined && op !== null) {
    if (!validEditOp(op)) {
      return { error: OP_SHAPE };
    }
    edit.op = op;
  }
  if (thickness !== undefined && thickness !== null) {
    const refusal = THICKEN_THICKNESS.error(thickness);
    if (refusal !== null) {
      return { error: refusal };
    }
    edit.thickness = thickness as ValueExpr;
  }
  const half = SYMMETRIC.editFromRequest(symmetric);
  if ('error' in half) {
    return half;
  }
  if (half.value !== undefined) {
    edit.symmetric = half.value;
  }
  const scope = validateScopeEdits(body);
  if ('error' in scope) {
    return scope;
  }
  if (scope.scope !== undefined) {
    edit.scope = scope.scope;
  }
  return edit;
}
