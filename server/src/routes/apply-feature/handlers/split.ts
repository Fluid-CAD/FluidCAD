// POST /apply-feature, the split create branch.

import type { Request, Response } from 'express';
import {
  renderSplitCutExpr,
  renderSplitStatement,
  SplitSeeds,
  type ApplyFeatureEditSpec,
  type SplitEditOptions,
  type SplitPlaneSpec,
} from '../../../apply-feature-edit/index.ts';
import type { SketchLoc } from '../locations.ts';
import type { OperandInput } from '../operand-inputs.ts';
import { createFromOperandRows } from '../operand-row-create.ts';
import type { Pick } from '../picks.ts';
import { SplitCutInputs } from '../split-cut-inputs.ts';
import { allocateProducerVars, makePickSynthesizer, makeProducerMerger } from '../synthesis.ts';
import { validateSplit, type SplitPlaneInput, type SplitRequest } from '../validate/split.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// A split names its cut — a standard origin plane, an existing plane feature,
// a picked face synthesized into `plane(<selector>)`, or a sketched edge
// exported from its sketch as `s.geometries.l`; or a surface or a curve,
// whole by its variable or as the selector of faces or edges of one body —
// plus the solids and surfaces it parts (none for every solid in scope) and
// the side it keeps.
// A split of every solid cuts the solids built before it in its scope, so
// with no target pinning a scope it lands at the end of the timeline's
// active part (a top-level split would build before the lazy part and see
// nothing); anything naming a statement lands after its producers.
export async function handleSplit(ctx: ApplyFeatureRequestContext, req: Request, res: Response): Promise<void> {
  const request = validateSplit(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  if (request.cut) {
    await createWithOperandCut(ctx, res, request, request.cut);
  } else {
    await createWithPlaneCut(ctx, res, request, request.plane);
  }
}

/** A target statement as the producer the split binds it as: a feature statement holding solids or surfaces. */
const targetProducer = (loc: SketchLoc): ApplyFeatureEditSpec['producers'][number] => ({
  line: loc.line, column: loc.column, featureType: 'feature', nameHint: 'f', bind: true,
});

/**
 * A split whose cut is a surface or a curve: its cut row resolved as an
 * operand row is — whole by its statement, its faces or edges synthesized
 * together under the split kind — to the one pick the cut argument is,
 * then the targets bound after it.
 */
async function createWithOperandCut(
  ctx: ApplyFeatureRequestContext,
  res: Response,
  request: SplitRequest,
  cut: OperandInput[],
): Promise<void> {
  await createFromOperandRows(ctx, res, {
    feature: 'split',
    kinds: { cut: SplitCutInputs.kindOf(cut, await ctx.currentCallees()) },
    rows: { cut },
    sites: request.targets,
    differentFiles: 'the split cut and the targets come from different files',
    payload: (rows, { merge, refuse }): SplitEditOptions | null => {
      const pick = SplitCutInputs.one(rows.cut);
      if ('error' in pick) {
        refuse(pick.error);
        return null;
      }
      return { cut: pick, keep: request.keep, targets: request.targets.map(loc => ({ producer: merge(targetProducer(loc)) })) };
    },
    statement: (so, parts, varFor) => renderSplitStatement(
      so, renderSplitCutExpr(so, parts, varFor), so.targets.map(t => varFor(t.producer) ?? 'f'),
    ),
    spec: split => ({ split }),
  });
}

/** A split whose cut is a plane or a sketched edge. */
async function createWithPlaneCut(
  ctx: ApplyFeatureRequestContext,
  res: Response,
  request: SplitRequest,
  input: SplitPlaneInput,
): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  try {
    const code = fluidCadServer.getCurrentCode();
    const filePath = request.filePath;
    const { producers, merge: mergeProducer } = makeProducerMerger();
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();

    const targets: SplitEditOptions['targets'] = request.targets.map(loc => ({ producer: mergeProducer(targetProducer(loc)) }));

    const synthesizePick = makePickSynthesizer({
      res, fluidCadServer, code, filePath, mergeProducer, parts, imports, callees: ctx.currentCallees,
    });
    const synthesizeFace = (pick: Pick): Promise<number | null> =>
      synthesizePick(pick, 'plane', {
        multi: 'the split plane must be a single face selection',
        crossFile: 'the split face and the targets come from different files',
      });

    let plane: SplitPlaneSpec;
    // The preview's rendering of the cut: the staged seed's expression is
    // only known after a dry run of the export.
    let previewPlaneExpr: string | null = null;
    if (input.kind === 'standard') {
      plane = { kind: 'standard', plane: input.plane };
    } else if (input.kind === 'plane') {
      plane = {
        kind: 'plane',
        producer: mergeProducer({
          line: input.loc.line, column: input.loc.column,
          featureType: 'plane', nameHint: 'p', bind: true,
        }),
      };
    } else if (input.kind === 'face') {
      const part = await synthesizeFace(input.pick);
      if (part === null) {
        return;
      }
      plane = { kind: 'selector', part };
    } else {
      plane = {
        kind: 'sketchEdge',
        producer: mergeProducer({
          line: input.sketch.line, column: input.sketch.column,
          featureType: 'sketch', nameHint: 's', bind: true,
        }),
        target: { line: input.line.line },
      };
      if (!code) {
        res.status(404).json({ success: false, reason: 'No rendered scene' });
        return;
      }
      const expression = await SplitSeeds.previewExpression(
        code, filePath, { line: input.sketch.line, column: input.sketch.column }, { line: input.line.line },
      );
      if (typeof expression !== 'string') {
        res.status(422).json({ success: false, reason: expression.error });
        return;
      }
      previewPlaneExpr = expression;
    }

    const options: SplitEditOptions = { plane, keep: request.keep, targets };
    // Truthful preview: the same allocation walk the transform runs.
    const producerVars = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const varFor = (i: number): string | null => producerVars[i];
    const statement = renderSplitStatement(
      options,
      previewPlaneExpr ?? renderSplitCutExpr(options, parts, varFor),
      targets.map(t => producerVars[t.producer] ?? 'f'),
    );
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    const activePart = activePartFor(filePath);
    await dispatcher.dispatch(res, {
      feature: 'split',
      split: options,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    }, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
