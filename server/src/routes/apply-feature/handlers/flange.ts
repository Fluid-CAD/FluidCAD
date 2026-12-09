// POST /apply-feature, the flange create branch.

import type { Request, Response } from 'express';
import {
  renderCreatedFlange,
  type ApplyFeatureEditSpec,
  type FlangeEditOptions,
  type RepeatPlaneSpec,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { FLANGE_PICKS, FlangePicks } from '../flange-picks.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer } from '../synthesis.ts';
import { validateFlange } from '../validate/flange.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// The flange — `flange(length, edge)` — takes one picked edge of a wall, or
// a narrow face of one, synthesized into the selector that names it; its
// wall ends at a length or on a target — an origin plane, a plane statement
// bound to its variable, or a picked face synthesized on its own. The
// statement lands in the file of the edge's producer.
export async function handleFlange(ctx: ApplyFeatureRequestContext, req: Request, res: Response): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateFlange(req.body);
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
    const { edge: picked, upTo: target, ...options } = request;
    const edge = await synthesize([picked], FlangePicks.SYNTHESIS, FLANGE_PICKS.edge);
    if (!edge) {
      return;
    }
    const filePath = statementFile()!;

    let upTo: RepeatPlaneSpec | null = null;
    if (target?.kind === 'standard') {
      upTo = { kind: 'standard', plane: target.plane };
    } else if (target?.kind === 'plane') {
      if (normalizePath(target.loc.filePath) !== normalizePath(filePath)) {
        res.status(422).json({ success: false, reason: FLANGE_PICKS.target.crossFile });
        return;
      }
      upTo = { kind: 'plane', producer: FlangePicks.planeProducer(target.loc, mergeProducer) };
    } else if (target) {
      const face = await synthesize([target.pick], FlangePicks.SYNTHESIS, FLANGE_PICKS.target);
      if (!face) {
        return;
      }
      upTo = { kind: 'selector', part: face.parts[0] };
    }

    const flange: FlangeEditOptions = { ...options, edge: edge.parts[0], upTo };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'flange',
      flange,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedFlange(flange, parts, i => names[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
