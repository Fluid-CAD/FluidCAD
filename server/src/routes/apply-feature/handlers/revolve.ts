// POST /apply-feature, the revolve create branch.

import type { Request, Response } from 'express';
import {
  renderCreatedRevolve,
  renderRevolveAxisExpr,
  type ApplyFeatureEditSpec,
  SurfaceProfiles,
  type ProfilePick,
  type RevolveEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { RegionDeclarations } from '../../../apply-feature-edit/region-declarations.ts';
import { CurveProfile } from '../curve-profile.ts';
import { scopeCrossFileError } from '../locations.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer, mergeScopeProducers } from '../synthesis.ts';
import { validateRevolve } from '../validate/revolve.ts';
import { AxisInputs } from '../axis-inputs.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// Revolve composes a profile around an axis — a standard world axis, an
// existing axis statement bound to a variable, a connector (its Z axis), or
// a picked edge synthesized into `axis(<selector>)`. The profile is a sketch
// statement, or, for a surface, curves: a curve bound by its statement or
// picked edges synthesized into their one selector, through the curve
// operand layer.
export async function handleRevolve(ctx: ApplyFeatureRequestContext, req: Request, res: Response): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateRevolve(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const sketchProfile = request.profile.mode === 'curves' ? null : request.profile;
  try {
    const code = fluidCadServer.getCurrentCode();
    // A sketch profile stays producers[0] — the transform's revolve
    // contract; the axis producer / selector producers follow it, merged by
    // call site.
    const merger = makeProducerMerger();
    const { producers, merge: mergeProducer } = merger;
    if (sketchProfile) {
      mergeProducer({
        line: sketchProfile.line,
        column: sketchProfile.column,
        featureType: 'sketch',
        nameHint: 's',
        bind: sketchProfile.mode === 'bound',
      });
    }
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    // A sketch profile names the file up front, and so do a curve picked
    // whole and an axis statement; picked edges' comes from the statements
    // their selector reads.
    const synthesis = makeSelectorSynthesizer({
      res, fluidCadServer, code, parts, imports, mergeProducer,
      filePath: sketchProfile?.filePath
        ?? (request.profile.mode === 'curves' ? CurveProfile.statements(request.profile.picks)[0]?.filePath : undefined)
        ?? AxisInputs.fileOf(request.axis),
      callees: ctx.currentCallees,
    });

    // The axis first: a picked one is the first selector part.
    let axis: RevolveEditOptions['axis'];
    let axisArgs: string | null = null;
    let alternatives: string[] | undefined;
    if (request.axis.kind === 'edge') {
      const folded = await synthesis.synthesize([request.axis.pick], 'revolve', {
        // The axis argument is ONE SceneObject — a multi-part selection has
        // no single-expression rendering.
        multi: 'the revolve axis must be a single edge selection',
        crossFile: sketchProfile
          ? 'the axis edge and the profile sketch come from different files'
          : 'the axis edge and the profile come from different files',
      });
      if (!folded) {
        return;
      }
      imports.add('axis');
      axisArgs = folded.args;
      alternatives = folded.alternatives;
      axis = { kind: 'selector' };
    } else {
      axis = AxisInputs.bind(request.axis, mergeProducer);
    }
    let profilePicks: ProfilePick[] | undefined;
    if (request.profile.mode === 'curves') {
      const picks = await CurveProfile.resolveCreated(request.profile.picks, merger, synthesis);
      if (picks === null) {
        return;
      }
      profilePicks = picks;
    }
    const filePath = synthesis.filePath();
    if (filePath === null) {
      res.status(422).json({ success: false, reason: 'the revolve has no profile' });
      return;
    }
    const crossFile = scopeCrossFileError(request.scope, filePath);
    if (crossFile) {
      res.status(422).json({ success: false, reason: crossFile });
      return;
    }

    const scope = mergeScopeProducers(producers, request.scope);
    const options: RevolveEditOptions = {
      op: request.op,
      angle: request.angle,
      symmetric: request.symmetric,
      thin: request.thin,
      ...(request.surface ? { surface: true } : {}),
      profile: sketchProfile ? (sketchProfile.mode === 'bound' ? 'bound' : 'implicit') : 'curves',
      ...(profilePicks !== undefined ? { profilePicks } : {}),
      axis,
      scope,
      // Curves enclose no region to declare.
      ...(sketchProfile
        ? {
          regionPicks: request.regions,
          regionSketch: { line: sketchProfile.line, column: sketchProfile.column },
          // The preview shows the names the transform will write.
          regions: await RegionDeclarations.planNames(code, sketchProfile.line, request.regions),
        }
        : {}),
    };

    const activePart = activePartFor(filePath);
    const spec: ApplyFeatureEditSpec = {
      feature: 'revolve',
      revolve: options,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview: the sketch entities of the profile are exported the
    // way the transform will export them, then the producers are named by
    // the same resolution it runs (reused consts, collision-suffixed hints)
    // in one pass, so collision suffixes stay consistent across every input.
    const staged = code ? await SurfaceProfiles.prepare(code, spec) : { code, spec };
    if ('error' in staged) {
      res.status(422).json({ success: false, reason: staged.error });
      return;
    }
    const producerVars = await allocateProducerVars(staged.spec.producers, staged.code, await ctx.currentCallees());
    const varFor = (i: number) => producerVars[i] ?? null;
    const statement = renderCreatedRevolve(
      staged.spec.revolve!, staged.spec.parts, varFor, scope.map(index => producerVars[index] ?? 'f'),
      axisArgs !== null ? `axis(${axisArgs})` : renderRevolveAxisExpr(axis, staged.spec.parts, varFor),
    );
    if (preview === true) {
      res.json({ success: true, preview: statement, args: axisArgs ?? undefined, alternatives });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
