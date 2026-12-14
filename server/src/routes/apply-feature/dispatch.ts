// POST /apply-feature: validate the request-wide fields, then hand the body to the feature branch it names.

import type { Router } from 'express';
import { normalizePath } from '../../normalize-path.ts';
import { validateSketchLoc, type SketchLoc } from './locations.ts';
import { validateNewVariables } from './validate/common.ts';
import { handleStatementEdit } from './handlers/statement-edit.ts';
import { handleExtrude } from './handlers/extrude.ts';
import { handleRib } from './handlers/rib.ts';
import { handleHole } from './handlers/hole.ts';
import { handleSweep } from './handlers/sweep.ts';
import { handleWrap } from './handlers/wrap.ts';
import { handleRevolve } from './handlers/revolve.ts';
import { handleHelix } from './handlers/helix.ts';
import { handleIntersectionCurve } from './handlers/intersection-curve.ts';
import { handleProjectedCurve } from './handlers/projected-curve.ts';
import { handleOffsetCurve } from './handlers/offset-curve.ts';
import { handleBridge } from './handlers/bridge.ts';
import { handleSheetMetalRules } from './handlers/sheet-metal-rules.ts';
import { handleTab } from './handlers/tab.ts';
import { handleFlange } from './handlers/flange.ts';
import { handleContourFlange } from './handlers/contour-flange.ts';
import { handleLoftedFlange } from './handlers/lofted-flange.ts';
import { handleHem } from './handlers/hem.ts';
import { handleCutout } from './handlers/cutout.ts';
import { handleRebend, handleUnbend } from './handlers/unbend.ts';
import { handleFlatPattern } from './handlers/flat-pattern.ts';
import { handleCompositeCurve } from './handlers/composite-curve.ts';
import { handleThicken } from './handlers/thicken.ts';
import { handleOffsetSurface } from './handlers/offset-surface.ts';
import { handleFill } from './handlers/fill.ts';
import { handleDeleteFace } from './handlers/delete-face.ts';
import { handleBend } from './handlers/bend.ts';
import { handleJog } from './handlers/jog.ts';
import { handleLoft } from './handlers/loft.ts';
import { handlePlane } from './handlers/plane.ts';
import { handleRepeat } from './handlers/repeat.ts';
import { handleCopy } from './handlers/copy.ts';
import { handleMirror } from './handlers/mirror.ts';
import { handleSection } from './handlers/section.ts';
import { handleSplit } from './handlers/split.ts';
import { handleRotate } from './handlers/rotate.ts';
import { handleTranslate } from './handlers/translate.ts';
import { handleBoolean } from './handlers/boolean.ts';
import { handleColor } from './handlers/color.ts';
import { handlePlaneSketch } from './handlers/plane-sketch.ts';
import { handleProject } from './handlers/project.ts';
import { handleConnector } from './handlers/connector.ts';
import { handleExpose } from './handlers/expose.ts';
import { handleSketchEntities } from './handlers/sketch-entities.ts';
import { handleSelectorFeature } from './handlers/selector-feature.ts';
import { handleCustomFeature } from './handlers/custom-feature.ts';
import type { ApplyFeatureRequestContext, ApplyFeatureServices } from './context.ts';
import { COMPOSITE_CURVE_FEATURE, FeatureCallees } from '../../apply-feature-edit/index.ts';

export function registerApplyFeatureEndpoint(router: Router, services: ApplyFeatureServices): void {
  // Synthesize the selector expressions for the picked edges and relay the
  // edit spec to the editor extension, which owns the live buffer.
  // `preview: true` runs synthesis only (backs the expression field);
  // `selectorOverride` replaces the argument list with user-edited text.
  router.post('/apply-feature', async (req, res) => {
    const { feature, value, preview, selectorOverride } = req.body ?? {};

    // Declarations a dialog expression field committed (`myVar = 50`) —
    // written directly before the statement by the transform.
    const nvResult = validateNewVariables(req.body?.newVariables);
    if ('error' in nvResult) {
      res.status(400).json({ error: nvResult.error });
      return;
    }
    const newVariables = nvResult.newVariables;

    // The timeline's active part: the part() statement whose callback body
    // receives the created statement when no input pins a scope. The creates
    // that can be built from sketches, planes, axes and wires alone forward
    // it — sketch, plane, helix, extrude, revolve, sweep, loft, rib — and the
    // transform homes them there when those inputs are declared at the top
    // level. Picked geometry and solid targets always pin their own scope,
    // so the field would be inert on every other create.
    let activePartLoc: SketchLoc | null = null;
    if (req.body?.activePart !== undefined && req.body?.activePart !== null) {
      activePartLoc = validateSketchLoc(req.body.activePart);
      if (!activePartLoc) {
        res.status(400).json({ error: 'activePart must be {filePath, line, column} of the part statement' });
        return;
      }
    }
    // Cross-file guard: a stale active part from another buffer never
    // redirects an insertion in this one.
    const activePartFor = (filePath: string | null): { line: number; column: number } | undefined =>
      activePartLoc && filePath !== null
        && normalizePath(activePartLoc.filePath) === normalizePath(filePath)
        ? { line: activePartLoc.line, column: activePartLoc.column }
        : undefined;

    // The current buffer's custom feature callees, for the handlers' namers
    // and probes — resolved once, and only by a branch that synthesizes.
    let currentCallees: Promise<FeatureCallees> | null = null;
    const resolveCurrentCallees = (): Promise<FeatureCallees> => {
      if (!currentCallees) {
        const code = services.fluidCadServer.getCurrentCode();
        const filePath = services.fluidCadServer.getCurrentFileName();
        currentCallees = code && filePath
          ? services.callees.calleesFor(code, filePath)
          : Promise.resolve(FeatureCallees.BUILT_IN);
      }
      return currentCallees;
    };

    const ctx: ApplyFeatureRequestContext = {
      ...services, feature, value, preview, selectorOverride, newVariables, activePartLoc, activePartFor,
      currentCallees: resolveCurrentCallees,
    };

    // In-place statement edit (timeline double-click → edit dialog): the
    // statement at the location is re-parsed from the live buffer and its
    // dialog options replaced. Re-sourced slots (re-picked selections,
    // profiles, paths) synthesize selectors against the scene truncated to
    // the `before` boundary — the world the statement's arguments see.
    if (req.body?.edit !== undefined && req.body?.edit !== null) {
      await handleStatementEdit(ctx, req, res);
      return;
    }

    // Extrude's profile is a sketch statement, never a pick selection — the
    // transform re-verifies that the line holds a sketch() call. The optional
    // up-to-face target replaces the distance(s) as the call's first
    // argument: a picked face synthesizes a face selector, while
    // 'first-face'/'last-face' render as that literal — no pick involved,
    // the kernel resolves the face at build time.
    if (feature === 'extrude') {
      await handleExtrude(ctx, req, res);
      return;
    }

    if (feature === 'rib') {
      await handleRib(ctx, req, res);
      return;
    }

    // Hole places one cut per placement: existing connectors by statement,
    // sketch vertices through the vertex synthesis (an export the transform
    // authors), face/edge anchors as new connectors inside a part or bare
    // anchor expressions elsewhere.
    if (feature === 'hole') {
      await handleHole(ctx, req, res);
      return;
    }

    // Sweep composes a profile sketch with a path (a second sketch, or edge
    // picks synthesized into a selector) — no shared pick validation applies.
    if (feature === 'sweep') {
      await handleSweep(ctx, req, res);
      return;
    }

    // Wrap composes a sketch with a picked target face (synthesized into a
    // face selector). The sketch is always bound to a variable — wrap() takes
    // it as an explicit argument, never consuming the active sketch.
    if (feature === 'wrap') {
      await handleWrap(ctx, req, res);
      return;
    }

    // Revolve composes a profile sketch around an axis — a standard world
    // axis, an existing axis statement bound to a variable, or a picked edge
    // synthesized into `axis(<selector>)`.
    if (feature === 'revolve') {
      await handleRevolve(ctx, req, res);
      return;
    }

    // Helix builds a wire around an axis (a standard world axis, an existing
    // axis statement bound to a variable, or a picked edge synthesized into
    // `axis(<selector>)`) or on a cylindrical/conical face (its selector on
    // its own). It consumes no sketch, so there is no profile producer.
    if (feature === 'helix') {
      await handleHelix(ctx, req, res);
      return;
    }

    // The intersection curve — `intersect(first, second)` outside a sketch —
    // takes two rows of surface picks: a surface whole (its statement, bound
    // to a variable) or faces of bodies, each row's faces synthesized
    // together into selectors.
    if (feature === 'intersection-curve') {
      await handleIntersectionCurve(ctx, req, res);
      return;
    }

    // The projected curve — `project(source, target)` outside a sketch —
    // takes a row of curve picks and a row of surface picks, each a whole
    // object by its statement or edges / faces synthesized a row at a time,
    // then its mode, its direction (a literal, a statement, or a picked edge
    // or face synthesized on its own) and what it keeps.
    if (feature === 'projected-curve') {
      await handleProjectedCurve(ctx, req, res);
      return;
    }

    // The offset curve — `offset(distance, edges, { on: faces })` outside a
    // sketch — takes its distance, a row of curve picks and a row of surface
    // picks, each a whole object by its statement or edges / faces
    // synthesized a row at a time.
    if (feature === 'offset-curve') {
      await handleOffsetCurve(ctx, req, res);
      return;
    }

    // The bridge — `bridge(from, to)` — takes two ends, each an edge's or a
    // curve's start or end, or a picked vertex named by the point synthesis,
    // then the continuity at each end and the two magnitudes.
    if (feature === 'bridge') {
      await handleBridge(ctx, req, res);
      return;
    }

    // The sheet metal rules — `sheetMetal(thickness)` and its chains —
    // reference no geometry and open the part they are written in.
    if (feature === 'sheet-metal-rules') {
      await handleSheetMetalRules(ctx, req, res);
      return;
    }

    // The tab — `tab(profile)` — takes a sketch as an extrude does, a side
    // of its plane and an operation; its thickness is the rules', which it
    // brings along into a part that states none.
    if (feature === 'tab') {
      await handleTab(ctx, req, res);
      return;
    }

    // The flange — `flange(length, edge)` — takes one picked edge of a
    // wall, where its wall ends — a length, or a target as a mirror takes
    // its plane — and its chained options; its rules are the part's.
    if (feature === 'flange') {
      await handleFlange(ctx, req, res);
      return;
    }

    // The contour flange — `contourFlange(profile[, edges])` — takes a
    // sketch by call site, and along edges the picked edges of a wall as a
    // flange does; starting a part it brings the rules along into a part
    // that states none, as a tab does.
    if (feature === 'contour-flange') {
      await handleContourFlange(ctx, req, res);
      return;
    }

    // The lofted flange — `loftedFlange(a, b)` — takes its two profile
    // sketches by call site; it brings the rules along into a part that
    // states none, as a tab does.
    if (feature === 'lofted-flange') {
      await handleLoftedFlange(ctx, req, res);
      return;
    }

    // The hem — `hem(length, edges)`, or `hem(edges)` for a roll — takes
    // the picked edges of a wall as a flange does, and its chained options;
    // it has no operation, and its rules are the part's.
    if (feature === 'hem') {
      await handleHem(ctx, req, res);
      return;
    }

    // The cut-out — `cutout(profile)` — takes a sketch by call site as a
    // contour flange does, and a scope of solids as a tab does; it only
    // removes, and its rules are the part's.
    if (feature === 'cutout') {
      await handleCutout(ctx, req, res);
      return;
    }

    // The unbend — `unbend()`, or `unbend(<bends>)` — takes the curved
    // faces of the bends picked in the model, or none for every bend of the
    // part, and the face of a wall kept in place.
    if (feature === 'unbend') {
      await handleUnbend(ctx, req, res);
      return;
    }

    // The rebend — `rebend(<unbend>)` — takes the unbend it folds back by
    // call site, bound to its variable.
    if (feature === 'rebend') {
      await handleRebend(ctx, req, res);
      return;
    }

    // The flat pattern — `flatPattern(face)` — takes the face picked in the
    // model that lies on the bench; it may replace the part's statement.
    if (feature === 'flat-pattern') {
      await handleFlatPattern(ctx, req, res);
      return;
    }

    // The composite curve — `curve(...parts)` — takes one ordered row of
    // curve picks, each a whole object by its statement or an edge
    // synthesized on its own: every pick is an argument of its own, in the
    // order the curve is walked.
    if (feature === COMPOSITE_CURVE_FEATURE) {
      await handleCompositeCurve(ctx, req, res);
      return;
    }

    // The thicken — `thicken(thickness, surfaces)` — takes its thickness and
    // one row of surface picks, each a surface whole by its statement or
    // faces of surfaces and solids synthesized together, then
    // `.symmetric()`, the operation and the solids its scope names.
    if (feature === 'thicken') {
      await handleThicken(ctx, req, res);
      return;
    }

    // The offset surface — `offset(distance, ...faces)` outside a sketch —
    // takes its distance and one row of surface picks, each a surface whole
    // by its statement or faces of bodies synthesized together, every pick
    // an argument of its own.
    if (feature === 'offset-surface') {
      await handleOffsetSurface(ctx, req, res);
      return;
    }

    // The fill — `fill(...boundary)` — takes its boundary, a row of curve
    // picks, then how it meets the faces beside it, the faces to be
    // continuous with and its guides — curves and picked vertices — the
    // last two written as chains when they hold a pick.
    if (feature === 'fill') {
      await handleFill(ctx, req, res);
      return;
    }

    // The delete face — `deleteFace(...faces)` — takes one row of face
    // picks, synthesized together, every selector an argument of its own,
    // then what happens to the gap they leave, `.mode()` at cap and open.
    if (feature === 'delete-face') {
      await handleDeleteFace(ctx, req, res);
      return;
    }

    // The bend — `bend(lines)` — takes one row of curve picks: lines of
    // sketches drawn on a wall, each exported from its sketch, curves whole
    // or straight edges of a body — one bare, several as a list — then its
    // angle, flip, kept side, alignment, radius and K-factor as chains.
    if (feature === 'bend') {
      await handleBend(ctx, req, res);
      return;
    }

    // The jog — `jog(line, offset)` — takes one row holding one curve pick,
    // as a bend's lines row holds its lines, then its offset and its
    // measure, angle, flip, kept side, fixed length, radius and K-factor.
    if (feature === 'jog') {
      await handleJog(ctx, req, res);
      return;
    }

    // Loft takes an ordered list of profiles — sketches and picked faces
    // mixed freely, or a surface's curves, sketch entities and picked edges,
    // one argument each. Picks run synthesis ONE PROFILE AT A TIME: the
    // kernel groups picks by (producer, bucket), so a batched call would
    // merge same-bucket faces into one part and destroy profile order and
    // arity.
    if (feature === 'loft') {
      await handleLoft(ctx, req, res);
      return;
    }

    // Plane takes one base (offset) or two (mid) — standard planes, picked
    // faces/edges, or existing plane features, mixed freely. Picks run
    // synthesis one at a time like loft profiles, so each base keeps its own
    // selector part.
    if (feature === 'plane') {
      await handlePlane(ctx, req, res);
      return;
    }

    // Repeat replays one or more timeline features linearly, circularly,
    // mirrored, or rotated. The targets are feature statements bound to
    // variables; every axis reuses the revolve axis inputs (a picked edge
    // synthesizes `axis(<selector>)` — one selector part per direction),
    // the mirror plane the plane-base inputs (a picked face synthesizes
    // `plane(<selector>)`).
    if (feature === 'repeat') {
      await handleRepeat(ctx, req, res);
      return;
    }

    if (feature === 'copy' && req.body?.sketchEntities === undefined) {
      await handleCopy(ctx, req, res);
      return;
    }

    // The 3D mirror; the in-sketch form rides the sketchEntities branch below.
    if (feature === 'mirror' && req.body?.sketchEntities === undefined) {
      await handleMirror(ctx, req, res);
      return;
    }

    if (feature === 'rotate') {
      await handleRotate(ctx, req, res);
      return;
    }

    // Translate moves (or copies) solids by distances along X, Y and Z —
    // nothing to synthesize: the targets are bound feature statements.
    if (feature === 'translate') {
      await handleTranslate(ctx, req, res);
      return;
    }

    // A saved section view: one plane (the mirror's plane inputs), a name,
    // an offset and a flip. No target — it consumes nothing.
    if (feature === 'section') {
      await handleSection(ctx, req, res);
      return;
    }

    if (feature === 'boolean') {
      await handleBoolean(ctx, req, res);
      return;
    }

    // A split parts solids at a plane (the mirror's plane inputs, or a
    // sketched line exported from its sketch), keeping one side or both.
    if (feature === 'split') {
      await handleSplit(ctx, req, res);
      return;
    }

    // A colour paints whole objects (bound feature statements, the boolean's
    // target idiom) or picked faces (synthesized into selectors, the shell's).
    if (feature === 'color') {
      await handleColor(ctx, req, res);
      return;
    }

    // A pick-less sketch: no face selector — a sketch on an origin plane or
    // an existing plane() feature, landing in the active part's body unless
    // the plane pins it to its own. No synthesis is involved; `plane` picks an
    // origin target ('xy'/'xz'/'yz'), `planeRef` an existing plane statement by
    // call site (bound to a variable — `sketch(p, () => {})`), absent defaults
    // to xy.
    if (feature === 'sketch' && Array.isArray(req.body?.entities) && req.body.entities.length === 0) {
      await handlePlaneSketch(ctx, req, res);
      return;
    }

    // Project is the hybrid branch: the picks are ordinary 3D edges and faces
    // (synthesized like a fillet's), but the statement lands inside the body
    // of the sketch named by `sketch` — `project()` reads the sketch it is
    // called from. The transform binds the producers where they already live.
    if (feature === 'project') {
      await handleProject(ctx, req, res);
      return;
    }

    // Named connector (part files): the single pick is the connector's source
    // face/edge and `name` is the identifier the statement registers. The
    // kernel stamps the name and the enclosing part() call site into the
    // spec; the transform lands the statement inside that part's callback
    // body, before a trailing return.
    if (feature === 'connector') {
      await handleConnector(ctx, req, res);
      return;
    }

    // Named exposure (part files): the single pick is the exposure's source
    // face/edge and `name` is the identifier the statement registers under
    // `def.features.<name>`. Same rails as the connector arm — the kernel
    // stamps the name and the enclosing part() call site into the spec, the
    // transform lands the statement inside that part's callback body — minus
    // the frame adjustments (an exposure has no anchor/rotate/offset).
    if (feature === 'expose') {
      await handleExpose(ctx, req, res);
      return;
    }

    // A custom feature, named by its catalog id: its values checked against
    // its metadata, its picks synthesized per picker, its statement written
    // through its call shape with the builder imported from its module.
    if (feature === 'custom') {
      await handleCustomFeature(ctx, req, res);
      return;
    }

    // Sketch-edge picks (2D branch): 1 shapeId = 1 sketch edge, no sub refs.
    // Synthesis resolves them through the sketch edge index and the emitted
    // statement lands inside the sketch body via the same edit-spec transform.
    if (req.body?.sketchEntities !== undefined) {
      await handleSketchEntities(ctx, req, res);
      return;
    }

    await handleSelectorFeature(ctx, req, res);
  });
}
