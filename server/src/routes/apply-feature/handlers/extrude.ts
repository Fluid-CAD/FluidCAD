// POST /apply-feature, the extrude create branch.

import type { Request, Response } from 'express';
import {
  extractNumericParams,
  makeProducerNamer,
  renderCreatedExtrude,
  resolveParamValues,
  type ApplyFeatureEditSpec,
  type ExtrudeEditOptions,
  type ExtrudeTargetKind,
  type OperandPick,
} from '../../../apply-feature-edit/index.ts';
import { RegionDeclarations } from '../../../apply-feature-edit/region-declarations.ts';
import { CurveProfile } from '../curve-profile.ts';
import { scopeCrossFileError } from '../locations.ts';
import { OperandInputs } from '../operand-inputs.ts';
import type { Pick } from '../picks.ts';
import { allocateProducerVars, makeProducerMerger, mergeScopeProducers } from '../synthesis.ts';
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
  // A sketch profile names the file up front, and so does a curve picked
  // whole; a face profile's and picked edges' comes from the statements
  // their selector reads.
  let filePath: string | null = sketchProfile?.filePath
    ?? (request.profile.mode === 'curves' ? OperandInputs.statements(request.profile.picks)[0]?.filePath : undefined)
    ?? null;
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
    let profilePick: OperandPick | undefined;

    // Built on the first pick — a sketch extrude to a distance never runs
    // synthesis.
    let synthOptions: {
      namer: Awaited<ReturnType<typeof makeProducerNamer>>;
      params: { name: string; value: number }[];
    } | undefined;
    let synthOptionsReady = false;
    /**
     * The picks of one argument as selector parts, folded into the spec;
     * null after refusing with a response. `errors.multi` refuses a
     * selection that is more than one part.
     */
    const synthesize = async (
      picks: Pick[],
      kind: 'extrude' | typeof CurveProfile.SYNTHESIS,
      errors: { multi?: string; crossFile: string },
    ): Promise<number[] | null> => {
      if (!synthOptionsReady) {
        synthOptionsReady = true;
        if (code) {
          synthOptions = {
            namer: await makeProducerNamer(code, await ctx.currentCallees()),
            params: resolveParamValues(
              await extractNumericParams(code),
              fluidCadServer.getParamDefinitions(),
            ),
          };
        }
      }
      const synthesis = fluidCadServer.synthesizeApplyFeature(
        picks, kind, undefined, [], synthOptions,
      );
      if (!synthesis) {
        res.status(404).json({ success: false, reason: 'No rendered scene' });
        return null;
      }
      if (!synthesis.ok) {
        res.status(422).json({ success: false, reason: synthesis.reason, pick: synthesis.pick });
        return null;
      }
      if (errors.multi !== undefined && synthesis.spec.parts.length !== 1) {
        res.status(422).json({ success: false, reason: errors.multi });
        return null;
      }
      if (filePath !== null && synthesis.spec.filePath !== filePath) {
        res.status(422).json({ success: false, reason: errors.crossFile });
        return null;
      }
      filePath = synthesis.spec.filePath;
      const remap = synthesis.spec.producers.map(mergeProducer);
      const added: number[] = [];
      for (const part of synthesis.spec.parts as ApplyFeatureEditSpec['parts']) {
        added.push(parts.length);
        parts.push({
          ...part,
          producer: part.producer === null ? null : remap[part.producer],
          refs: part.refs ? part.refs.map((i: number) => remap[i]) : part.refs,
        });
      }
      for (const symbol of synthesis.spec.imports) {
        imports.add(symbol);
      }
      return added;
    };
    /**
     * One picked face as its own selector part; null after refusing with a
     * response. The argument is ONE SceneObject — a multi-part selection has
     * no single-expression rendering.
     */
    const synthesizeFace = async (
      pick: Pick,
      errors: { multi: string; crossFile: string },
    ): Promise<number | null> => (await synthesize([pick], 'extrude', errors))?.[0] ?? null;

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
      const pick = await CurveProfile.resolve(
        request.profile.picks,
        merger,
        edges => synthesize(edges, CurveProfile.SYNTHESIS, { crossFile: 'the profile picks come from different files' }),
        reason => {
          res.status(422).json({ success: false, reason });
        },
      );
      if (pick === null) {
        return;
      }
      profilePick = pick;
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
      ...(profilePick !== undefined ? { profilePick } : {}),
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
    // Truthful preview names: the same resolution the transform runs
    // (reused consts, collision-suffixed hints).
    const producerVars = await allocateProducerVars(producers, code, await ctx.currentCallees());
    const statement = renderCreatedExtrude(
      options, parts, i => producerVars[i] ?? null, scope.map(index => producerVars[index] ?? 'f'),
    );
    if (preview === true) {
      res.json({ success: true, preview: statement });
      return;
    }
    const activePart = activePartFor(filePath);
    await dispatcher.dispatch(res, {
      feature: 'extrude',
      extrude: options,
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
