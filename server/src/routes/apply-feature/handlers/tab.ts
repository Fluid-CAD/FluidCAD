// POST /apply-feature, the tab create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedTab,
  renderSheetMetalRulesStatement,
  StatedRules,
  type ApplyFeatureEditSpec,
  type TabEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { RegionDeclarations } from '../../../apply-feature-edit/region-declarations.ts';
import { scopeCrossFileError } from '../locations.ts';
import { allocateProducerVars, makeProducerMerger, mergeScopeProducers } from '../synthesis.ts';
import { validateTab } from '../validate/tab.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// A tab's profile is a sketch statement, never a pick — the transform
// re-verifies that the line holds a sketch() call. Its thickness is the
// rules': a request made while the part states none carries one, and the
// transform states the rules with the tab, in the one edit.
export async function handleTab(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateTab(req.body);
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
    // The profile sketch stays producers[0] — the transform's tab
    // contract; the scope solids' producers follow it.
    const { producers, merge: mergeProducer } = makeProducerMerger();
    mergeProducer({
      line: request.profile.line, column: request.profile.column,
      featureType: 'sketch', nameHint: 's', bind: request.profile.mode === 'bound',
    });
    const scope = mergeScopeProducers(producers, request.scope, mergeProducer);
    const options: TabEditOptions = {
      op: request.op,
      side: request.side,
      profile: request.profile.mode === 'bound' ? 'bound' : 'implicit',
      scope,
      regionPicks: request.regions,
      regionSketch: { line: request.profile.line, column: request.profile.column },
      // The preview shows the names the transform will write.
      regions: await RegionDeclarations.planNames(code, request.profile.line, request.regions),
      ...(request.rules ? { rules: request.rules } : {}),
    };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'tab',
      tab: options,
      filePath,
      producers,
      parts: [],
      imports: [],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same resolution the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const tab = renderCreatedTab(options, i => names[i] ?? null, scope.map(index => names[index] ?? 'f'));
    // Whether the rules are written is the transform's to say: it knows
    // the part the tab lands in. A dry run of the edit answers for the preview.
    const statement = request.rules && code && await writesRules(ctx, code, spec)
      ? `${renderSheetMetalRulesStatement(request.rules)}\n${tab}`
      : tab;
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}

/** Whether applying `spec` to `code` states rules the file did not hold. A refused edit states none: the apply says why. */
async function writesRules(ctx: ApplyFeatureRequestContext, code: string, spec: ApplyFeatureEditSpec): Promise<boolean> {
  const applied = await ctx.applyEdit(code, spec);
  return !applied.error && await StatedRules.count(applied.newCode) > await StatedRules.count(code);
}
