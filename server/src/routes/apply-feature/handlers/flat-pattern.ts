// POST /apply-feature, the flat pattern create branch.

import type { Request, Response } from 'express';
import {
  renderFlatPatternStatement,
  type ApplyFeatureEditSpec,
  type FlatPatternEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer } from '../synthesis.ts';
import { validateFlatPattern } from '../validate/flat-pattern.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusals of the picked face. */
const FLAT_PATTERN_PICKS = {
  multi: 'the flat pattern takes one face: the face of a wall that lies on the bench',
  crossFile: 'the picked face comes from a different file',
} as const;

// The flat pattern — `flatPattern(face)` — takes the face of a wall picked
// in the model, synthesized on its own as a plane's base is: that wall stays
// fixed, that face on the bench. Its producer pins the part, so the
// statement lands at the end of the part's body; one it replaces is removed
// in the same edit.
export async function handleFlatPattern(ctx: ApplyFeatureRequestContext, req: Request, res: Response): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateFlatPattern(req.body);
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
    const face = await synthesize([request.face], 'plane', FLAT_PATTERN_PICKS);
    if (!face) {
      return;
    }
    const filePath = statementFile()!;
    const flatPattern: FlatPatternEditOptions = { replace: request.replace };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'flat-pattern',
      flatPattern,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderFlatPatternStatement(parts, i => names[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
