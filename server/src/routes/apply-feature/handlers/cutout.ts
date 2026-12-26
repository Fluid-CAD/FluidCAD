// POST /apply-feature, the cut-out create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedCutout,
  type ApplyFeatureEditSpec,
  type CutoutEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { scopeCrossFileError } from '../locations.ts';
import { allocateProducerVars, makeProducerMerger, mergeScopeProducers } from '../synthesis.ts';
import { validateCutout } from '../validate/cutout.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The cut-out — `cutout(profile)` — takes its profile sketch by call site,
// bound (producers[0]; the transform re-verifies the line holds a sketch()
// call), the solids its removal is scoped to after it, and its chained
// options. It only removes, and its rules are the part's.
export async function handleCutout(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateCutout(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const filePath = request.profile.filePath;
  const crossFile = scopeCrossFileError(request.scope, filePath);
  if (crossFile) {
    res.status(422).json({ success: false, reason: crossFile });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const { producers, merge: mergeProducer } = makeProducerMerger();
    mergeProducer({
      line: request.profile.line, column: request.profile.column,
      featureType: 'sketch', nameHint: 's', bind: true,
    });
    const scope = mergeScopeProducers(producers, request.scope, mergeProducer);
    const cutout: CutoutEditOptions = { extent: request.extent, through: request.through, scope };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'cutout',
      cutout,
      filePath,
      producers,
      parts: [],
      imports: [],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedCutout(cutout, i => names[i] ?? null, scope.map(index => names[index] ?? 'f'));
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
