// POST /apply-feature, the contour flange create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedContourFlange,
  renderSheetMetalRulesStatement,
  StatedRules,
  type ApplyFeatureEditSpec,
  type ContourFlangeEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import { FLANGE_PICKS, FlangePicks } from '../flange-picks.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer } from '../synthesis.ts';
import { validateContourFlange } from '../validate/contour-flange.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusal of edges picked in another file than the profile sketch. */
const EDGES_CROSS_FILE = 'the contour flange edges and its profile sketch come from different files';

// The contour flange — `contourFlange(profile[, edges])` — takes its
// profile sketch by call site, bound (producers[0]; the transform
// re-verifies the line holds a sketch() call), and along edges the picked
// edges of a wall, synthesized together as a flange's are. Starting a part
// in a part that states no rules, the request carries a thickness and the
// transform states the rules with it, in the one edit, as a tab's.
export async function handleContourFlange(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateContourFlange(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const { producers, merge: mergeProducer } = makeProducerMerger();
    mergeProducer({
      line: request.profile.line, column: request.profile.column,
      featureType: 'sketch', nameHint: 's', bind: true,
    });
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    const { profile, edges: picked, rules, ...options } = request;
    let edges: number[] = [];
    if (picked.length > 0) {
      const { synthesize, filePath: statementFile } = makeSelectorSynthesizer({
        res, fluidCadServer, code, filePath: null, mergeProducer, parts, imports, callees: ctx.currentCallees,
      });
      const synthesized = await synthesize(picked, FlangePicks.EDGES, FLANGE_PICKS.edges);
      if (!synthesized) {
        return;
      }
      if (normalizePath(statementFile()!) !== normalizePath(profile.filePath)) {
        res.status(422).json({ success: false, reason: EDGES_CROSS_FILE });
        return;
      }
      edges = synthesized.parts;
    }
    const filePath = profile.filePath;
    const contourFlange: ContourFlangeEditOptions = { ...options, edges, ...(rules ? { rules } : {}) };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'contour-flange',
      contourFlange,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedContourFlange(contourFlange, parts, i => names[i] ?? null);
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
