// POST /apply-feature, the fill create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  FILL_ROWS,
  FILL_EXPORTS,
  renderFillStatement,
  type FillEditOptions,
  type FillGuideRow,
  type FillRow,
} from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateFill } from '../validate/fill.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The fill — `fill(...boundary)` — takes its boundary, a row of curve picks
// (a sketch or a curve whole, bound to its variable, or edges of bodies
// synthesized together into selectors); how it meets the faces beside it;
// the faces to be continuous with, a row of surface picks written as
// `.adjacent(…)`; its guides, written as `.guides(…)` in pick order —
// curves as the boundary's, each edge a selector of its own, and vertices
// named by the point synthesis (a solid's corner as an edge's end, a
// sketch's vertex as its sketch point, exported from the sketch by the
// transform); and its operation, `.new()` for a fill kept apart from the
// surfaces whose rim it runs along.
export async function handleFill(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateFill(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  await createFromOperandRows<FillRow, FillEditOptions, FillGuideRow>(ctx, res, {
    feature: 'fill',
    kinds: FILL_ROWS.kinds,
    ordered: FILL_ROWS.ordered,
    rows: request.rows,
    differentFiles: 'the boundary, the adjacent faces and the guides come from different files',
    payload: rows => ({ ...rows, continuity: request.continuity, op: request.op }),
    statement: renderFillStatement,
    spec: fill => ({ fill }),
    stage: async (code, spec) => {
      const staged = await FILL_EXPORTS.prepare(code, spec);
      return 'error' in staged ? staged : { ...staged, payload: staged.spec.fill! };
    },
  });
}
