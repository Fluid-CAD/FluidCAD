// POST /apply-feature, the extrude create branch.

import type { Request, Response } from 'express';
import {
  renderCreatedExtrude,
  SurfaceProfiles,
  type ApplyFeatureEditSpec,
  type ExtrudeEditOptions,
  type ExtrudeTargetKind,
  type ProfilePick,
} from '../../../apply-feature-edit/index.ts';
import { RegionDeclarations } from '../../../apply-feature-edit/region-declarations.ts';
import { CurveProfile } from '../curve-profile.ts';
import { scopeCrossFileError } from '../locations.ts';
import type { Pick } from '../picks.ts';
import { allocateProducerVars, makeProducerMerger, makeSelectorSynthesizer, mergeScopeProducers } from '../synthesis.ts';
import { validateExtrude } from '../validate/extrude.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

// Extrude's profile is a sketch statement, never a pick selection — the
// transform re-verifies that the line holds a sketch() call — or a face
// picked on a solid, synthesized into a face selector that renders as the
// trailing argument — or, for a surface, curves: a curve bound by its
// statement or picked edges synthesized into their one selector, through
// the curve operand layer. The optional up-to-face target replaces the
// distance(s) as the call's first argument: a picked face synthesizes a
// face selector, while 'first-face'/'last-face' render as that literal —
// no pick involved, the kernel resolves the face at build time.
export async function handleExtrude(ctx: ApplyFeatureRequestContext, req: Request, res: Response): Promise<void> {
  const { fluidCadServer, dispatcher, preview, newVariables, activePartFor } = ctx;
  const request = validateExtrude(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const sketchProfile = request.profile.mode === 'active' || request.profile.mode === 'bound' ? request.profile : null;
  try {
    const code = fluidCadServer.getCurrentCode();
    // A sketch profile stays producers[0] — the transform's extrude
    // contract; the face selectors' producers follow it, merged by call
    // site (a face profile and the target can sit on the same solid). An
    // offset profile binds under its own callee guard and hint.
    const merger = makeProducerMerger();
    const { producers, merge: mergeProducer } = merger;
    const profileHint = sketchProfile?.feature === 'offset' ? 'o' : 's';
    if (sketchProfile) {
      mergeProducer({
        line: sketchProfile.line,
        column: sketchProfile.column,
        featureType: sketchProfile.feature,
        nameHint: profileHint,
        bind: sketchProfile.mode === 'bound',
      });
    }
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const imports = new Set<string>();
    let toFace: ExtrudeTargetKind | undefined;
    let toFacePart: number | undefined;
    let profilePart: number | undefined;
    let profilePicks: ProfilePick[] | undefined;

    // A sketch profile names the file up front, and so does a curve picked
    // whole; a face profile's and picked edges' comes from the statements
    // their selector reads.
    const synthesis = makeSelectorSynthesizer({
      res, fluidCadServer, code, parts, imports, mergeProducer,
      filePath: sketchProfile?.filePath
        ?? (request.profile.mode === 'curves' ? CurveProfile.statements(request.profile.picks)[0]?.filePath : undefined)
        ?? null,
      callees: ctx.currentCallees,
    });
    /**
     * One picked face as its own selector part; null after refusing with a
     * response. The argument is ONE SceneObject — a multi-part selection has
     * no single-expression rendering.
     */
    const synthesizeFace = async (
      pick: Pick,
      errors: { multi: string; crossFile: string },
    ): Promise<number | null> => (await synthesis.synthesize([pick], 'extrude', errors))?.parts[0] ?? null;

    if (request.profile.mode === 'face') {
      const part = await synthesizeFace(request.profile.pick, {
        multi: 'the extrude profile must be a single face selection',
        crossFile: 'the profile face and the target face come from different files',
      });
      if (part === null) {
        return;
      }
      profilePart = part;
    } else if (request.profile.mode === 'curves') {
      const picks = await CurveProfile.resolveCreated(request.profile.picks, merger, synthesis);
      if (picks === null) {
        return;
      }
      profilePicks = picks;
    }
    if (request.toFace === 'first-face' || request.toFace === 'last-face') {
      toFace = request.toFace;
    } else if (request.toFace) {
      const part = await synthesizeFace(request.toFace, {
        multi: 'the extrude target must be a single face selection',
        crossFile: sketchProfile
          ? 'the target face and the profile sketch come from different files'
          : 'the profile face and the target face come from different files',
      });
      if (part === null) {
        return;
      }
      toFacePart = part;
      toFace = 'selector';
    }
    const filePath = synthesis.filePath();
    if (filePath === null) {
      // Unreachable: a sketch or a curve names the file, a face or edges synthesized it.
      res.status(422).json({ success: false, reason: 'the extrude has no profile' });
      return;
    }
    const crossFile = scopeCrossFileError(request.scope, filePath);
    if (crossFile) {
      res.status(422).json({ success: false, reason: crossFile });
      return;
    }

    const scope = mergeScopeProducers(producers, request.scope);
    const options: ExtrudeEditOptions = {
      op: request.op,
      distance: request.distance,
      distance2: request.distance2,
      symmetric: request.symmetric,
      draft: request.draft,
      endOffset: request.endOffset,
      drill: request.drill,
      thin: request.thin,
      ...(request.surface ? { surface: true } : {}),
      profile: sketchProfile ? (sketchProfile.mode === 'bound' ? 'bound' : 'implicit') : request.profile.mode === 'curves' ? 'curves' : 'face',
      ...(profilePart !== undefined ? { profilePart } : {}),
      ...(profilePicks !== undefined ? { profilePicks } : {}),
      toFace,
      ...(toFacePart !== undefined ? { toFacePart } : {}),
      scope,
      // A face is swept as it stands, and curves enclose none — neither has regions to declare.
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
      feature: 'extrude',
      extrude: options,
      filePath,
      producers,
      parts,
      imports: [...imports],
      newVariables,
      ...(activePart ? { activePart } : {}),
    };
    // Truthful preview: the sketch entities of the profile are exported the
    // way the transform will export them, then the producers are named by
    // the same resolution it runs (reused consts, collision-suffixed hints).
    const staged = code ? await SurfaceProfiles.prepare(code, spec) : { code, spec };
    if ('error' in staged) {
      res.status(422).json({ success: false, reason: staged.error });
      return;
    }
    const producerVars = await allocateProducerVars(staged.spec.producers, staged.code, await ctx.currentCallees());
    const statement = renderCreatedExtrude(
      staged.spec.extrude!, staged.spec.parts, i => producerVars[i] ?? null, scope.map(index => producerVars[index] ?? 'f'),
    );
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
