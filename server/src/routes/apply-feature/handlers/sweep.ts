// POST /apply-feature, the sweep create branch.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  renderCreatedSweep,
  type ApplyFeatureEditSpec,
  type ProfilePick,
  type SweepEditOptions,
} from '../../../apply-feature-edit/index.ts';
import { RegionDeclarations } from '../../../apply-feature-edit/region-declarations.ts';
import { CurveProfile } from '../curve-profile.ts';
import { scopeCrossFileError } from '../locations.ts';
import { makeProducerMerger, makeSelectorSynthesizer, mergeScopeProducers } from '../synthesis.ts';
import { validateSweep } from '../validate/sweep.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// Sweep composes a profile with a path — a wire statement bound to a
// variable, or edge picks synthesized into a selector. The profile is a
// sketch statement, or, for a surface, curves: sketches and curves bound by
// their statements, entities of a sketch, and picked edges synthesized into
// their selectors, through the curve operand layer.
export async function handleSweep(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateSweep(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const sketchProfile = request.profile.mode === 'curves' ? null : request.profile;
  // A scope goes with a solid alone, whose profile is a sketch.
  const crossFile = sketchProfile ? scopeCrossFileError(request.scope, sketchProfile.filePath) : null;
  if (crossFile) {
    res.status(422).json({ success: false, reason: crossFile });
    return;
  }
  try {
    const code = fluidCadServer.getCurrentCode();
    // The path's producers lead the list, merged by call site with the
    // profile's and the scope's.
    const merger = makeProducerMerger();
    const { producers, merge: mergeProducer } = merger;
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    // A sketch profile names the file up front, and so do a curve picked
    // whole and a path statement; picked edges' comes from the statements
    // their selector reads.
    const synthesis = makeSelectorSynthesizer({
      res, fluidCadServer, code, parts, imports, mergeProducer,
      filePath: CurveProfile.fileOf(request.profile) ?? (request.path.kind === 'sketch' ? request.path.filePath : null),
      callees: ctx.currentCallees,
    });

    // The path first: a picked one is the first selector part.
    let path: SweepEditOptions['path'];
    let pathArgs: string | undefined;
    let alternatives: string[] | undefined;
    if (request.path.kind === 'edges') {
      const folded = await synthesis.synthesize(request.path.picks, 'sweep', {
        // The path argument is ONE SceneObject — a multi-part selection has
        // no single-expression rendering.
        multi: 'the picked edges must form a single selection — use "Select with tangents" or pick edges of one feature',
        crossFile: sketchProfile
          ? 'the path edges and the profile sketch come from different files'
          : 'the path edges and the profile come from different files',
      }, request.path.chains);
      if (!folded) {
        return;
      }
      pathArgs = folded.args;
      alternatives = folded.alternatives;
      path = { kind: 'selector' };
    } else {
      // The path is a wire source — a sketch() or a helix() statement.
      path = {
        kind: 'sketch',
        producer: mergeProducer({
          line: request.path.line, column: request.path.column, featureType: 'wire', nameHint: 'p', bind: true,
        }),
      };
    }
    let profile: SweepEditOptions['profile'];
    let profilePicks: ProfilePick[] | undefined;
    if (request.profile.mode === 'curves') {
      const picks = await CurveProfile.resolveCreated(request.profile.picks, merger, synthesis);
      if (picks === null) {
        return;
      }
      profile = 'curves';
      profilePicks = picks;
    } else {
      // The sketch rides the producer list in both modes: bound, it gets a
      // variable; implicit, the anchor verifies the sketch call and (with a
      // sketch path) locates the insertion scope.
      const producer = mergeProducer({
        line: request.profile.line, column: request.profile.column,
        featureType: 'sketch', nameHint: 's', bind: request.profile.mode === 'bound',
      });
      profile = request.profile.mode === 'bound' ? { producer } : 'implicit';
    }
    const filePath = synthesis.filePath();
    if (filePath === null) {
      res.status(422).json({ success: false, reason: 'the sweep has no profile' });
      return;
    }

    const scope = mergeScopeProducers(producers, request.scope);
    const options: SweepEditOptions = {
      op: request.op,
      thin: request.thin,
      extendStart: request.extendStart,
      extendEnd: request.extendEnd,
      ...(request.surface ? { surface: true } : {}),
      profile,
      ...(profilePicks !== undefined ? { profilePicks } : {}),
      path,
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
      feature: 'sweep',
      sweep: options,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    const staged = await CurveProfile.stageCreated(res, code, spec, ctx.currentCallees);
    if (!staged) {
      return;
    }
    const statement = renderCreatedSweep(staged.spec.sweep!, staged.spec.parts, staged.varFor, staged.scopeVars(scope), pathArgs);
    if (preview === true) {
      res.json({ success: true, preview: statement, args: pathArgs, alternatives });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
