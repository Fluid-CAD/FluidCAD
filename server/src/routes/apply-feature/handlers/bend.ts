// POST /apply-feature, the bend create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  BEND_EXPORTS,
  BEND_ROWS,
  renderBendStatement,
  type BendEditOptions,
  type BendRow,
} from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateBend } from '../validate/bend.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The bend — `bend(lines)` — takes its lines, one row of curve picks: a
// line of a sketch drawn on a wall, by its own statement (exported from the
// sketch by the transform, `s.geometries.l1`), a curve whole bound to its
// variable, or straight edges of a body synthesized together into a
// selector — one bare, several as a list — then its angle, its flip, the
// side it keeps, where its strip lies on the line, and its own radius and
// K-factor.
export async function handleBend(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateBend(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const { rows, ...options } = request;
  await createFromOperandRows<BendRow, BendEditOptions>(ctx, res, {
    feature: 'bend',
    kinds: BEND_ROWS.kinds,
    rows,
    differentFiles: 'the lines come from different files',
    payload: picked => ({ ...picked, ...options }),
    statement: renderBendStatement,
    spec: bend => ({ bend }),
    stage: async (code, spec) => {
      const staged = await BEND_EXPORTS.prepare(code, spec);
      return 'error' in staged ? staged : { ...staged, payload: staged.spec.bend! };
    },
  });
}
