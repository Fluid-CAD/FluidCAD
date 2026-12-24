// POST /apply-feature, the offset surface create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import { OFFSET_SURFACE_ROWS, renderOffsetSurfaceStatement } from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateOffsetSurface } from '../validate/offset-surface.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The offset surface — `offset(distance, ...faces)` outside a sketch —
// takes its distance and a row of surface picks (a surface whole, bound to
// its variable, or faces of bodies synthesized together into selectors),
// each written as an argument of its own. It has no other option.
export async function handleOffsetSurface(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateOffsetSurface(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  await createFromOperandRows(ctx, res, {
    feature: 'offset-surface',
    kinds: OFFSET_SURFACE_ROWS.kinds,
    rows: request.rows,
    differentFiles: 'the faces come from different files',
    payload: rows => ({ ...rows, distance: request.distance }),
    statement: renderOffsetSurfaceStatement,
    spec: offsetSurface => ({ offsetSurface }),
  });
}
