// POST /apply-feature, the thicken create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import { renderThickenStatement, THICKEN_ROWS } from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateThicken } from '../validate/thicken.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The thicken — `thicken(thickness, surfaces)` — takes its thickness and a
// row of surface picks (a surface whole, bound to its variable, or faces of
// surfaces and solids synthesized together into selectors), then
// `.symmetric()`, its operation and the solids its `.scope(…)` names.
export async function handleThicken(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateThicken(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  await createFromOperandRows(ctx, res, {
    feature: 'thicken',
    kinds: THICKEN_ROWS.kinds,
    rows: request.rows,
    scope: request.scope,
    differentFiles: 'the surfaces come from different files',
    payload: (rows, { scope }) => ({
      ...rows,
      op: request.op,
      thickness: request.thickness,
      symmetric: request.symmetric,
      ...(scope.length > 0 ? { scope } : {}),
    }),
    statement: renderThickenStatement,
    spec: thicken => ({ thicken }),
  });
}
