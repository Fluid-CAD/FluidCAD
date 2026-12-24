// POST /apply-feature, the unbend and rebend create branches.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedRebend,
  renderCreatedUnbend,
  type ApplyFeatureEditSpec,
  type RebendEditOptions,
  type UnbendEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { FlangePicks } from '../flange-picks.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer } from '../synthesis.ts';
import { validateRebend, validateUnbend } from '../validate/unbend.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusals of an unbend's picks: faces in another file than the statement's. */
export const UNBEND_PICKS = {
  bends: {
    crossFile: 'the bends and the fixed face come from different files',
    repicked: 'the re-picked bends live in a different file than the edited statement',
  },
  fixed: {
    multi: 'the fixed face must be a single face of a wall',
    crossFile: 'the fixed face and the bends come from different files',
    repicked: 'a re-picked fixed face lives in a different file than the edited statement',
  },
} as const;

/**
 * How an unbend's picks become its statement's arguments: the bends' faces
 * synthesized together as a flange's edges are — named by index on the
 * statement that made them (`f.bendFaces(0)`), a whole group by its
 * accessor — and the fixed face on its own, as a plane's base is.
 */
export const UnbendPicks = {
  BENDS: FlangePicks.EDGES,
  FIXED: FlangePicks.TARGET,
} as const;

// The unbend — `unbend()` for every bend of the part, `unbend(<bends>)`
// for the bends whose faces were picked — with `.fixed(<face>)` when a face
// stays in place. With picks the statement lands in their file, at the end
// of the scope they pin; with none, at the end of the active part of the
// file on show.
export async function handleUnbend(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateUnbend(req.body);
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
    let bends: number[] = [];
    if (request.bends !== 'all') {
      const folded = await synthesize(request.bends, UnbendPicks.BENDS, UNBEND_PICKS.bends);
      if (!folded) {
        return;
      }
      bends = folded.parts;
    }
    let fixed: number | null = null;
    if (request.fixed) {
      const folded = await synthesize([request.fixed], UnbendPicks.FIXED, UNBEND_PICKS.fixed);
      if (!folded) {
        return;
      }
      fixed = folded.parts[0];
    }
    const filePath = statementFile() ?? fluidCadServer.getCurrentFileName();
    if (!filePath) {
      res.status(404).json({ success: false, reason: 'No rendered scene' });
      return;
    }
    const unbend: UnbendEditOptions = { bends, fixed };
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'unbend',
      unbend,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview names: the same allocation walk the transform runs.
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedUnbend(unbend, parts, i => names[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}

// The rebend — `rebend(<unbend>)` — folds back the unbend the dialog
// names by call site, bound to its variable (`const ub = unbend()` when the
// unbend has none), so the pair stays written out. It lands after the
// unbend, at the end of the scope that statement pins.
export async function handleRebend(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateRebend(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    const { producers, merge: mergeProducer } = makeProducerMerger();
    const loc = request.unbend;
    const rebend: RebendEditOptions = {
      unbend: mergeProducer({ line: loc.line, column: loc.column, featureType: 'unbend', nameHint: 'ub', bind: true }),
    };
    const filePath = loc.filePath;
    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'rebend',
      rebend,
      filePath,
      producers,
      parts: [],
      imports: [],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    const names = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedRebend(rebend, i => names[i]);
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
