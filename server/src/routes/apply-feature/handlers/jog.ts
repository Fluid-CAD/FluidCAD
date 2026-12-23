// POST /apply-feature, the jog create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  JOG_EXPORTS,
  JOG_ROWS,
  renderJogStatement,
  type JogEditOptions,
  type JogRow,
} from '../../../apply-feature-edit/index.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import { validateJog } from '../validate/jog.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The jog — `jog(line, offset)` — takes its line, one row holding one curve
// pick: a line of a sketch drawn on a wall, by its own statement (exported
// from the sketch by the transform, `s.geometries.l1`), a curve whole bound
// to its variable, or a straight edge of a body synthesized into a
// selector — then its offset, how the offset is measured, its angle, its
// flip, the side it keeps, whether the far side keeps its place, and its
// own radius and K-factor.
export async function handleJog(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateJog(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const { rows, ...options } = request;
  await createFromOperandRows<JogRow, JogEditOptions>(ctx, res, {
    feature: 'jog',
    kinds: JOG_ROWS.kinds,
    rows,
    differentFiles: 'the line comes from a different file',
    payload: picked => ({ ...picked, ...options }),
    statement: renderJogStatement,
    spec: jog => ({ jog }),
    stage: async (code, spec) => {
      const staged = await JOG_EXPORTS.prepare(code, spec);
      return 'error' in staged ? staged : { ...staged, payload: staged.spec.jog! };
    },
  });
}
