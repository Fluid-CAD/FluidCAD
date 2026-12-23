// POST /apply-feature, the hem create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedHem,
  type ApplyFeatureEditSpec,
  type HemEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { FLANGE_PICKS, FlangePicks } from '../flange-picks.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer } from '../synthesis.ts';
import { validateHem } from '../validate/hem.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The hem — `hem(length, edges)`, or `hem(edges)` for a roll — takes the
// picked edges of a wall, or narrow faces of one, synthesized together as a
// flange's into the selectors that name them (a whole outline into its
// accessor), and its chained options. The statement lands in the file of
// the edges' producers, where a flange's would.
export async function handleHem(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateHem(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const { producers, merge: mergeProducer } = makeProducerMerger();
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    const { synthesize, filePath: statementFile } = makeSelectorSynthesizer({
      res, fluidCadServer, code, filePath: null, mergeProducer, parts, imports, callees: ctx.currentCallees,
    });
    const { edges: picked, ...options } = request;
    const edges = await synthesize(picked, FlangePicks.EDGES, FLANGE_PICKS.edges);
    if (!edges) {
      return;
    }
    const filePath = statementFile()!;

    const hem: HemEditOptions = { ...options, edges: edges.parts };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'hem',
      hem,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedHem(hem, parts, i => names[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
