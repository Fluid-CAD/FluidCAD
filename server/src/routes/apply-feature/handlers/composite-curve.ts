// POST /apply-feature, the composite curve create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  COMPOSITE_CURVE_FEATURE,
  COMPOSITE_CURVE_ROWS,
  renderCompositeCurveStatement,
} from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateCompositeCurve } from '../validate/composite-curve.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The composite curve — `curve(...parts)` — takes one ordered row of curve
// picks: a sketch or a curve whole, bound to its variable, or an edge of a
// body, each edge synthesized on its own into its own selector, since every
// pick is an argument of its own and the curve is walked in pick order. It
// has no options.
export async function handleCompositeCurve(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateCompositeCurve(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  await createFromOperandRows(ctx, res, {
    feature: COMPOSITE_CURVE_FEATURE,
    kinds: COMPOSITE_CURVE_ROWS.kinds,
    ordered: COMPOSITE_CURVE_ROWS.ordered,
    rows: request.rows,
    differentFiles: 'the pieces come from different files',
    payload: rows => rows,
    statement: renderCompositeCurveStatement,
    spec: compositeCurve => ({ compositeCurve }),
  });
}
