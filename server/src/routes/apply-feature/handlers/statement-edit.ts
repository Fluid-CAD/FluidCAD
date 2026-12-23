// POST /apply-feature, in-place statement edit: re-parse the statement, apply the dialog options, re-render.

import type { RouteRequest, RouteResponse } from '../../../http/router.ts';
import {
  BEND_EXPORTS,
  BEND_ROWS,
  JOG_EXPORTS,
  JOG_ROWS,
  BridgeEnds,
  SurfaceProfiles,
  COMPOSITE_CURVE_FEATURE,
  COMPOSITE_CURVE_ROWS,
  enclosingSketchLine,
  extractNumericParams,
  FILL_ROWS,
  FILL_EXPORTS,
  HolePlacements,
  INTERSECTION_CURVE_ROWS,
  LoftConnections,
  makeProducerNamer,
  OFFSET_CURVE_ROWS,
  OFFSET_SURFACE_ROWS,
  DELETE_FACE_ROWS,
  parseFeatureStatement,
  PROJECTED_CURVE_ROWS,
  renderEditedStatement,
  resolveEditedStatementLine,
  resolveParamValues,
  SplitSeeds,
  THICKEN_ROWS,
  type ApplyFeatureEditSpec,
  type ConnectorAnchorSpec,
  type CopyEditAxis,
  type FeatureStatementEditTarget,
  type FillGuideRow,
  type FillRow,
  type RepeatEditAxis,
  type RotateEditAxis,
  type ValueExpr,
} from '../../../apply-feature-edit/index.ts';
import { normalizePath } from '../../../normalize-path.ts';
import type { SketchLoc } from '../locations.ts';
import { validateBoundary, type Pick, type PickChain } from '../picks.ts';
import { allocateProducerVars, makeProducerMerger } from '../synthesis.ts';
import { AxisInputs } from '../axis-inputs.ts';
import { CurveProfile } from '../curve-profile.ts';
import { DirectionInputs } from '../direction-inputs.ts';
import { EndInputs, type PointSynthesisContext } from '../end-inputs.ts';
import { FLANGE_PICKS, FlangePicks } from '../flange-picks.ts';
import { UNBEND_PICKS, UnbendPicks } from './unbend.ts';
import { OperandInputs } from '../operand-inputs.ts';
import type { OperandRowFeature } from '../operand-row-create.ts';
import { SplitCutInputs } from '../split-cut-inputs.ts';
import { SplitTargets } from '../split-targets.ts';
import type { CopyEditAxisInput } from '../validate/copy.ts';
import { LOFT_PROFILE_SELECTION, loftProfileOwners, loftProfileStatements, synthesizeLoftConnections } from '../validate/loft.ts';
import { projectSketchRefusal } from '../validate/project.ts';
import type { RepeatEditAxisInput } from '../validate/repeat.ts';
import { validateStatementEdit } from '../validate/statement-edit.ts';
import { resolveHolePlacements } from './hole.ts';
import { handleCustomFeatureEdit } from './custom-feature.ts';
import type { ApplyFeatureRequestContext } from '../context.ts';

/** The refusal of a surface profile's re-picked edge that the edited statement's file does not hold. */
const REPICKED_EDGE_CROSS_FILE = 'a re-picked edge lives in a different file than the edited statement';

// In-place statement edit (timeline double-click → edit dialog): the
// statement at the location is re-parsed from the live buffer and its
// dialog options replaced. Re-sourced slots (re-picked selections,
// profiles, paths) synthesize selectors against the scene truncated to
// the `before` boundary — the world the statement's arguments see.
export async function handleStatementEdit(ctx: ApplyFeatureRequestContext, req: RouteRequest, res: RouteResponse): Promise<void> {
  // A custom feature's statement reads and writes through its call shape.
  if (req.body?.feature === 'custom') {
    await handleCustomFeatureEdit(ctx, req, res);
    return;
  }
  const { fluidCadServer, dispatcher, foreignPicks, preview, newVariables } = ctx;
  const request = validateStatementEdit(req.body);
  if ('error' in request) {
    res.status(400).json({ error: request.error });
    return;
  }
  const before = validateBoundary(req.body?.before);
  if (before === null) {
    res.status(400).json({ error: 'before must be {index, type, line, column}' });
    return;
  }
  // The sketch retarget is the exception: its pick was made against the
  // CURRENT full render (sketch editing merely suspended, no rollback),
  // so synthesis runs boundary-less against that same scene.
  if (request.needsPicks && !before && request.feature !== 'sketch') {
    res.status(400).json({ error: 'before is required when an edit re-picks geometry' });
    return;
  }
  try {
    // The transform edits the live buffer's file only.
    const currentFile = fluidCadServer.getCurrentFileName();
    if (currentFile && normalizePath(request.target.filePath) !== normalizePath(currentFile)) {
      res.status(422).json({ success: false, reason: 'that feature lives in a different file than the one being edited' });
      return;
    }
    const sketchLocs: SketchLoc[] = [
      ...(request.extrudeProfile ? [request.extrudeProfile] : []),
      ...CurveProfile.statements(request.profileCurves ?? []),
      ...(request.ribSpine ? [request.ribSpine] : []),
      ...(request.tabProfile ? [request.tabProfile] : []),
      ...(request.cutoutProfile ? [request.cutoutProfile] : []),
      ...(request.rebendUnbend ? [request.rebendUnbend] : []),
      ...(request.scope ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.sweepPath?.kind === 'sketch' ? [request.sweepPath] : []),
      ...(request.sweepProfile ? [request.sweepProfile] : []),
      ...(request.wrapSketch ? [request.wrapSketch] : []),
      ...(request.revolveProfile ? [request.revolveProfile] : []),
      ...(request.revolveAxis?.kind === 'axis' || request.revolveAxis?.kind === 'connector' ? [request.revolveAxis.loc] : []),
      ...(request.helixSource?.kind === 'axis' || request.helixSource?.kind === 'connector' ? [request.helixSource.loc] : []),
      ...loftProfileStatements(request.loftProfiles ?? []),
      ...(request.loftGuides ?? []).filter((g): g is { kind: 'sketch' } & SketchLoc => g.kind === 'sketch'),
      ...(request.sketchTarget?.kind === 'planeRef' ? [request.sketchTarget.loc] : []),
      ...(request.repeatDirections ?? []).flatMap(d => d.axis.kind === 'axis' || d.axis.kind === 'connector' ? [d.axis.loc] : []),
      ...(request.repeatAxis?.kind === 'axis' || request.repeatAxis?.kind === 'connector' ? [request.repeatAxis.loc] : []),
      ...(request.repeatPlane?.kind === 'plane' ? [request.repeatPlane.loc] : []),
      ...(request.repeatTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.copyDirections ?? []).flatMap(d => d.axis.kind === 'axis' || d.axis.kind === 'connector' ? [d.axis.loc] : []),
      ...(request.copyAxis?.kind === 'axis' || request.copyAxis?.kind === 'connector' ? [request.copyAxis.loc] : []),
      ...(request.copyTargets ?? []).flatMap(t => t.kind === 'feature' || t.kind === 'connector' ? [t.loc] : []),
      ...(request.copyPattern?.kind === 'repeat' ? [request.copyPattern.loc] : []),
      ...(request.mirrorPlane?.kind === 'plane' ? [request.mirrorPlane.loc] : []),
      ...(request.flange?.upTo?.kind === 'plane' ? [request.flange.upTo.loc] : []),
      ...(request.contourFlange?.profile ? [request.contourFlange.profile] : []),
      ...(request.loftedFlange?.profile ? [request.loftedFlange.profile] : []),
      ...(request.loftedFlange?.second ? [request.loftedFlange.second] : []),
      ...(request.mirrorTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.splitPlane?.kind === 'plane' ? [request.splitPlane.loc] : []),
      ...(request.splitPlane?.kind === 'sketchEdge' ? [request.splitPlane.sketch, request.splitPlane.line] : []),
      ...(request.splitTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...OperandInputs.statements(request.splitFaceTargets ?? []),
      ...OperandInputs.statements(request.splitCut ?? []),
      ...(request.rotateAxis?.kind === 'axis' || request.rotateAxis?.kind === 'connector' ? [request.rotateAxis.loc] : []),
      ...(request.rotateTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.translateTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.booleanTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.colorTargets ?? []).flatMap(t => t.kind === 'feature' ? [t.loc] : []),
      ...(request.planeBases ?? []).flatMap(b => b.kind === 'plane' || b.kind === 'wire' ? [b.loc] : []),
      ...OperandInputs.rowStatements(request.intersectionCurve?.rows),
      ...OperandInputs.rowStatements(request.projectedCurve?.rows),
      ...OperandInputs.rowStatements(request.offsetCurve?.rows),
      ...OperandInputs.rowStatements(request.compositeCurve?.rows),
      ...OperandInputs.rowStatements(request.thicken?.rows),
      ...OperandInputs.rowStatements(request.offsetSurface?.rows),
      ...OperandInputs.rowStatements(request.fill?.rows),
      ...OperandInputs.rowStatements(request.deleteFace?.rows),
      ...OperandInputs.rowStatements(request.bend?.rows),
      ...(request.projectedCurve?.direction && request.projectedCurve.direction.kind !== 'cleared'
        ? [DirectionInputs.statement(request.projectedCurve.direction)].filter((loc): loc is SketchLoc => loc !== null)
        : []),
      ...[EndInputs.statement(request.bridge?.from), EndInputs.statement(request.bridge?.to)]
        .filter((loc): loc is SketchLoc => loc !== null),
    ];
    for (const loc of sketchLocs) {
      if (normalizePath(loc.filePath) !== normalizePath(request.target.filePath)) {
        res.status(422).json({ success: false, reason: 'a re-sourced input lives in a different file than the edited statement' });
        return;
      }
    }

    const code = fluidCadServer.getCurrentCode();
    if (code) {
      // The 2D offset's edit pause sits ABOVE its own statement, which
      // shifts the statement down after the dialog captured its line —
      // re-locate it before the preview parse and the transform spec read
      // a stale line. Inert for the 3D edits, whose pause sits below.
      request.edit.line = await resolveEditedStatementLine(
        code, request.edit.line, request.edit.expectedStatement,
      );
    }
    const { producers, merge: mergeProducer } = makeProducerMerger();
    const parts: ApplyFeatureEditSpec['parts'] = [];
    const importSet = new Set<string>();
    let synthesizedArgs: string | undefined;
    let alternatives: string[] = [];
    let rawArgs = request.rawArgs;

    let synthOptions: {
      namer?: Awaited<ReturnType<typeof makeProducerNamer>>;
      params?: { name: string; value: number }[];
    } | undefined;
    if ((request.needsPicks || request.sketchPicks || request.copySketchTargets
      || request.copyAxisPicks) && code) {
      synthOptions = {
        namer: await makeProducerNamer(code, await ctx.currentCallees()),
        params: resolveParamValues(
          await extractNumericParams(code),
          fluidCadServer.getParamDefinitions(),
        ),
      };
    }

    /** Synthesize one re-picked slot against the pre-statement scene. */
    const synthesizeSlot = (
      picks: Pick[],
      kind: 'extrude' | 'sweep' | 'loft' | 'revolve' | 'fillet' | 'chamfer' | 'shell' | 'wrap' | 'sketch' | 'plane' | 'helix' | 'project' | 'connector' | 'color' | 'flange' | Exclude<OperandRowFeature, 'bend' | 'jog'>,
      value: ValueExpr | undefined,
      chains: PickChain[],
      extra?: { connector?: { anchor?: ConnectorAnchorSpec } },
    ): any | null => {
      const synthesis = fluidCadServer.synthesizeApplyFeature(
        picks, kind, value, chains, { ...synthOptions, ...extra }, before,
      );
      if (!synthesis) {
        res.status(404).json({ success: false, reason: 'No rendered scene' });
        return null;
      }
      if (!synthesis.ok) {
        res.status(422).json({ success: false, reason: synthesis.reason, pick: synthesis.pick });
        return null;
      }
      return synthesis;
    };
    /** Fold one synthesis result's producers/parts/imports into the spec. */
    const foldSynthesis = (synthesis: any): number => {
      const remap = synthesis.spec.producers.map(mergeProducer);
      for (const part of synthesis.spec.parts) {
        parts.push({
          ...part,
          producer: part.producer === null ? null : remap[part.producer],
          refs: part.refs ? part.refs.map((i: number) => remap[i]) : part.refs,
        });
      }
      for (const symbol of synthesis.spec.imports) {
        importSet.add(symbol);
      }
      return parts.length - synthesis.spec.parts.length;
    };
    /**
     * The synthesis of a re-picked operand row: its edges or faces together
     * (an ordered row's, one at a time), against the pre-statement scene,
     * folded into the spec; the indices of
     * the parts it added. A pick in another file than the edited statement
     * is refused with `crossFile`. `one` asks for picks that are one
     * argument (a loft's profile), with the tangent-chain groups they were
     * picked in: more than one selector part is refused with `one.multi`.
     */
    const synthesizeRepickedRow = (kind: Exclude<OperandRowFeature, 'bend' | 'jog'> | 'plane' | 'flange', crossFile: string, one?: { multi: string; chains: PickChain[] }) =>
      (entities: Pick[]): number[] | null => {
        const synthesis = synthesizeSlot(entities, kind, undefined, one?.chains ?? []);
        if (!synthesis) {
          return null;
        }
        if (one && synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: one.multi });
          return null;
        }
        if (normalizePath(synthesis.spec.filePath) !== normalizePath(request.target.filePath)) {
          res.status(422).json({ success: false, reason: crossFile });
          return null;
        }
        const firstPart = foldSynthesis(synthesis);
        return synthesis.spec.parts.map((_: unknown, i: number) => firstPart + i);
      };
    const sketchRef = (loc: SketchLoc, nameHint: string): number => mergeProducer({
      line: loc.line, column: loc.column, featureType: 'sketch', nameHint, bind: true,
    });
    // A wire slot (a sweep path, a loft guide) takes a sketch() or a
    // helix() statement.
    const wireRef = (loc: SketchLoc, nameHint: string): number => mergeProducer({
      line: loc.line, column: loc.column, featureType: 'wire', nameHint, bind: true,
    });

    const edit = request.edit;
    if (request.extrudeProfile) {
      const producer = sketchRef(request.extrudeProfile, 's');
      edit.extrude!.profile = { kind: 'sketch', producer };
      edit.extrude!.regionSketch = { line: request.extrudeProfile.line, column: request.extrudeProfile.column };
    }
    if (request.extrudeToFace) {
      const synthesis = synthesizeSlot([request.extrudeToFace], 'extrude', undefined, []);
      if (!synthesis) {
        return;
      }
      // The target argument is ONE SceneObject — a multi-part selection
      // has no single-expression rendering.
      if (synthesis.spec.parts.length !== 1) {
        res.status(422).json({ success: false, reason: 'the extrude target must be a single face selection' });
        return;
      }
      edit.extrude!.toFace = { kind: 'selector', part: foldSynthesis(synthesis) };
    }
    if (request.extrudeProfileFace) {
      const synthesis = synthesizeSlot([request.extrudeProfileFace], 'extrude', undefined, []);
      if (!synthesis) {
        return;
      }
      // The profile argument is ONE SceneObject, like the target.
      if (synthesis.spec.parts.length !== 1) {
        res.status(422).json({ success: false, reason: 'the extrude profile must be a single face selection' });
        return;
      }
      edit.extrude!.profile = { kind: 'selector', part: foldSynthesis(synthesis) };
    }
    if (request.tabProfile) {
      edit.tab!.profile = { kind: 'sketch', producer: sketchRef(request.tabProfile, 's') };
      edit.tab!.regionSketch = { line: request.tabProfile.line, column: request.tabProfile.column };
    }
    if (request.cutoutProfile) {
      edit.cutout!.profile = { kind: 'sketch', producer: sketchRef(request.cutoutProfile, 's') };
    }
    if (request.rebendUnbend) {
      // Another unbend, bound to its variable as the create binds it.
      edit.rebend!.unbend = mergeProducer({
        line: request.rebendUnbend.line, column: request.rebendUnbend.column, featureType: 'unbend', nameHint: 'ub', bind: true,
      });
    }
    if (request.ribSpine) {
      edit.rib!.spine = { kind: 'sketch', producer: sketchRef(request.ribSpine, 's') };
    }
    if (request.scope) {
      // The full replacement `.scope(…)` list — keeps stay text-addressed
      // by their position in the statement, re-picked solids bind feature
      // producers. One list shape for every dialog that writes the chain;
      // it lands on whichever feature this edit carries.
      const scopeTargets = request.scope.map(target => target.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
        : {
          kind: 'feature' as const,
          producer: mergeProducer({
            line: target.loc.line, column: target.loc.column,
            featureType: 'feature', nameHint: 'f', bind: true,
          }),
        });
      const scoped = edit.rib ?? edit.extrude ?? edit.sweep ?? edit.loft ?? edit.revolve ?? edit.hole ?? edit.thicken ?? edit.tab ?? edit.cutout;
      if (scoped) {
        scoped.scope = scopeTargets;
      }
    }
    if (request.holeFasten !== undefined && edit.hole) {
      edit.hole.fasten = request.holeFasten;
    }
    if (request.holePlacements) {
      const resolved = await resolveHolePlacements(
        fluidCadServer, request.holePlacements, { merge: mergeProducer, parts, imports: importSet },
        ctx.synthesisOptionsForFile, await ctx.currentCallees(), before ?? undefined,
      );
      if ('error' in resolved) {
        res.status(resolved.status).json({ success: false, reason: resolved.error });
        return;
      }
      if (resolved.filePath && normalizePath(resolved.filePath) !== normalizePath(request.target.filePath)) {
        res.status(422).json({ success: false, reason: 'the hole placements come from features in a different file than the statement' });
        return;
      }
      edit.hole!.placements = resolved.placements;
    }
    if (request.sweepPath) {
      if (request.sweepPath.kind === 'sketch') {
        edit.sweep!.path = { kind: 'sketch', producer: wireRef(request.sweepPath, 'p') };
      } else {
        const synthesis = synthesizeSlot(
          request.sweepPath.picks, 'sweep', undefined, request.sweepPath.chains,
        );
        if (!synthesis) {
          return;
        }
        // The path argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({
            success: false,
            reason: 'the picked edges must form a single selection — use "Select with tangents" or pick edges of one feature',
          });
          return;
        }
        foldSynthesis(synthesis);
        edit.sweep!.path = { kind: 'selector' };
      }
    }
    if (request.sweepProfile) {
      edit.sweep!.profile = { kind: 'sketch', producer: sketchRef(request.sweepProfile, 's') };
      edit.sweep!.regionSketch = { line: request.sweepProfile.line, column: request.sweepProfile.column };
    }
    if (request.wrapSketch) {
      edit.wrap!.sketch = { kind: 'sketch', producer: sketchRef(request.wrapSketch, 's') };
      edit.wrap!.regionSketch = { line: request.wrapSketch.line, column: request.wrapSketch.column };
    }
    if (request.wrapFace) {
      const synthesis = synthesizeSlot([request.wrapFace], 'wrap', undefined, []);
      if (!synthesis) {
        return;
      }
      // The target argument is ONE SceneObject — a multi-part selection
      // has no single-expression rendering.
      if (synthesis.spec.parts.length !== 1) {
        res.status(422).json({ success: false, reason: 'the wrap target must be a single face selection' });
        return;
      }
      foldSynthesis(synthesis);
      edit.wrap!.face = { kind: 'selector' };
    }
    if (request.revolveProfile) {
      edit.revolve!.profile = { kind: 'sketch', producer: sketchRef(request.revolveProfile, 's') };
      edit.revolve!.regionSketch = { line: request.revolveProfile.line, column: request.revolveProfile.column };
    }
    if (request.revolveAxis) {
      if (request.revolveAxis.kind !== 'edge') {
        edit.revolve!.axis = AxisInputs.bind(request.revolveAxis, mergeProducer);
      } else {
        const synthesis = synthesizeSlot([request.revolveAxis.pick], 'revolve', undefined, []);
        if (!synthesis) {
          return;
        }
        // The axis argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'the revolve axis must be a single edge selection' });
          return;
        }
        foldSynthesis(synthesis);
        importSet.add('axis');
        edit.revolve!.axis = { kind: 'selector' };
      }
    }
    if (request.profileCurves) {
      // A surface's profile, for every profile feature with a surface mode:
      // curves bound by call site, edges synthesized together against the
      // pre-statement scene — their parts after a re-picked axis's or path's — and the
      // statement's own arguments kept as written, one argument each.
      const picks = await CurveProfile.resolve(
        request.profileCurves,
        { producers, merge: mergeProducer },
        synthesizeRepickedRow(CurveProfile.SYNTHESIS, REPICKED_EDGE_CROSS_FILE),
      );
      if (picks === null) {
        return;
      }
      const surfaced = edit.extrude ?? edit.revolve ?? edit.sweep;
      if (surfaced) {
        surfaced.profile = { kind: 'curves', picks };
      }
    }
    if (request.helixSource) {
      if (request.helixSource.kind !== 'edge' && request.helixSource.kind !== 'face') {
        edit.helix!.source = AxisInputs.bind(request.helixSource, mergeProducer);
      } else {
        const synthesis = synthesizeSlot([request.helixSource.pick], 'helix', undefined, []);
        if (!synthesis) {
          return;
        }
        // The source argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'the helix source must be a single edge or face selection' });
          return;
        }
        foldSynthesis(synthesis);
        if (request.helixSource.kind === 'edge') {
          importSet.add('axis');
        }
        edit.helix!.source = { kind: request.helixSource.kind };
      }
    }
    if (request.loftProfiles) {
      const profiles: NonNullable<FeatureStatementEditTarget['loft']>['profiles'] = [];
      for (const profile of request.loftProfiles) {
        if (profile.kind === 'verbatim') {
          profiles.push({ kind: 'verbatim', sourceIndex: profile.sourceIndex });
          continue;
        }
        if (profile.kind === 'sketch') {
          profiles.push({ kind: 'sketch', producer: sketchRef(profile, 's') });
          continue;
        }
        if (profile.kind === 'curves') {
          // A surface's profile: one curve or entity bound by its
          // statement, or edges synthesized into one selector of their own.
          const picks = await CurveProfile.resolve(
            profile.picks,
            { producers, merge: mergeProducer },
            synthesizeRepickedRow(CurveProfile.SYNTHESIS, REPICKED_EDGE_CROSS_FILE, { multi: LOFT_PROFILE_SELECTION, chains: profile.chains }),
          );
          if (picks === null) {
            return;
          }
          profiles.push(picks[0]);
          continue;
        }
        // Face picks synthesize ONE AT A TIME — the kernel groups picks
        // by (producer, bucket), and a batched call would merge
        // same-bucket faces into one part, destroying order and arity.
        const synthesis = synthesizeSlot([profile.pick], 'loft', undefined, []);
        if (!synthesis) {
          return;
        }
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'a loft profile must be a single face selection' });
          return;
        }
        const firstPart = foldSynthesis(synthesis);
        profiles.push({ kind: 'selector', part: firstPart });
      }
      edit.loft!.profiles = profiles;
    }
    if (request.loftGuides) {
      edit.loft!.guides = request.loftGuides.map(guide => guide.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: guide.sourceIndex }
        : { kind: 'sketch' as const, producer: wireRef(guide, 'g') });
    }
    if (request.loftConnections !== undefined) {
      const connections = await synthesizeLoftConnections(fluidCadServer, request.loftConnections,
        request.target.filePath, mergeProducer, request.target,
        loftProfileOwners(request.loftProfiles), await ctx.currentCallees(), before ?? undefined);
      if ('error' in connections) {
        res.status(422).json({ success: false, reason: connections.error });
        return;
      }
      edit.loft!.connections = connections.connections;
      for (const symbol of connections.imports) {
        importSet.add(symbol);
      }
    }
    if (request.sketchTarget) {
      const target = request.sketchTarget;
      if (target.kind === 'standard') {
        edit.sketch!.target = { kind: 'standard', plane: target.plane };
      } else if (target.kind === 'planeRef') {
        edit.sketch!.target = {
          kind: 'plane',
          producer: mergeProducer({
            line: target.loc.line, column: target.loc.column,
            featureType: 'plane', nameHint: 'p', bind: true,
          }),
        };
      } else {
        const synthesis = synthesizeSlot([target.pick], 'sketch', undefined, []);
        if (!synthesis) {
          return;
        }
        // The target argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'the sketch target must be a single face selection' });
          return;
        }
        foldSynthesis(synthesis);
        edit.sketch!.target = { kind: 'selector' };
      }
    }
    if (request.projectSketches && request.feature === 'project') {
      // The re-sourced sketches obey the create path's rules: same file,
      // same part, and never the sketch the statement is drawn in.
      const consumer = fluidCadServer.resolveStatementPart?.(request.target) ?? null;
      const receiverLine = code ? await enclosingSketchLine(code, request.edit.line) : null;
      const receiver = { ...request.target, line: receiverLine ?? -1 };
      for (const loc of request.projectSketches) {
        const refusal = projectSketchRefusal(
          loc, receiver, consumer, fluidCadServer.resolveStatementPart?.bind(fluidCadServer),
        );
        if (refusal) {
          res.status(422).json({ success: false, reason: refusal });
          return;
        }
      }
    }
    if (request.picks && request.picks.length > 0 && request.feature === 'project') {
      // Re-sourcing keeps the statement in place, so its arguments must
      // stay the geometry of the statement's own part (or of the top level,
      // for a sketch outside every part): another part's pick would need
      // the find-or-create reference rail the create path runs, which the
      // in-place rewrite does not carry.
      const consumer = fluidCadServer.resolveStatementPart?.(request.target) ?? null;
      const owners = await foreignPicks.classify(request.picks, { filePath: request.target.filePath, part: consumer });
      if (owners.ok === false) {
        res.status(422).json({ success: false, reason: owners.reason, pick: owners.pick });
        return;
      }
      if (owners.foreign.length > 0) {
        const names = [...new Set(owners.foreign.map(f => f.donor.partName))].map(n => `"${n}"`).join(', ');
        res.status(422).json({
          success: false,
          reason: `the re-picked geometry belongs to another part (${names}) — an existing projection keeps `
            + 'its own part\'s sources; add a new Project or Intersect for geometry from another part',
          pick: owners.foreign[0].pick,
        });
        return;
      }
    }
    if (request.picks && request.picks.length > 0) {
      // A connector's name rides the value channel, and its anchor rides
      // the options — the synthesis renders the suffix onto the args, so
      // the re-picked source reads exactly like a freshly created one.
      const synthesis = synthesizeSlot(
        request.picks,
        request.feature as 'fillet' | 'chamfer' | 'shell' | 'project' | 'connector' | 'color',
        request.feature === 'connector' ? edit.connector!.name : request.value,
        request.chains ?? [],
        request.feature === 'connector' ? { connector: { anchor: request.connectorAnchor } } : undefined,
      );
      if (!synthesis) {
        return;
      }
      foldSynthesis(synthesis);
      synthesizedArgs = synthesis.args;
      alternatives = synthesis.alternatives;
      // The user's expression text wins only when it differs from what
      // the picks synthesize — the create path's contract.
      rawArgs = rawArgs !== undefined && rawArgs !== synthesis.args ? rawArgs : undefined;
    }
    if (request.feature === 'repeat') {
      const rp = edit.repeat!;
      // One repeat axis input as its edit spec form; null after refusing.
      // Keeps and standard axes pass through; an axis statement or a
      // connector binds a producer; a picked edge synthesizes its own
      // selector part against the pre-statement boundary, wrapped in
      // `axis(…)` at render time.
      const resolveAxis = (input: RepeatEditAxisInput): RepeatEditAxis | null => {
        if (input.kind === 'keep') {
          return { kind: 'keep', sourceIndex: input.sourceIndex };
        }
        if (input.kind !== 'edge') {
          return AxisInputs.bind(input, mergeProducer);
        }
        const synthesis = synthesizeSlot([input.pick], 'revolve', undefined, []);
        if (!synthesis) {
          return null;
        }
        // The axis argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'a repeat axis must be a single edge selection' });
          return null;
        }
        const part = foldSynthesis(synthesis);
        importSet.add('axis');
        return { kind: 'selector', part };
      };
      if (request.repeatDirections) {
        const directions: NonNullable<typeof rp.directions> = [];
        for (const direction of request.repeatDirections) {
          const axis = resolveAxis(direction.axis);
          if (axis === null) {
            return;
          }
          directions.push({ axis, count: direction.count, value: direction.value });
        }
        rp.directions = directions;
      }
      if (request.repeatAxis) {
        const axis = resolveAxis(request.repeatAxis);
        if (axis === null) {
          return;
        }
        rp.axis = axis;
      }
      if (request.repeatPlane) {
        const input = request.repeatPlane;
        if (input.kind === 'keep') {
          rp.plane = { kind: 'keep' };
        } else if (input.kind === 'standard') {
          rp.plane = { kind: 'standard', plane: input.plane };
        } else if (input.kind === 'plane') {
          rp.plane = {
            kind: 'plane',
            producer: mergeProducer({
              line: input.loc.line, column: input.loc.column,
              featureType: 'plane', nameHint: 'p', bind: true,
            }),
          };
        } else {
          const synthesis = synthesizeSlot([input.pick], 'plane', undefined, []);
          if (!synthesis) {
            return;
          }
          // The plane argument is ONE SceneObject — a multi-part
          // selection has no single-expression rendering.
          if (synthesis.spec.parts.length !== 1) {
            res.status(422).json({ success: false, reason: 'the mirror plane must be a single face selection' });
            return;
          }
          const part = foldSynthesis(synthesis);
          importSet.add('plane');
          rp.plane = { kind: 'selector', part };
        }
      }
      if (request.repeatTargets) {
        rp.targets = request.repeatTargets.map(target => target.kind === 'verbatim'
          ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
          : {
            kind: 'feature' as const,
            producer: mergeProducer({
              line: target.loc.line, column: target.loc.column,
              featureType: 'feature', nameHint: 'f', bind: true,
            }),
          });
      }
    }
    if (request.feature === 'copy') {
      const cp = edit.copy!;
      // 2D re-picks (sketch targets and/or axis edges) resolve through
      // the sketch synthesis kernel against the CURRENT scene — the
      // double-click paused the build just before the statement, so the
      // rendered sketch already is the world the arguments see.
      let sketchTargetProducers: number[] | null = null;
      const sketchAxisParts: number[] = [];
      if (request.copySketchTargets || (request.copyAxisPicks?.length ?? 0) > 0) {
        const synthesis = fluidCadServer.synthesizeSketchApplyFeature(
          request.copySketchTargets ?? [], 'copy', undefined,
          { ...synthOptions, axisRefs: request.copyAxisPicks ?? [] },
        );
        if (!synthesis) {
          res.status(404).json({ success: false, reason: 'No rendered scene' });
          return;
        }
        if (!synthesis.ok) {
          res.status(422).json({ success: false, reason: synthesis.reason });
          return;
        }
        if (!synthesis.copySlots) {
          res.status(422).json({
            success: false,
            reason: "the project's FluidCAD version does not support the 2D copy dialog — update its fluidcad dependency",
          });
          return;
        }
        const remap = synthesis.spec.producers.map(mergeProducer);
        for (const part of synthesis.spec.parts) {
          parts.push({
            ...part,
            producer: part.producer === null ? null : remap[part.producer],
            refs: part.refs ? part.refs.map((i: number) => remap[i]) : part.refs,
          });
          sketchAxisParts.push(parts.length - 1);
        }
        if (request.copySketchTargets) {
          sketchTargetProducers = synthesis.copySlots.targets.map((i: number) => remap[i]);
        }
      }
      let sketchAxisIndex = 0;
      // One copy axis input as its edit spec form; null after refusing.
      // Keeps, standard and sketch-plane (xAxis()/yAxis()) axes pass
      // through; an axis statement or a connector binds a producer; a
      // picked 3D edge synthesizes its own selector part against the
      // pre-statement boundary; a picked sketch edge claims the next
      // kernel-synthesized part. Both render wrapped in `axis(…)`.
      const resolveAxis = (input: CopyEditAxisInput): CopyEditAxis | null => {
        if (input.kind === 'keep') {
          return { kind: 'keep', sourceIndex: input.sourceIndex };
        }
        if (input.kind === 'local') {
          importSet.add(`${input.axis}Axis`);
          return { kind: 'local', axis: input.axis };
        }
        if (input.kind === 'sketch-edge') {
          importSet.add('axis');
          return { kind: 'selector', part: sketchAxisParts[sketchAxisIndex++] };
        }
        if (input.kind !== 'edge') {
          return AxisInputs.bind(input, mergeProducer);
        }
        const synthesis = synthesizeSlot([input.pick], 'revolve', undefined, []);
        if (!synthesis) {
          return null;
        }
        // The axis argument is ONE SceneObject — a multi-part selection
        // has no single-expression rendering.
        if (synthesis.spec.parts.length !== 1) {
          res.status(422).json({ success: false, reason: 'a copy axis must be a single edge selection' });
          return null;
        }
        const part = foldSynthesis(synthesis);
        importSet.add('axis');
        return { kind: 'selector', part };
      };
      if (request.copyDirections) {
        const directions: NonNullable<typeof cp.directions> = [];
        for (const direction of request.copyDirections) {
          const axis = resolveAxis(direction.axis);
          if (axis === null) {
            return;
          }
          directions.push({ axis, count: direction.count, value: direction.value });
        }
        cp.directions = directions;
      }
      if (request.copyAxis) {
        const axis = resolveAxis(request.copyAxis);
        if (axis === null) {
          return;
        }
        cp.axis = axis;
      }
      if (request.copyPattern) {
        // The follow form's repeat: kept as written, or a re-picked repeat()
        // statement bound to a variable like any feature target.
        cp.pattern = request.copyPattern.kind === 'keep'
          ? { kind: 'keep' }
          : {
            kind: 'feature',
            producer: mergeProducer({
              line: request.copyPattern.loc.line, column: request.copyPattern.loc.column,
              featureType: 'feature', nameHint: 'r', bind: true,
            }),
          };
      }
      if (sketchTargetProducers) {
        // The 2D re-pick replaces the whole target list, in pick order.
        cp.targets = sketchTargetProducers.map(producer => ({ kind: 'feature' as const, producer }));
      } else if (request.copyTargets) {
        // A re-picked connector binds its connector() statement under the
        // connector's own name, like create mode.
        cp.targets = request.copyTargets.map(target => target.kind === 'verbatim'
          ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
          : {
            kind: 'feature' as const,
            producer: mergeProducer({
              line: target.loc.line, column: target.loc.column,
              featureType: target.kind, nameHint: target.kind === 'connector' ? 'c' : 'f', bind: true,
            }),
          });
      }
    }
    if (request.feature === 'mirror') {
      const mo = edit.mirror!;
      // The 2D in-sketch form: re-picked targets and/or the mirror line
      // resolve through the sketch synthesis kernel against the CURRENT
      // scene — the double-click paused the build just before the
      // statement, so the rendered sketch already is the world the
      // arguments see. A picked line claims the kernel-synthesized part,
      // rendered bare; a datum axis renders `xAxis()` / `yAxis()`.
      if (request.mirrorAxis) {
        let sketchTargetProducers: number[] | null = null;
        let sketchAxisPart: number | null = null;
        if (request.mirrorSketchTargets || (request.mirrorAxisPicks?.length ?? 0) > 0) {
          const synthesis = fluidCadServer.synthesizeSketchApplyFeature(
            request.mirrorSketchTargets ?? [], 'mirror', undefined,
            { ...synthOptions, axisRefs: request.mirrorAxisPicks ?? [] },
          );
          if (!synthesis) {
            res.status(404).json({ success: false, reason: 'No rendered scene' });
            return;
          }
          if (!synthesis.ok) {
            res.status(422).json({ success: false, reason: synthesis.reason });
            return;
          }
          if (!synthesis.copySlots) {
            res.status(422).json({
              success: false,
              reason: "the project's FluidCAD version does not support the 2D mirror dialog — update its fluidcad dependency",
            });
            return;
          }
          const remap = synthesis.spec.producers.map(mergeProducer);
          for (const part of synthesis.spec.parts) {
            parts.push({
              ...part,
              producer: part.producer === null ? null : remap[part.producer],
              refs: part.refs ? part.refs.map((i: number) => remap[i]) : part.refs,
            });
            sketchAxisPart = parts.length - 1;
          }
          if (request.mirrorSketchTargets) {
            sketchTargetProducers = synthesis.copySlots.targets.map((i: number) => remap[i]);
          }
        }
        const input = request.mirrorAxis;
        if (input.kind === 'keep') {
          mo.axis = { kind: 'keep' };
        } else if (input.kind === 'local') {
          importSet.add(`${input.axis}Axis`);
          mo.axis = { kind: 'local', axis: input.axis };
        } else {
          if (sketchAxisPart === null) {
            res.status(422).json({ success: false, reason: 'the mirror line pick did not resolve to a sketch line' });
            return;
          }
          mo.axis = { kind: 'selector', part: sketchAxisPart };
        }
        if (sketchTargetProducers) {
          // The 2D re-pick replaces the whole target list, in pick order.
          mo.targets = sketchTargetProducers.map(producer => ({ kind: 'feature' as const, producer }));
        }
      }
      if (request.mirrorPlane) {
        const input = request.mirrorPlane;
        if (input.kind === 'keep') {
          mo.plane = { kind: 'keep' };
        } else if (input.kind === 'standard') {
          mo.plane = { kind: 'standard', plane: input.plane };
        } else if (input.kind === 'plane') {
          mo.plane = {
            kind: 'plane',
            producer: mergeProducer({
              line: input.loc.line, column: input.loc.column,
              featureType: 'plane', nameHint: 'p', bind: true,
            }),
          };
        } else {
          const synthesis = synthesizeSlot([input.pick], 'plane', undefined, []);
          if (!synthesis) {
            return;
          }
          // The plane argument is ONE SceneObject — a multi-part
          // selection has no single-expression rendering.
          if (synthesis.spec.parts.length !== 1) {
            res.status(422).json({ success: false, reason: 'the mirror plane must be a single face selection' });
            return;
          }
          const part = foldSynthesis(synthesis);
          importSet.add('plane');
          mo.plane = { kind: 'selector', part };
        }
      }
      if (request.mirrorTargets) {
        mo.targets = request.mirrorTargets.map(target => target.kind === 'verbatim'
          ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
          : {
            kind: 'feature' as const,
            producer: mergeProducer({
              line: target.loc.line, column: target.loc.column,
              featureType: 'feature', nameHint: 'f', bind: true,
            }),
          });
      }
    }
    if (request.feature === 'split') {
      const so = edit.split!;
      if (request.splitPlane) {
        const input = request.splitPlane;
        if (input.kind === 'keep') {
          so.plane = { kind: 'keep' };
        } else if (input.kind === 'standard') {
          so.plane = { kind: 'standard', plane: input.plane };
        } else if (input.kind === 'plane') {
          so.plane = {
            kind: 'plane',
            producer: mergeProducer({
              line: input.loc.line, column: input.loc.column,
              featureType: 'plane', nameHint: 'p', bind: true,
            }),
          };
        } else if (input.kind === 'sketchEdge') {
          // The seed line is exported from its sketch by the transform
          // (SplitSeeds) before the statement re-renders; here it only
          // names the sketch producer and the line's statement.
          so.plane = {
            kind: 'sketchEdge',
            producer: mergeProducer({
              line: input.sketch.line, column: input.sketch.column,
              featureType: 'sketch', nameHint: 's', bind: true,
            }),
            target: { line: input.line.line },
          };
        } else {
          const synthesis = synthesizeSlot([input.pick], 'plane', undefined, []);
          if (!synthesis) {
            return;
          }
          // The plane argument is ONE SceneObject — a multi-part
          // selection has no single-expression rendering.
          if (synthesis.spec.parts.length !== 1) {
            res.status(422).json({ success: false, reason: 'the split plane must be a single face selection' });
            return;
          }
          const part = foldSynthesis(synthesis);
          importSet.add('plane');
          so.plane = { kind: 'selector', part };
        }
      }
      if (request.splitCut) {
        // A surface or a curve: whole by call site, or its faces or edges
        // synthesized together against the pre-statement scene into the
        // one selector the cut argument is.
        const inputs = request.splitCut;
        const picks = await OperandInputs.resolve(
          inputs, SplitCutInputs.kindOf(inputs, await ctx.currentCallees()), { producers, merge: mergeProducer },
          synthesizeRepickedRow('split', 'a re-picked cut lives in a different file than the edited statement', {
            multi: SplitCutInputs.NOT_ONE, chains: [],
          }),
        );
        if (!picks) {
          return;
        }
        const cut = SplitCutInputs.one(picks);
        if ('error' in cut) {
          res.status(422).json({ success: false, reason: cut.error });
          return;
        }
        so.cut = cut;
      }
      // A re-picked statement of the other tab's kind is refused before
      // anything is synthesized; a target kept as written is the statement's own.
      const mode = request.splitMode ?? 'solid';
      const statements = mode === 'face'
        ? (request.splitFaceTargets ?? []).map(target => target.kind === 'statement' ? target : null)
        : (request.splitTargets ?? []).map(target => target.kind === 'feature' ? target.loc : null);
      const callees = await ctx.currentCallees();
      const refusal = SplitTargets.kindRefusal(mode, statements, loc => callees.product(loc));
      if (refusal) {
        res.status(422).json({ success: false, reason: refusal });
        return;
      }
      if (request.splitFaceTargets) {
        // The faces divided: the statement's own kept by their place,
        // surfaces bound by call site, faces synthesized together against
        // the pre-statement scene as a surface tool's face row is.
        const targets = await OperandInputs.resolveElements(
          request.splitFaceTargets, 'surface', { producers, merge: mergeProducer },
          synthesizeRepickedRow(SplitTargets.SYNTHESIS, 'a re-picked target lives in a different file than the edited statement'),
        );
        if (!targets) {
          return;
        }
        so.targets = targets;
      }
      if (request.splitTargets) {
        so.targets = request.splitTargets.map(target => target.kind === 'verbatim'
          ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
          : {
            kind: 'feature' as const,
            producer: mergeProducer({
              line: target.loc.line, column: target.loc.column,
              featureType: 'feature', nameHint: 'f', bind: true,
            }),
          });
      }
    }
    if (request.feature === 'rotate') {
      const ro = edit.rotate!;
      if (request.rotateAxis) {
        const input = request.rotateAxis;
        let axis: RotateEditAxis | null;
        if (input.kind === 'keep') {
          axis = { kind: 'keep' };
        } else if (input.kind !== 'edge') {
          axis = AxisInputs.bind(input, mergeProducer);
        } else {
          const synthesis = synthesizeSlot([input.pick], 'revolve', undefined, []);
          if (!synthesis) {
            return;
          }
          // The axis argument is ONE SceneObject — a multi-part
          // selection has no single-expression rendering.
          if (synthesis.spec.parts.length !== 1) {
            res.status(422).json({ success: false, reason: 'a rotate axis must be a single edge selection' });
            return;
          }
          const part = foldSynthesis(synthesis);
          importSet.add('axis');
          axis = { kind: 'selector', part };
        }
        ro.axis = axis;
      }
      if (request.rotateTargets) {
        ro.targets = request.rotateTargets.map(target => target.kind === 'verbatim'
          ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
          : {
            kind: 'feature' as const,
            producer: mergeProducer({
              line: target.loc.line, column: target.loc.column,
              featureType: 'feature', nameHint: 'f', bind: true,
            }),
          });
      }
    }
    if (request.feature === 'translate' && request.translateTargets) {
      edit.translate!.targets = request.translateTargets.map(target => target.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
        : {
          kind: 'feature' as const,
          producer: mergeProducer({
            line: target.loc.line, column: target.loc.column,
            featureType: 'feature', nameHint: 'f', bind: true,
          }),
        });
    }
    if (request.feature === 'plane' && request.planeBases) {
      const bases: NonNullable<NonNullable<FeatureStatementEditTarget['plane']>['bases']> = [];
      for (const input of request.planeBases) {
        if (input.kind === 'verbatim') {
          bases.push({ kind: 'verbatim', sourceIndex: input.sourceIndex });
        } else if (input.kind === 'standard') {
          bases.push({ kind: 'standard', plane: input.plane });
        } else if (input.kind === 'plane' || input.kind === 'wire') {
          bases.push({
            kind: input.kind,
            producer: mergeProducer({
              line: input.loc.line, column: input.loc.column,
              featureType: input.kind === 'plane' ? 'plane' : 'wire',
              nameHint: input.kind === 'plane' ? 'p' : 'e',
              bind: true,
            }),
          });
        } else {
          // Picks synthesize ONE AT A TIME — the kernel groups picks by
          // (producer, bucket), and a batched call would merge same-bucket
          // faces into one part, destroying the per-base arity.
          const synthesis = synthesizeSlot([input.pick], 'plane', undefined, []);
          if (!synthesis) {
            return;
          }
          // A base is ONE SceneObject — a multi-part selection has no
          // single-expression rendering.
          if (synthesis.spec.parts.length !== 1) {
            res.status(422).json({ success: false, reason: 'a plane base must be a single face or edge selection' });
            return;
          }
          bases.push({ kind: 'selector', part: foldSynthesis(synthesis) });
        }
      }
      edit.plane!.bases = bases;
    }
    if (request.sketchPicks) {
      // The 2D branch of synthesis: sketch-edge picks resolve through the
      // sketch's own edge index, so the re-picked targets render exactly
      // like the create dialog's — accessors, or an induced edge filter
      // (a slot's single source renders as its bare variable).
      const synthesis = fluidCadServer.synthesizeSketchApplyFeature(
        request.sketchPicks,
        request.feature === 'fillet' ? 'fillet'
          : request.feature === 'text' ? 'text' : 'offset',
        request.value,
        { ...synthOptions, offset: request.offset },
      );
      if (!synthesis) {
        res.status(404).json({ success: false, reason: 'No rendered scene' });
        return;
      }
      if (!synthesis.ok) {
        res.status(422).json({ success: false, reason: synthesis.reason });
        return;
      }
      // A text path must be ONE whole geometry referenced by a bare
      // variable — a project kernel predating the 'text' kind falls
      // through to its accessor synthesis and returns forms the text
      // build cannot consume; refuse those honestly.
      if (request.feature === 'text' && !/^[A-Za-z_$][\w$]*$/.test(synthesis.args)) {
        res.status(422).json({
          success: false,
          reason: "the project's FluidCAD version does not support picking a text path — update its fluidcad dependency",
        });
        return;
      }
      foldSynthesis(synthesis);
      synthesizedArgs = synthesis.args;
      alternatives = synthesis.alternatives;
      // The user's expression text wins only when it differs from what
      // the picks synthesize — the create path's contract.
      rawArgs = rawArgs !== undefined && rawArgs !== synthesis.args ? rawArgs : undefined;
    }
    if (request.projectSketches && request.projectSketches.length > 0) {
      // Whole-sketch sources bind as sketch producers rendered bare,
      // after the re-picked selectors; the expression row shows the
      // names the rewrite allocates.
      const sketchProducers = request.projectSketches.map(loc => mergeProducer({
        line: loc.line, column: loc.column, featureType: 'sketch', nameHint: 's', bind: true,
      }));
      for (const producer of sketchProducers) {
        parts.push({ producer, accessor: '', indices: null, filterArgs: null });
      }
      const producerVars = await allocateProducerVars(producers, code, await ctx.currentCallees());
      const sketchArgs = sketchProducers.map((producer, i) => producerVars[producer] ?? `s${i === 0 ? '' : i + 1}`);
      const withSketches = (own: string | undefined): string =>
        [own ?? '', ...sketchArgs].filter(arg => arg !== '').join(', ');
      const ownArgs = synthesizedArgs;
      synthesizedArgs = withSketches(ownArgs);
      alternatives = alternatives.map(withSketches);
      rawArgs = rawArgs !== undefined && rawArgs !== synthesizedArgs ? rawArgs : undefined;
    }
    if (request.feature === 'boolean' && request.booleanTargets) {
      // Every re-picked target is a bound feature producer; keeps stay
      // text-addressed by their position in the statement.
      edit.boolean!.targets = request.booleanTargets.map(target => target.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
        : {
          kind: 'feature' as const,
          producer: mergeProducer({
            line: target.loc.line, column: target.loc.column,
            featureType: 'feature', nameHint: 'f', bind: true,
          }),
        });
    }
    if (request.feature === 'intersection-curve' && request.intersectionCurve) {
      // Each re-picked argument: whole surfaces bound by call site, its faces
      // synthesized together against the pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.intersectionCurve.rows, INTERSECTION_CURVE_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('intersection-curve', 'a re-picked face lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      edit.intersectionCurve = rows;
    }
    if (request.feature === 'projected-curve' && request.projectedCurve) {
      // Each re-picked row: whole sketches, curves and surfaces bound by
      // call site, a row's edges or faces synthesized together against the
      // pre-statement scene; a new direction a literal, a bound statement,
      // or a picked edge or face synthesized on its own.
      const target = edit.projectedCurve!;
      const synthesizePicks = synthesizeRepickedRow(
        'projected-curve', 'a re-picked edge or face lives in a different file than the edited statement',
      );
      const rows = await OperandInputs.resolveRowEdits(
        request.projectedCurve.rows, PROJECTED_CURVE_ROWS.kinds, { producers, merge: mergeProducer }, synthesizePicks,
      );
      if (!rows) {
        return;
      }
      Object.assign(target, rows);
      const direction = request.projectedCurve.direction;
      if (direction && direction.kind !== 'cleared') {
        const spec = await DirectionInputs.resolve(direction, mergeProducer, synthesizePicks, reason => {
          res.status(422).json({ success: false, reason });
        });
        if (!spec) {
          return;
        }
        target.direction = spec;
      }
    }
    if (request.feature === 'offset-curve' && request.offsetCurve) {
      // Each re-picked row: whole sketches, curves and surfaces bound by
      // call site, a row's edges or faces synthesized together against the
      // pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.offsetCurve.rows, OFFSET_CURVE_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('offset-curve', 'a re-picked edge or face lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.offsetCurve!, rows);
    }
    if (request.feature === 'thicken' && request.thicken) {
      // The re-picked surfaces: whole surfaces bound by call site, faces of
      // surfaces and solids synthesized together against the pre-statement
      // scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.thicken.rows, THICKEN_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('thicken', 'a re-picked face lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.thicken!, rows);
    }
    if (request.feature === 'offset-surface' && request.offsetSurface) {
      // The new list of faces: the statement's own kept by their place,
      // whole surfaces bound by call site, faces of bodies synthesized
      // together against the pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.offsetSurface.rows, OFFSET_SURFACE_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('offset-surface', 'a re-picked face lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.offsetSurface!, rows);
    }
    if (request.feature === 'delete-face' && request.deleteFace) {
      // The new list of faces: the statement's own kept by their place,
      // faces of bodies synthesized together under the tool's own kind
      // against the pre-statement scene, a statement naming faces bound by
      // call site.
      const rows = await OperandInputs.resolveRowEdits(
        request.deleteFace.rows, DELETE_FACE_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('delete-face', 'a re-picked face lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.deleteFace!, rows);
    }
    if (request.feature === 'bend' && request.bend) {
      // The new list of lines: the statement's own kept by their place, a
      // line of a sketch by its sketch and its own statement (exported from
      // the sketch before the statement is written), a curve bound by call
      // site, straight edges of a body synthesized together as a composite
      // curve's are (`operandRowSynthesis`), against the pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.bend.rows, BEND_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow(COMPOSITE_CURVE_FEATURE, 'a re-picked line lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.bend!, rows);
    }
    if (request.feature === 'jog' && request.jog) {
      // The new line: the statement's own kept by its place, a line of a
      // sketch by its sketch and its own statement (exported from the sketch
      // before the statement is written), a curve bound by call site, a
      // straight edge of a body synthesized as a bend's lines are, against
      // the pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.jog.rows, JOG_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow(COMPOSITE_CURVE_FEATURE, 'a re-picked line lives in a different file than the edited statement'),
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.jog!, rows);
    }
    if (request.feature === COMPOSITE_CURVE_FEATURE && request.compositeCurve) {
      // The new list of pieces, in its order: a piece the statement keeps
      // by its place, a whole sketch or curve bound by call site, an edge
      // synthesized on its own against the pre-statement scene.
      const rows = await OperandInputs.resolveRowEdits(
        request.compositeCurve.rows, COMPOSITE_CURVE_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow(COMPOSITE_CURVE_FEATURE, 'a re-picked edge lives in a different file than the edited statement'),
        COMPOSITE_CURVE_ROWS.ordered,
      );
      if (!rows) {
        return;
      }
      edit.compositeCurve = rows;
    }
    /** How a re-picked vertex is named as a point, against the pre-statement scene. */
    const pointSynthesis: PointSynthesisContext = {
      server: fluidCadServer,
      code,
      callees: ctx.currentCallees,
      before: before ?? undefined,
      refuse: (status, reason, pick) => {
        res.status(status).json({ success: false, reason, ...(pick !== undefined ? { pick } : {}) });
      },
    };
    /** Refuses the request when a re-picked end or point lives in another file than the edited statement; whether it did. */
    const repickedElsewhere = (files: string[], crossFile: string): boolean => {
      if (files.every(file => normalizePath(file) === normalizePath(request.target.filePath))) {
        return false;
      }
      res.status(422).json({ success: false, reason: crossFile });
      return true;
    };
    if (request.feature === 'fill' && request.fill) {
      // Each re-picked row: the statement's own operands kept by their
      // place, whole sketches, curves and surfaces bound by call site, the
      // boundary's edges and the adjacent faces synthesized together, each
      // guide edge on its own and each guide vertex through the point
      // synthesis, against the pre-statement scene.
      const crossFile = 'a re-picked edge, face or vertex lives in a different file than the edited statement';
      const rows = await OperandInputs.resolveRowEdits<FillRow, FillGuideRow>(
        request.fill.rows, FILL_ROWS.kinds, { producers, merge: mergeProducer },
        synthesizeRepickedRow('fill', crossFile),
        FILL_ROWS.ordered,
        async vertices => {
          const files: string[] = [];
          const points = await EndInputs.points(vertices, { merge: mergeProducer, parts, imports: importSet, files }, pointSynthesis);
          return points && !repickedElsewhere(files, crossFile) ? points : null;
        },
      );
      if (!rows) {
        return;
      }
      Object.assign(edit.fill!, rows);
    }
    if (request.feature === 'flange' && request.flange) {
      // The re-picked edges, synthesized together as the create does (a
      // whole outline named by its accessor), and a picked target face, one
      // selector part named as a plane's base is, against the pre-statement
      // scene; a target plane bound by call site.
      const flange = edit.flange!;
      if (request.flange.edges) {
        const parts = synthesizeRepickedRow(FlangePicks.EDGES, FLANGE_PICKS.edges.repicked)(request.flange.edges);
        if (!parts) {
          return;
        }
        flange.edges = parts;
      }
      const target = request.flange.upTo;
      if (target?.kind === 'face') {
        const part = synthesizeRepickedRow(
          FlangePicks.TARGET, FLANGE_PICKS.target.repicked, { multi: FLANGE_PICKS.target.multi, chains: [] },
        )([target.pick])?.[0] ?? null;
        if (part === null) {
          return;
        }
        flange.upTo = { kind: 'selector', part };
      } else if (target?.kind === 'plane') {
        flange.upTo = { kind: 'plane', producer: FlangePicks.planeProducer(target.loc, mergeProducer) };
      } else if (target?.kind === 'standard') {
        flange.upTo = { kind: 'standard', plane: target.plane };
      }
    }
    if (request.feature === 'contour-flange' && request.contourFlange) {
      // Another profile sketch bound by call site; the re-picked edges
      // synthesized together as the create does, against the pre-statement
      // scene — an empty list makes it one that starts a part.
      const contourFlange = edit.contourFlange!;
      if (request.contourFlange.profile) {
        contourFlange.profile = { kind: 'sketch', producer: sketchRef(request.contourFlange.profile, 's') };
      }
      const edges = request.contourFlange.edges;
      if (edges && edges.length > 0) {
        const parts = synthesizeRepickedRow(FlangePicks.EDGES, FLANGE_PICKS.edges.repicked)(edges);
        if (!parts) {
          return;
        }
        contourFlange.edges = parts;
      } else if (edges) {
        contourFlange.edges = [];
      }
    }
    if (request.feature === 'lofted-flange' && request.loftedFlange) {
      // Another sketch for either profile, bound by call site.
      const loftedFlange = edit.loftedFlange!;
      for (const slot of ['profile', 'second'] as const) {
        const loc = request.loftedFlange[slot];
        if (loc) {
          loftedFlange[slot] = { kind: 'sketch', producer: sketchRef(loc, 's') };
        }
      }
    }
    if (request.feature === 'hem' && request.hem?.edges) {
      // The re-picked edges, synthesized together as the create does (a
      // whole outline named by its accessor), against the pre-statement
      // scene.
      const parts = synthesizeRepickedRow(FlangePicks.EDGES, FLANGE_PICKS.edges.repicked)(request.hem.edges);
      if (!parts) {
        return;
      }
      edit.hem!.edges = parts;
    }
    if (request.feature === 'unbend' && request.unbend) {
      // The re-picked bend faces, synthesized together as the create does,
      // and a re-picked fixed face on its own, against the pre-statement
      // scene.
      if (request.unbend.bends) {
        const parts = synthesizeRepickedRow(UnbendPicks.BENDS, UNBEND_PICKS.bends.repicked)(request.unbend.bends);
        if (!parts) {
          return;
        }
        edit.unbend!.bends = parts;
      }
      if (request.unbend.fixed) {
        const part = synthesizeRepickedRow(
          UnbendPicks.FIXED, UNBEND_PICKS.fixed.repicked, { multi: UNBEND_PICKS.fixed.multi, chains: [] },
        )([request.unbend.fixed])?.[0] ?? null;
        if (part === null) {
          return;
        }
        edit.unbend!.fixed = part;
      }
    }
    if (request.feature === 'bridge' && request.bridge) {
      // Each new end: a curve's start or end bound by call site, an edge's
      // synthesized on its own and a vertex through the point synthesis,
      // against the pre-statement scene.
      const slots = (['from', 'to'] as const).filter(slot => request.bridge![slot] !== undefined);
      const files: string[] = [];
      const ends = await EndInputs.resolve(slots.map(slot => request.bridge![slot]!), {
        merge: mergeProducer, parts, imports: importSet, files,
      }, { ...pointSynthesis, feature: 'bridge' });
      if (!ends) {
        return;
      }
      if (repickedElsewhere(files, 'a re-picked end lives in a different file than the edited statement')) {
        return;
      }
      slots.forEach((slot, i) => {
        edit.bridge![slot] = ends[i];
      });
    }
    if (request.feature === 'color' && request.colorTargets) {
      // The Solid tab's list, the boolean's way; an empty list makes the
      // paint implicit again.
      edit.color!.targets = request.colorTargets.map(target => target.kind === 'verbatim'
        ? { kind: 'verbatim' as const, sourceIndex: target.sourceIndex }
        : {
          kind: 'feature' as const,
          producer: mergeProducer({
            line: target.loc.line, column: target.loc.column,
            featureType: 'feature', nameHint: 'f', bind: true,
          }),
        });
    }

    const spec: ApplyFeatureEditSpec = {
      feature: request.feature,
      value: request.value,
      offset: request.offset,
      rawArgs,
      filePath: request.target.filePath,
      producers,
      parts,
      imports: [...importSet],
      edit,
      newVariables,
      // Applying an edit lifts the breakpoint the double-click placed —
      // inside the same transform, so it can't race the rewrite — and the
      // model runs on (to the next pending stop, or its tip). The sketch
      // retarget opens without a double-click, so it has no breakpoint to
      // lift (and must not touch ones the user placed); neither do the
      // sheet metal rules, whose dialog picks nothing and pauses nothing.
      clearBreakpoints: request.feature !== 'sketch' && request.feature !== 'sheet-metal-rules'
        ? (fluidCadServer.getActiveBreakpoint?.() ?? true)
        : false,
    };
    // Truthful preview: parse the live buffer and render the exact
    // statement the transform will write, with the same variable names
    // the transform's binding walk allocates. Refusals (a reshaped
    // statement, a stale expectedStatement, a bad source list) surface
    // here, before any edit is sent.
    let statement: string | undefined;
    if (code) {
      const parsed = await parseFeatureStatement(code, request.edit.line);
      if (parsed.ok === false) {
        res.status(422).json({ success: false, reason: parsed.reason });
        return;
      }
      if (edit.expectedStatement !== undefined && parsed.statement !== edit.expectedStatement) {
        res.status(422).json({
          success: false,
          reason: 'the statement changed since the dialog opened — re-open it to edit the current code',
        });
        return;
      }
      // A re-picked split seed renders as its sketch export, which only
      // exists once the transform stages it — the same dry run here, so
      // the preview shows the name the apply writes.
      const staged = spec.feature === 'loft'
        ? await LoftConnections.prepare(code, spec)
        : spec.feature === 'hole'
          ? await HolePlacements.prepare(code, spec, ctx.applyEdit)
          : spec.feature === 'split'
            ? await SplitSeeds.prepare(code, spec)
            : spec.feature === 'bridge'
              ? await BridgeEnds.prepare(code, spec)
              : spec.feature === 'fill'
                ? await FILL_EXPORTS.prepare(code, spec)
                : spec.feature === 'bend'
                ? await BEND_EXPORTS.prepare(code, spec)
                : spec.feature === 'jog'
                ? await JOG_EXPORTS.prepare(code, spec)
                : SurfaceProfiles.needsStaging(spec)
                ? await SurfaceProfiles.prepare(code, spec)
                : { code, spec };
      if ('error' in staged) {
        res.status(422).json({ success: false, reason: staged.error });
        return;
      }
      const vars = await allocateProducerVars(staged.spec.producers, staged.code, await ctx.currentCallees());
      const rendered = renderEditedStatement(parsed.parsed, staged.spec, i => vars[i] ?? null);
      if ('error' in rendered) {
        res.status(422).json({ success: false, reason: rendered.error });
        return;
      }
      statement = rendered.statement;
    }
    if (preview === true) {
      res.json({
        success: true,
        preview: statement,
        args: synthesizedArgs,
        alternatives: alternatives.length > 0 ? alternatives : undefined,
      });
      return;
    }
    await dispatcher.dispatch(res, spec, { success: true, preview: statement });
  } catch (err: any) {
    res.status(500).json({ success: false, reason: err?.message ?? String(err) });
  }
}
