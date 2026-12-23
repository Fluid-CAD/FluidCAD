// POST /apply-feature, the split create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderSplitCutExpr,
  renderSplitStatement,
  renderSplitTargetExprs,
  SplitSeeds,
  type ApplyFeatureEditSpec,
  type OperandPick,
  type SplitEditOptions,
  type SplitPlaneSpec,
} from '../../../apply-feature-edit/index.ts';
import type { SketchLoc } from '../locations.ts';
import type { RowInputs, RowKinds } from '../operand-inputs.ts';
import { createFromOperandRows, type RowSynthesis } from '../operand-row-create.ts';
import { SplitCutInputs } from '../split-cut-inputs.ts';
import { SplitTargets } from '../split-targets.ts';
import { validateSplit, type SplitPlaneInput } from '../validate/split.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The rows a split resolves as operand rows: its cut when it is a surface or a curve, and the faces it divides. */
type SplitRow = 'cut' | 'targets';

// A split names its cut — a standard origin plane, an existing plane feature,
// a picked face synthesized into `plane(<selector>)`, or a sketched edge
// exported from its sketch as `s.geometries.l`; or a surface or a curve,
// whole by its variable or as the selector of faces or edges of one body —
// what it does, the dialog's tab — cut the solid statements it names (none
// for every solid in scope), or divide the surfaces and faces it names,
// synthesized together into the selectors the engine names them by — and
// the side it keeps, written `.keep(side)`.
// A split of every solid cuts the solids built before it in its scope, so
// with no target pinning a scope it lands at the end of the timeline's
// active part (a top-level split would build before the lazy part and see
// nothing); anything naming a statement lands after its producers.
// Every create runs as an operand-row tool's: its rows — a surface or curve
// cut, the faces divided — resolved first, then its solids and a plane cut,
// then a seed edge staged into its export for the preview.
export async function handleSplit(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const request = validateSplit(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const callees = await ctx.currentCallees();
  const statements = request.mode === 'face'
    ? request.targets.map(target => target.kind === 'statement' ? target : null)
    : request.targets;
  const refusal = SplitTargets.kindRefusal(request.mode, statements, loc => callees.product(loc));
  if (refusal) {
    res.status(422).json({ success: false, reason: refusal });
    return;
  }
  if (request.plane?.kind === 'sketchEdge' && !ctx.fluidCadServer.getCurrentCode()) {
    res.status(404).json({ success: false, reason: 'No rendered scene' });
    return;
  }
  // The rows the request holds, in argument order: a plane cut and solid
  // targets are no rows.
  const kinds = {
    ...(request.cut ? { cut: SplitCutInputs.kindOf(request.cut, callees) } : {}),
    ...(request.mode === 'face' ? { targets: 'surface' as const } : {}),
  } as RowKinds<SplitRow>;
  const rows = {
    ...(request.cut ? { cut: request.cut } : {}),
    ...(request.mode === 'face' ? { targets: request.targets } : {}),
  } as RowInputs<SplitRow>;
  await createFromOperandRows<SplitRow, SplitEditOptions>(ctx, res, {
    feature: 'split',
    kinds,
    rows,
    rowSynthesis: { targets: SplitTargets.SYNTHESIS },
    sites: [...(request.mode === 'solid' ? request.targets : []), ...planeSites(request.plane)],
    filePath: request.filePath,
    differentFiles: 'the split cut and the targets come from different files',
    payload: async (picks, synthesis): Promise<SplitEditOptions | null> => {
      const targets = request.mode === 'face'
        // A surface row comes to whole surfaces and face selectors alone.
        ? picks.targets as OperandPick[]
        : request.targets.map(loc => ({ producer: synthesis.merge(solidProducer(loc)) }));
      if (request.cut) {
        const cut = SplitCutInputs.one(picks.cut);
        if ('error' in cut) {
          synthesis.refuse(cut.error);
          return null;
        }
        return { cut, keep: request.keep, targets };
      }
      const plane = await planeCut(request.plane, synthesis);
      return plane && { plane, keep: request.keep, targets };
    },
    // A seed edge is named through its sketch's export, which the
    // transform authors first: the preview stages the same.
    stage: async (code, spec) => {
      const staged = await SplitSeeds.prepare(code, spec);
      return 'error' in staged ? staged : { ...staged, payload: staged.spec.split! };
    },
    statement: (so, parts, varFor) => renderSplitStatement(
      so, renderSplitCutExpr(so, parts, varFor), renderSplitTargetExprs(so.targets, parts, varFor),
    ),
    spec: split => ({ split }),
  });
}

/** A solid target statement as the producer the split binds it as: a feature statement holding solids. */
const solidProducer = (loc: SketchLoc): ApplyFeatureEditSpec['producers'][number] => ({
  line: loc.line, column: loc.column, featureType: 'feature', nameHint: 'f', bind: true,
});

/** The statements a plane cut names, for the same-file check: a plane feature, a seed edge's sketch and line. */
function planeSites(plane: SplitPlaneInput | undefined): SketchLoc[] {
  if (plane?.kind === 'plane') {
    return [plane.loc];
  }
  return plane?.kind === 'sketchEdge' ? [plane.sketch, plane.line] : [];
}

/**
 * A plane or sketched-edge cut as the spec carries it, through the
 * request's merger and synthesis: an origin plane as itself, a plane
 * feature and a seed edge's sketch bound, a picked face synthesized on its
 * own through the plane kind into the one selector `plane(…)` wraps. Null
 * once it has refused the request.
 */
async function planeCut(input: SplitPlaneInput, { merge, synthesize, imports, refuse }: RowSynthesis): Promise<SplitPlaneSpec | null> {
  if (input.kind === 'standard') {
    return { kind: 'standard', plane: input.plane };
  }
  if (input.kind === 'plane') {
    return {
      kind: 'plane',
      producer: merge({ line: input.loc.line, column: input.loc.column, featureType: 'plane', nameHint: 'p', bind: true }),
    };
  }
  if (input.kind === 'sketchEdge') {
    return {
      kind: 'sketchEdge',
      producer: merge({ line: input.sketch.line, column: input.sketch.column, featureType: 'sketch', nameHint: 's', bind: true }),
      target: { line: input.line.line },
    };
  }
  const parts = await synthesize([input.pick], 'plane');
  if (!parts) {
    return null;
  }
  // The plane argument is ONE SceneObject — a multi-part selection has no
  // single-expression rendering.
  if (parts.length !== 1) {
    refuse('the split plane must be a single face selection');
    return null;
  }
  imports.add('plane');
  return { kind: 'selector', part: parts[0] };
}
