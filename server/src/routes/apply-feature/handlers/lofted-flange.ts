// POST /apply-feature, the lofted flange create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedLoftedFlange,
  renderSheetMetalRulesStatement,
  StatedRules,
  type ApplyFeatureEditSpec,
  type LoftedFlangeEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { allocateProducerVars, makeProducerMerger } from '../synthesis.ts';
import { validateLoftedFlange } from '../validate/lofted-flange.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusal of two profiles drawn in different files. */
const PROFILES_CROSS_FILE = 'the two profile sketches of the lofted flange come from different files';

// The lofted flange — `loftedFlange(a, b)` — takes its two profile sketches
// by call site, both bound (producers[0] and producers[1]; the transform
// re-verifies each line holds a sketch() call). In a part that states no
// rules the request carries a thickness and the transform states the rules
// with it, in the one edit, as a tab's.
export async function handleLoftedFlange(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateLoftedFlange(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const { profile, second, rules, ...options } = request;
  if (normalizePath(profile.filePath) !== normalizePath(second.filePath)) {
    res.status(422).json({ success: false, reason: PROFILES_CROSS_FILE });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const { producers, merge: mergeProducer } = makeProducerMerger();
    for (const sketch of [profile, second]) {
      mergeProducer({ line: sketch.line, column: sketch.column, featureType: 'sketch', nameHint: 's', bind: true });
    }
    const filePath = profile.filePath;
    const loftedFlange: LoftedFlangeEditOptions = { ...options, ...(rules ? { rules } : {}) };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'lofted-flange',
      loftedFlange,
      filePath,
      producers,
      parts: [],
      imports: [],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedLoftedFlange(loftedFlange, i => names[i] ?? null);
    // Whether the rules are written is the transform's to say: it knows
    // the part the statement lands in. A dry run of the edit answers for the preview.
    const shown = rules && code && await writesRules(ctx, code, spec)
      ? `${renderSheetMetalRulesStatement(rules)}\n${statement}`
      : statement;
    if (preview === true) {
      res.json({ success: true, preview: shown });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: shown });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}

/** Whether applying `spec` to `code` states rules the file did not hold. A refused edit states none: the apply says why. */
async function writesRules(ctx: ApplyFeatureRequestContext, code: string, spec: ApplyFeatureEditSpec): Promise<boolean> {
  const applied = await ctx.applyEdit(code, spec);
  return !applied.error && await StatedRules.count(applied.newCode) > await StatedRules.count(code);
}
