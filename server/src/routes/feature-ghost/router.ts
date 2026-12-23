// The feature-ghost router: validates a ghost request and asks the server for the preview solids.

import { Router } from '../../http/router.ts';
import {
  BEND_ALIGN,
  BEND_DEFAULT_ANGLE,
  BEND_KEEP,
  BEND_ROWS,
  COMPOSITE_CURVE_FEATURE,
  COMPOSITE_CURVE_ROWS,
  DELETE_FACE_MODE,
  DELETE_FACE_ROWS,
  FILL_CONTINUITY,
  FILL_OPERATION,
  FILL_ROWS,
  FLANGE_DEFAULT_ANGLE,
  FIXED_LENGTH,
  JOG_DEFAULT_ANGLE,
  JOG_KEEP,
  JOG_MEASURE,
  JOG_ROWS,
  INTERSECTION_CURVE_ROWS,
  OFFSET_CURVE_ROWS,
  OFFSET_SURFACE_ROWS,
  PROJECTED_CURVE_ROWS,
  THICKEN_ROWS,
  type BendAlign,
  type BendKeep,
  type BendRow,
  type ChoiceSlot,
  type CompositeCurveRow,
  type DeleteFaceMode,
  type DeleteFaceRow,
  type FillContinuity,
  type FillGuideRow,
  type FillOp,
  type FillRow,
  type IntersectionCurveRow,
  type JogKeep,
  type JogMeasureWord,
  type JogRow,
  type OffsetCurveRow,
  type OffsetSurfaceRow,
  type PlaneRotationAxes,
  type ThickenRow,
} from '../../apply-feature-edit/index.ts';
import type {
  FeatureGhostRequest,
  FluidCadServer,
  HoleGhostRequest,
  GhostDirectionRef,
  GhostEndRef,
  GhostEntityRef,
  GhostExtrudeTargetRef,
  GhostFaceRef,
  GhostOperandRef,
  GhostPlaneBaseRef,
  GhostRepeatDirection,
} from '../../fluidcad-server/index.ts';
import { MAX_COPY_TARGETS, SplitTargets, validateRegionPicks } from '../apply-feature/index.ts';
import type { RegionPickSpec } from '../../apply-feature-edit/index.ts';
import { CONDITION_CHOICES, parseCondition, parseLoftConnections } from './loft.ts';
import { parseFlange, type RawFlange } from './flange.ts';
import { parseContourFlange, type RawContourFlange } from './contour-flange.ts';
import { parseLoftedFlange, type RawLoftedFlange } from './lofted-flange.ts';
import { parseHem, type RawHem } from './hem.ts';
import { parseCutout, type RawCutout } from './cutout.ts';
import { parseRebend, parseUnbend, type RawRebend, type RawUnbend } from './unbend.ts';
import {
  parseAxis,
  parseDirection,
  parseEndRef,
  parseEntityRefs,
  parseExclude,
  parseExtrudeTarget,
  parseFaceRefs,
  parseHelixSource,
  parseOperandRows,
  type GhostRows,
  parsePath,
  parsePickedProfile,
  parsePlaneBases,
  parseSections,
  parseSketchEntityRefs,
  parseSourceRefs,
  type GhostPickedProfileRef,
} from './refs.ts';
import {
  parseCopy,
  parseCopy2D,
  parseMirror,
  parseMirror2D,
  parseRepeat,
  parseRotate,
  parseTranslate,
  type RawCopy,
  type RawCopy2D,
  type RawMirror,
  type RawMirror2D,
  type RawRepeat,
  type RawRotate,
  type RawTranslate,
  parseSplit,
  type RawSplit,
} from './transforms.ts';
import { CustomGhostRoute, type GhostFeatureCatalog } from './custom.ts';
import { GhostSlots } from './slots.ts';
import { ValueScope } from './value-scope.ts';
import type { GlobalParamCatalog } from '../../global-params/catalog.ts';
import { isThin, isValueExpr, isValueExprOrNull, type ValueExpr } from './values.ts';
import {
  BAND_FEATURES, BRIDGE_CONTINUITIES, EXCLUDING_FEATURES, FEATURES, OPS, PLANE_TYPES, PROFILE_FEATURES, PROJECTION_KEEPS, PROJECTION_MODES, SHELL_JOINS, SURFACE_FEATURES, TAB_SIDES, WALL_FEATURES, WALL_OPS,
  SPLIT_KEEPS, type GhostBody,
} from './vocabulary.ts';

/**
 * Live geometry preview for the open feature dialog ("ghost"): the bodies an
 * extrude/revolve/loft/cut would sweep, meshed and returned to the requesting
 * client only. Nothing here writes code, scene state, or a broadcast — see
 * `FluidCadServer.featureGhost`.
 *
 * Its own small validator on purpose: the ghost body is a fraction of an
 * apply-feature payload, and the two must not drift into each other.
 *
 * `catalog` is where a custom feature's ghost (`feature: 'custom'`) looks
 * the feature up; without one, custom features draw no ghost.
 */
export type FeatureGhostRouterOptions = {
  /** The project's feature catalog: what a custom feature ghost names by id. */
  catalog?: GhostFeatureCatalog;
  /** The global-parameters catalog, so a dialog value reading an imported global previews (§2.8). */
  globals?: GlobalParamCatalog;
};

export function createFeatureGhostRouter(fluidCadServer: FluidCadServer, options: FeatureGhostRouterOptions = {}): Router {
  const router = new Router();

  router.post('/feature-ghost', async (req, res) => {
    const body = (req.body ?? {}) as GhostBody;

    if (body.feature === 'custom') {
      await CustomGhostRoute.handle(req.body ?? {}, res, fluidCadServer, options.catalog);
      return;
    }

    if (typeof body.feature !== 'string' || !FEATURES.includes(body.feature)) {
      res.status(400).json({ success: false, reason: 'Unsupported ghost feature' });
      return;
    }
    // Only the features that put material somewhere carry an op. A band's
    // direction is read off the geometry per edge rather than declared by the
    // dialog, a helix is a wire — it adds and removes nothing at all — and a
    // repeat or a copy inherits whatever its targets already do.
    const isBand = BAND_FEATURES.includes(body.feature);
    // The shell is a band's sibling: it hollows a solid already there, and
    // which way its walls go is the sign of its thickness, not an op.
    const isShell = body.feature === 'shell';
    const isHelix = body.feature === 'helix';
    // The intersection curve is a curve too: it reads its two rows of faces
    // and changes nothing.
    const isIntersectionCurve = body.feature === 'intersection-curve';
    // So is the projected curve: it throws its source row onto its target
    // row's faces.
    const isProjectedCurve = body.feature === 'projected-curve';
    // So is the offset curve: it runs beside its edges row on its { on }
    // row's faces.
    const isOffsetCurve = body.feature === 'offset-curve';
    // So is the bridge: it joins two ends.
    const isBridge = body.feature === 'bridge';
    // So is the composite curve: it joins its pieces as they are.
    const isCompositeCurve = body.feature === COMPOSITE_CURVE_FEATURE;
    // The thicken is NOT exempt: its solid is fused, cut or kept apart, as
    // its op says.
    const isThicken = body.feature === 'thicken';
    // The offset surface is exempt: it reads its faces row and leaves a
    // surface of its own beside them.
    const isOffsetSurface = body.feature === 'offset-surface';
    // So is the fill, which reads its own op below: it is joined to the
    // surfaces whose rim it runs along (the default) or kept apart, and
    // removes nothing.
    const isFill = body.feature === 'fill';
    // So is the delete face: it changes the bodies its faces belong to, in
    // place, as its mode says.
    const isDeleteFace = body.feature === 'delete-face';
    // So is the bend: it folds the sheet metal part its lines are on, in
    // place, adding and removing nothing.
    const isBend = body.feature === 'bend';
    // So is the jog: it steps the part its line is on, in place, adding
    // material only where the far side keeps its place.
    const isJog = body.feature === 'jog';
    // So is the hem: it joins the part its edges are on, and its op is
    // `add` or absent — its own check below.
    const isHem = body.feature === 'hem';
    // So is the cut-out: it only removes, and its op is `remove` or absent
    // — its own check below.
    const isCutout = body.feature === 'cutout';
    // So are the unbend and the rebend: they lay a part's bends flat and
    // fold them back, and name no op — their own checks below.
    const isUnbend = body.feature === 'unbend';
    const isRebend = body.feature === 'rebend';
    const isRepeat = body.feature === 'repeat';
    const isCopy = body.feature === 'copy';
    // The mirror is NOT exempt: its reflected bodies land the way its own op
    // says (fuse, cut, or standalone), so the dialog declares one.
    const isMirror = body.feature === 'mirror';
    // The rotate IS exempt: it moves (or copies) bodies, no boolean involved.
    const isRotate = body.feature === 'rotate';
    // So is its straight-line sibling.
    const isTranslate = body.feature === 'translate';
    // The split IS exempt too: it parts bodies, keeping one side or both.
    const isSplit = body.feature === 'split';
    const isPlane = body.feature === 'plane';
    // The 2D ops rework curves inside their sketch — there is no add/remove/new.
    const isOffset = body.feature === 'offset';
    const isFillet2D = body.feature === 'fillet2d';
    const isCopy2D = body.feature === 'copy2d';
    const isMirror2D = body.feature === 'mirror2d';
    // A hole is always a removal — no op to declare.
    const isHole = body.feature === 'hole';
    if (!isHole && !isBand && !isShell && !isHelix && !isIntersectionCurve && !isProjectedCurve && !isOffsetCurve && !isOffsetSurface && !isFill && !isDeleteFace && !isBend && !isJog && !isHem && !isCutout && !isUnbend && !isRebend && !isBridge && !isCompositeCurve && !isRepeat && !isCopy && !isRotate && !isTranslate && !isSplit && !isPlane
      && !isOffset && !isFillet2D && !isCopy2D && !isMirror2D && (typeof body.op !== 'string' || !OPS.includes(body.op))) {
      res.status(400).json({ success: false, reason: 'Invalid op' });
      return;
    }
    if (!isValueExprOrNull(body.distance) || !isValueExprOrNull(body.distance2)
      || !isValueExprOrNull(body.draft) || !isValueExprOrNull(body.angle)
      || !isValueExprOrNull(body.value) || !isValueExprOrNull(body.count)
      || !isThin(body.thin)
      || !isValueExprOrNull(body.extendStart) || !isValueExprOrNull(body.extendEnd)
      || !isValueExprOrNull(body.radius) || !isValueExprOrNull(body.endRadius)
      || !isValueExprOrNull(body.pitch) || !isValueExprOrNull(body.turns)
      || !isValueExprOrNull(body.height) || !isValueExprOrNull(body.startOffset)
      || !isValueExprOrNull(body.endOffset)
      || !isValueExprOrNull(body.offset) || !isValueExprOrNull(body.rotateX)
      || !isValueExprOrNull(body.rotateY) || !isValueExprOrNull(body.rotateZ)
      || !isValueExprOrNull(body.position) || !isValueExprOrNull(body.thickness)
      || !isValueExprOrNull(body.diameter) || !isValueExprOrNull(body.depth) || !isValueExprOrNull(body.tipAngle)
      || !isValueExprOrNull(body.counterbore?.diameter) || !isValueExprOrNull(body.counterbore?.depth)
      || !isValueExprOrNull(body.countersink?.diameter) || !isValueExprOrNull(body.countersink?.angle)) {
      res.status(400).json({ success: false, reason: 'Invalid dimension' });
      return;
    }
    // The slots a dialog may hold an expression in — checked for shape here,
    // resolved below once the scope is open (see GhostSlots).
    if (body.drill !== undefined && body.drill !== null && !GhostSlots.shaped(body.drill, literal => typeof literal === 'boolean')) {
      res.status(400).json({ success: false, reason: 'Invalid drill flag' });
      return;
    }
    const valueScope = ValueScope.parse(body.valueScope);
    if (valueScope === 'invalid') {
      res.status(400).json({ success: false, reason: 'Invalid value scope' });
      return;
    }
    let edgeRefs: GhostEntityRef[] | null = null;
    if (isBand) {
      edgeRefs = parseEntityRefs(body.edges);
      if (!edgeRefs || edgeRefs.length === 0) {
        res.status(400).json({ success: false, reason: 'Invalid edge selection' });
        return;
      }
    }
    let faceRefs: GhostFaceRef[] | null = null;
    // The join dropdown's slot: a kind, or an expression — checked for shape
    // here, resolved in the shell branch below once the scope is open.
    let shellJoin: unknown = 'arc';
    if (isShell) {
      faceRefs = parseFaceRefs(body.faces);
      if (!faceRefs || faceRefs.length === 0) {
        res.status(400).json({ success: false, reason: 'Invalid face selection' });
        return;
      }
      if (body.joinType !== undefined && body.joinType !== null) {
        if (!GhostSlots.shaped(body.joinType, literal => typeof literal === 'string' && SHELL_JOINS.includes(literal))) {
          res.status(400).json({ success: false, reason: 'Invalid join type' });
          return;
        }
        shellJoin = body.joinType;
      }
    }
    let sketchEntities: { shapeId: string }[] | null = null;
    if (isOffset || isFillet2D) {
      sketchEntities = parseSketchEntityRefs(body.entities);
      if (!sketchEntities) {
        res.status(400).json({ success: false, reason: 'Invalid edge selection' });
        return;
      }
    }
    const isLoft = body.feature === 'loft';
    // A profile feature's request for a surface in place of a solid. (The
    // answer's `surface` mark below is another thing: a reason worth showing.)
    if (body.surface !== undefined && body.surface !== null && typeof body.surface !== 'boolean') {
      res.status(400).json({ success: false, reason: 'Invalid surface flag' });
      return;
    }
    const hasSurfaceMode = SURFACE_FEATURES.includes(body.feature);
    const asksSurface = hasSurfaceMode && body.surface === true;
    let profileRef: { filePath: string; line: number } | null = null;
    // The profile can be picked on the model instead of a sketch: edges, the
    // profile of a surface — and an extrude's face, swept as it stands.
    let pickedProfile: GhostPickedProfileRef | null = null;
    if ((hasSurfaceMode && (body.profile?.kind === 'edges' || body.profile?.kind === 'curves'))
      || (body.feature === 'extrude' && body.profile?.kind === 'face')) {
      pickedProfile = parsePickedProfile(body.profile);
      if (!pickedProfile) {
        res.status(400).json({ success: false, reason: 'Invalid profile reference' });
        return;
      }
      // Asked for a surface, the kernel says what it refuses in the build's
      // words — a face among them — so nothing is refused for it here.
      if (pickedProfile.kind === 'face' && !asksSurface
        && ((Array.isArray(body.regions) && body.regions.length > 0) || (body.thin !== undefined && body.thin !== null))) {
        res.status(400).json({ success: false, reason: 'A face profile takes no regions and no thin offsets' });
        return;
      }
    } else if (PROFILE_FEATURES.includes(body.feature)) {
      const profile = body.profile;
      if (typeof profile?.filePath !== 'string' || typeof profile?.line !== 'number') {
        res.status(400).json({ success: false, reason: 'Invalid profile reference' });
        return;
      }
      profileRef = { filePath: profile.filePath, line: profile.line };
    }
    // The dialog's region picks — absent means every region. Validated by
    // the apply path's own rule so a ghost can't build what the apply refuses.
    let regions: RegionPickSpec[] | undefined;
    if (PROFILE_FEATURES.includes(body.feature) && (pickedProfile?.kind !== 'face' || asksSurface)
      && body.regions !== undefined && body.regions !== null) {
      const parsed = validateRegionPicks(body);
      if ('error' in parsed) {
        res.status(400).json({ success: false, reason: parsed.error });
        return;
      }
      regions = parsed.regions;
    }
    // The extrude's "Up to face" target — absent is the distance form. The
    // kernel ignores the distance fields beside it, so they may be null.
    let toFace: GhostExtrudeTargetRef | undefined;
    if (body.feature === 'extrude' && body.toFace !== undefined && body.toFace !== null) {
      const parsed = parseExtrudeTarget(body.toFace);
      if (!parsed) {
        res.status(400).json({ success: false, reason: 'Invalid face target' });
        return;
      }
      toFace = parsed;
    }
    // A sheet metal wall has no cut.
    if (WALL_FEATURES.includes(body.feature) && !WALL_OPS.includes(body.op as string)) {
      res.status(400).json({ success: false, reason: 'Invalid op' });
      return;
    }
    // The tab has one choice of side where an extrude has flags.
    const isTab = body.feature === 'tab';
    if (isTab && (typeof body.side !== 'string' || !TAB_SIDES.includes(body.side))) {
      res.status(400).json({ success: false, reason: 'Invalid side' });
      return;
    }
    // The flange's picked edges, where its walls end and its choices. Its
    // values resolve with every other below; the engine refuses what the
    // build would, and says why (422).
    const isFlange = body.feature === 'flange';
    let flange: RawFlange | null = null;
    if (isFlange) {
      const parsed = parseFlange(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      flange = parsed;
    }
    // The contour flange's picked edges (none starting a part) and its
    // choices; its values resolve with every other below.
    const isContourFlange = body.feature === 'contour-flange';
    let contourFlange: RawContourFlange | null = null;
    if (isContourFlange) {
      const parsed = parseContourFlange(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      contourFlange = parsed;
    }
    // The lofted flange's two sketches and its choices; its count and its
    // tolerance resolve with every other value below.
    const isLoftedFlange = body.feature === 'lofted-flange';
    let loftedFlange: RawLoftedFlange | null = null;
    if (isLoftedFlange) {
      const parsed = parseLoftedFlange(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      loftedFlange = parsed;
    }
    // The hem's picked edges and its words; its values resolve with every
    // other below. The kernel reads only the values its type uses, and
    // refuses what the build would, and says why (422).
    let hem: RawHem | null = null;
    if (isHem) {
      const parsed = parseHem(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      hem = parsed;
    }
    // The cut-out's profile sketch, its words and its scope; nothing of it
    // resolves. The kernel refuses what the build would, and says why (422).
    let cutout: RawCutout | null = null;
    if (isCutout) {
      const parsed = parseCutout(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      cutout = parsed;
    }
    // The unbend's picked bend faces and fixed face, the rebend's unbend;
    // the kernel refuses what the build would, and says why (422).
    let unbend: RawUnbend | null = null;
    if (isUnbend) {
      const parsed = parseUnbend(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      unbend = parsed;
    }
    let rebend: RawRebend | null = null;
    if (isRebend) {
      const parsed = parseRebend(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      rebend = parsed;
    }
    const isRib = body.feature === 'rib';
    let spineRef: { filePath: string; line: number } | null = null;
    let ribScope: { filePath: string; line: number }[] = [];
    if (isRib) {
      const spine = body.spine;
      if (typeof spine?.filePath !== 'string' || typeof spine?.line !== 'number') {
        res.status(400).json({ success: false, reason: 'Invalid spine reference' });
        return;
      }
      spineRef = { filePath: spine.filePath, line: spine.line };
      const scope = parseSourceRefs(body.scope ?? []);
      if (!scope || scope.length > MAX_COPY_TARGETS) {
        res.status(400).json({ success: false, reason: 'Invalid scope references' });
        return;
      }
      ribScope = scope;
    }
    let holeFrames: HoleGhostRequest['frames'] = [];
    let holeScope: { filePath: string; line: number }[] = [];
    // `.fasten(…)`: the next solid along each axis takes a tap-drill bore.
    const holeFasten = isHole && body.fasten !== undefined && body.fasten !== null;
    if (isHole) {
      const frames = parseHoleFrames(body.frames);
      if (!frames) {
        res.status(400).json({ success: false, reason: 'Invalid hole frames' });
        return;
      }
      holeFrames = frames;
      const scope = parseSourceRefs(body.scope ?? []);
      if (!scope || scope.length > MAX_COPY_TARGETS) {
        res.status(400).json({ success: false, reason: 'Invalid scope references' });
        return;
      }
      holeScope = scope;
    }
    const helixSource = isHelix ? parseHelixSource(body.source) : null;
    if (isHelix && !helixSource) {
      res.status(400).json({ success: false, reason: 'Invalid helix source' });
      return;
    }
    // Each row's picks in pick order — surfaces whole by call site, faces by
    // viewport address. A row with no pick has no curve to show yet.
    let intersectionRows: Record<IntersectionCurveRow, GhostOperandRef[]> | null = null;
    if (isIntersectionCurve) {
      intersectionRows = parseOperandRows(body, INTERSECTION_CURVE_ROWS.kinds);
      if (!intersectionRows) {
        res.status(400).json({ success: false, reason: 'Invalid intersection selections' });
        return;
      }
    }
    // The source row's curves and edges, the target row's surfaces and
    // faces, each in pick order; the mode and what is kept as their words;
    // the direction a direction slot's ref, or null for none. The engine
    // refuses a direction with mode 'normal', and says why (422).
    let projection: {
      source: GhostOperandRef[];
      target: GhostOperandRef[];
      mode: 'direction' | 'normal';
      direction: GhostDirectionRef | null;
      keep: 'nearest' | 'all';
    } | null = null;
    if (isProjectedCurve) {
      const rows = parseOperandRows(body, PROJECTED_CURVE_ROWS.kinds);
      if (!rows) {
        res.status(400).json({ success: false, reason: 'Invalid projection selections' });
        return;
      }
      const mode = PROJECTION_MODES.find(word => word === body.mode);
      const keep = PROJECTION_KEEPS.find(word => word === body.keep);
      if (!mode || !keep) {
        res.status(400).json({ success: false, reason: 'Invalid projection options' });
        return;
      }
      const direction = body.direction === null || body.direction === undefined ? null : parseDirection(body.direction);
      if (direction === null && body.direction !== null && body.direction !== undefined) {
        res.status(400).json({ success: false, reason: 'Invalid direction reference' });
        return;
      }
      projection = { ...rows, mode, direction, keep };
    }
    // The edges row's curves and edges and the { on } row's surfaces and
    // faces, each in pick order. The distance resolves with every other
    // value below; the engine refuses a zero one, and says why (422).
    let offsetRows: Record<OffsetCurveRow, GhostOperandRef[]> | null = null;
    if (isOffsetCurve) {
      offsetRows = parseOperandRows(body, OFFSET_CURVE_ROWS.kinds);
      if (!offsetRows) {
        res.status(400).json({ success: false, reason: 'Invalid offset selections' });
        return;
      }
    }
    // The pieces in pick order, the order the curve is walked in — sketches
    // and curves whole by call site, edges by viewport address. The engine
    // refuses pieces that fork, and says where (422).
    let compositeRows: Record<CompositeCurveRow, GhostOperandRef[]> | null = null;
    if (isCompositeCurve) {
      compositeRows = parseOperandRows(body, COMPOSITE_CURVE_ROWS.kinds);
      if (!compositeRows) {
        res.status(400).json({ success: false, reason: 'Invalid curve pieces' });
        return;
      }
    }
    // The surfaces row's surfaces and faces in pick order. The thickness
    // resolves with every other value below; the engine refuses a zero one
    // and a thickness past a bend, and says why (422).
    let thickenRows: Record<ThickenRow, GhostOperandRef[]> | null = null;
    if (isThicken) {
      thickenRows = parseOperandRows(body, THICKEN_ROWS.kinds);
      if (!thickenRows) {
        res.status(400).json({ success: false, reason: 'Invalid thicken surfaces' });
        return;
      }
    }
    // The faces row's surfaces and faces in pick order. The distance
    // resolves with every other value below; zero copies the faces, and the
    // engine refuses a distance past a bend, and says why (422).
    let offsetSurfaceRows: Record<OffsetSurfaceRow, GhostOperandRef[]> | null = null;
    if (isOffsetSurface) {
      offsetSurfaceRows = parseOperandRows(body, OFFSET_SURFACE_ROWS.kinds);
      if (!offsetSurfaceRows) {
        res.status(400).json({ success: false, reason: 'Invalid offset faces' });
        return;
      }
    }
    // The boundary row's pieces in pick order, the adjacent faces and the
    // guides — either row empty or absent when the fill has none — how the
    // fill meets the faces beside it, position when absent, and its op, a
    // join when absent. The engine refuses an open boundary and a surface
    // it cannot fit, and says why (422); a join it would refuse comes back
    // with the fill, marked approximate.
    let fill: { rows: GhostRows<FillRow, FillGuideRow>; continuity: FillContinuity; op: FillOp } | null = null;
    if (isFill) {
      const rows = parseOperandRows<FillRow, FillGuideRow>(body, FILL_ROWS.kinds, FILL_ROWS.optional);
      if (!rows) {
        res.status(400).json({ success: false, reason: 'Invalid fill picks' });
        return;
      }
      const continuity = FILL_CONTINUITY.fromRequest(body.continuity);
      if ('error' in continuity) {
        res.status(400).json({ success: false, reason: 'Invalid fill continuity' });
        return;
      }
      const op = FILL_OPERATION.fromRequest(body.op);
      if ('error' in op) {
        res.status(400).json({ success: false, reason: 'Invalid op' });
        return;
      }
      // At position the statement writes no `.adjacent(…)`: the preview
      // reads none either, whatever the row still holds.
      fill = { rows: continuity.value === 'g0' ? { ...rows, adjacent: [] } : rows, continuity: continuity.value, op: op.value };
    }
    // The faces row's picks in pick order — none previews nothing — and what
    // happens to the gap they leave, heal when absent. The engine resolves
    // the picks and answers a build refusal with the faces and the refusal
    // as `approximate`.
    let deleteFace: { rows: Record<DeleteFaceRow, GhostOperandRef[]>; mode: DeleteFaceMode } | null = null;
    if (isDeleteFace) {
      const rows = parseOperandRows(body, DELETE_FACE_ROWS.kinds, DELETE_FACE_ROWS.names);
      if (!rows) {
        res.status(400).json({ success: false, reason: 'Invalid delete face picks' });
        return;
      }
      const mode = DELETE_FACE_MODE.fromRequest(body.mode);
      if ('error' in mode) {
        res.status(400).json({ success: false, reason: 'Invalid delete face mode' });
        return;
      }
      deleteFace = { rows, mode: mode.value };
    }
    // The lines row's picks in pick order — a sketch line by its own
    // statement, a straight edge by its viewport address — the flip, the
    // side kept and the alignment, each its default when absent; the angle,
    // the radius and the K-factor resolve with every other value below. The
    // engine refuses what the build would, and says why (422).
    let bend: { rows: Record<BendRow, GhostOperandRef[]>; flip: boolean; keep: BendKeep; align: BendAlign } | null = null;
    if (isBend) {
      const rows = parseOperandRows(body, BEND_ROWS.kinds);
      if (!rows) {
        res.status(400).json({ success: false, reason: 'Invalid bend lines' });
        return;
      }
      if (body.flip !== undefined && body.flip !== null && typeof body.flip !== 'boolean') {
        res.status(400).json({ success: false, reason: 'Invalid bend flip' });
        return;
      }
      const keep = BEND_KEEP.fromRequest(body.keep);
      const align = BEND_ALIGN.fromRequest(body.align);
      if ('error' in keep || 'error' in align || !isValueExprOrNull(body.kFactor)) {
        res.status(400).json({ success: false, reason: 'Invalid bend options' });
        return;
      }
      bend = { rows, flip: body.flip === true, keep: keep.value, align: align.value };
    }
    // The line row's one pick — a sketch line by its own statement, a
    // straight edge by its viewport address — the measure, the flip, the side
    // kept and the fixed length, each its default when absent; the offset,
    // the angle, the radius and the K-factor resolve with every other value
    // below. The engine refuses what the build would, and says why (422).
    let jogged: { rows: Record<JogRow, GhostOperandRef[]>; measure: JogMeasureWord; flip: boolean; keep: JogKeep; fixedLength: boolean } | null = null;
    if (isJog) {
      const rows = parseOperandRows(body, JOG_ROWS.kinds);
      if (!rows || rows.line.length !== 1) {
        res.status(400).json({ success: false, reason: 'Invalid jog line' });
        return;
      }
      if (body.flip !== undefined && body.flip !== null && typeof body.flip !== 'boolean') {
        res.status(400).json({ success: false, reason: 'Invalid jog flip' });
        return;
      }
      const measure = JOG_MEASURE.fromRequest(body.measure);
      const keep = JOG_KEEP.fromRequest(body.keep);
      const fixedLength = FIXED_LENGTH.fromRequest(body.fixedLength);
      if ('error' in measure || 'error' in keep || 'error' in fixedLength || !isValueExprOrNull(body.kFactor)) {
        res.status(400).json({ success: false, reason: 'Invalid jog options' });
        return;
      }
      jogged = { rows, measure: measure.value, flip: body.flip === true, keep: keep.value, fixedLength: fixedLength.value };
    }
    // Each end as its row holds it, how the bridge meets each ('g1' when
    // left out), and each magnitude a value — 1 when left out — except at
    // an end met at 'g0', where the statement writes none: whatever its
    // field holds is not checked, and stands as 1 unless it reads as a
    // magnitude the engine takes. The engine refuses two ends at one point,
    // and says why (422).
    let bridge: {
      from: GhostEndRef;
      to: GhostEndRef;
      startContinuity: 'g0' | 'g1' | 'g2';
      endContinuity: 'g0' | 'g1' | 'g2';
    } | null = null;
    if (isBridge) {
      const from = parseEndRef(body.from);
      const to = parseEndRef(body.to);
      if (!from || !to) {
        res.status(400).json({ success: false, reason: 'Invalid bridge ends' });
        return;
      }
      const startContinuity = BRIDGE_CONTINUITIES.find(word => word === (body.startContinuity ?? 'g1'));
      const endContinuity = BRIDGE_CONTINUITIES.find(word => word === (body.endContinuity ?? 'g1'));
      if (!startContinuity || !endContinuity) {
        res.status(400).json({ success: false, reason: 'Invalid bridge continuity' });
        return;
      }
      if ((startContinuity !== 'g0' && !isValueExprOrNull(body.startMagnitude))
        || (endContinuity !== 'g0' && !isValueExprOrNull(body.endMagnitude))) {
        res.status(400).json({ success: false, reason: 'Invalid dimension' });
        return;
      }
      bridge = { from, to, startContinuity, endContinuity };
    }
    const axis = body.feature === 'revolve' ? parseAxis(body.axis) : null;
    if (body.feature === 'revolve' && !axis) {
      res.status(400).json({ success: false, reason: 'Invalid axis reference' });
      return;
    }
    const path = body.feature === 'sweep' ? parsePath(body.path) : null;
    if (body.feature === 'sweep' && !path) {
      res.status(400).json({ success: false, reason: 'Invalid path reference' });
      return;
    }
    const sections = isLoft ? parseSections(body.profiles) : [];
    const guides = isLoft ? parseSourceRefs(body.guides) : [];
    if (!sections || !guides) {
      res.status(400).json({ success: false, reason: 'Invalid loft sources' });
      return;
    }
    const connections = isLoft ? parseLoftConnections(body.connections, sections.length) : [];
    if (connections === null) {
      res.status(400).json({ success: false, reason: 'Invalid loft connections: each connection needs one finite xyz point per profile' });
      return;
    }
    let repeat: RawRepeat | null = null;
    if (isRepeat) {
      const parsed = parseRepeat(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      repeat = parsed;
    }
    // An edit's preview: the edited statement's call site, so the kernel
    // reads its inputs as of just before it (see copyTargetSolids).
    let exclude: { filePath: string; line: number } | undefined;
    if (EXCLUDING_FEATURES.includes(body.feature)) {
      const parsed = parseExclude(body.exclude);
      if (parsed === null) {
        res.status(400).json({ success: false, reason: 'Invalid exclude reference' });
        return;
      }
      exclude = parsed;
    }
    let copy: RawCopy | null = null;
    if (isCopy) {
      const parsed = parseCopy(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      copy = parsed;
    }
    let mirror: RawMirror | null = null;
    if (isMirror) {
      const parsed = parseMirror(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      mirror = parsed;
    }
    let split: RawSplit | null = null;
    if (isSplit) {
      const parsed = parseSplit(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      // A statement of the other tab's kind is said, as the apply refuses it,
      // rather than previewed in the other mode.
      const refusal = SplitTargets.kindRefusal(
        parsed.mode,
        parsed.targets.map(target => 'kind' in target && target.kind !== 'statement' ? null : target),
        loc => fluidCadServer.statementProduct?.(loc) ?? null,
      );
      if (refusal) {
        res.status(422).json({ success: false, reason: refusal, surface: true });
        return;
      }
      split = parsed;
    }
    let rotate: RawRotate | null = null;
    if (isRotate) {
      const parsed = parseRotate(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      rotate = parsed;
    }
    let translate: RawTranslate | null = null;
    if (isTranslate) {
      const parsed = parseTranslate(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      translate = parsed;
    }
    let copy2d: RawCopy2D | null = null;
    if (isCopy2D) {
      const parsed = parseCopy2D(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      copy2d = parsed;
    }
    let mirror2d: RawMirror2D | null = null;
    if (isMirror2D) {
      const parsed = parseMirror2D(body);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      mirror2d = parsed;
    }
    let planeType: 'offset' | 'mid' | 'edge' | null = null;
    let planeBases: GhostPlaneBaseRef[] = [];
    // The axes the plane's rotations turn around; absent reads as the
    // plane's own. A typed-in slot: a literal, or an expression resolved
    // once the scope is open (see GhostSlots).
    let planeAxes: ChoiceSlot<PlaneRotationAxes> = 'local';
    if (isPlane) {
      if (typeof body.type !== 'string' || !PLANE_TYPES.includes(body.type)) {
        res.status(400).json({ success: false, reason: 'Invalid plane type' });
        return;
      }
      planeType = body.type as 'offset' | 'mid' | 'edge';
      if (body.rotationAxes !== undefined && body.rotationAxes !== null
        && !GhostSlots.shaped(body.rotationAxes, literal => literal === 'local' || literal === 'world')) {
        res.status(400).json({ success: false, reason: 'Invalid plane rotationAxes' });
        return;
      }
      planeAxes = (body.rotationAxes as ChoiceSlot<PlaneRotationAxes> | undefined | null) ?? 'local';
      const parsed = parsePlaneBases(body.bases, planeType);
      if (typeof parsed === 'string') {
        res.status(400).json({ success: false, reason: parsed });
        return;
      }
      planeBases = parsed;
    }
    const startRaw = parseCondition(body.startCondition);
    const endRaw = parseCondition(body.endCondition);
    if (startRaw === 'invalid' || endRaw === 'invalid') {
      res.status(400).json({ success: false, reason: 'Invalid takeoff condition' });
      return;
    }

    // A dialog value names variables the way its statement will read them,
    // so `depth` resolves to the `param()` of the part the statement lives
    // in — see ValueScope.
    const scope = await ValueScope.open({
      code: fluidCadServer.getCurrentCode(),
      filePath: fluidCadServer.getCurrentFileName(),
      definitions: fluidCadServer.getParamDefinitions(),
      instances: fluidCadServer.getRenderedInstances(),
      parts: fluidCadServer.getRenderedParts(),
      ...(options.globals ? { globals: options.globals } : {}),
    }, valueScope);
    const values: (number | null)[] = [];
    const resolve = (value: unknown): number | null => {
      if (value === null || value === undefined) {
        return null;
      }
      const resolved = scope.resolve(value as ValueExpr);
      values.push(resolved);
      return resolved;
    };

    const distance = resolve(body.distance);
    const distance2 = resolve(body.distance2);
    const draft = resolve(body.draft);
    const thickness = resolve(body.thickness);
    const angle = resolve(body.angle);
    const value = resolve(body.value);
    const thin = Array.isArray(body.thin)
      ? body.thin.map(v => resolve(v)) as [number] | [number, number]
      : null;
    const extendStart = resolve(body.extendStart);
    const extendEnd = resolve(body.extendEnd);
    const startMagnitude = startRaw ? resolve(startRaw.magnitude) : null;
    const endMagnitude = endRaw ? resolve(endRaw.magnitude) : null;
    const radius = resolve(body.radius);
    const endRadius = resolve(body.endRadius);
    const pitch = resolve(body.pitch);
    const turns = resolve(body.turns);
    const height = resolve(body.height);
    const startOffset = resolve(body.startOffset);
    const endOffset = resolve(body.endOffset);
    const count = resolve(body.count);
    const offset = resolve(body.offset);
    const rotateX = resolve(body.rotateX);
    const rotateY = resolve(body.rotateY);
    const rotateZ = resolve(body.rotateZ);
    // A flange's and a hem's position is a word, not a number.
    const position = isFlange || isHem ? null : resolve(body.position);
    const flangeValues = flange && {
      length: resolve(flange.length),
      kFactor: resolve(flange.kFactor),
      width: resolve(flange.width),
      inset: flange.inset && flange.inset.map(v => resolve(v)) as [number, number],
      reliefDepth: resolve(flange.reliefDepth),
      reliefWidth: resolve(flange.reliefWidth),
      gap: resolve(flange.gap),
    };
    const contourFlangeValues = contourFlange && {
      width: resolve(contourFlange.width),
      inset: contourFlange.inset && contourFlange.inset.map(v => resolve(v)) as [number, number],
      gap: resolve(contourFlange.gap),
    };
    const loftedFlangeValues = loftedFlange && {
      facets: resolve(loftedFlange.facets),
      tolerance: resolve(loftedFlange.tolerance),
    };
    const hemValues = hem && {
      length: resolve(hem.length),
      gap: resolve(hem.gap),
      kFactor: resolve(hem.kFactor),
      width: resolve(hem.width),
      inset: hem.inset && hem.inset.map(v => resolve(v)) as [number, number],
      reliefDepth: resolve(hem.reliefDepth),
      reliefWidth: resolve(hem.reliefWidth),
    };
    const bendKFactor = isBend || isJog ? resolve(body.kFactor) : null;
    const holeDiameter = isHole ? resolve(body.diameter) : null;
    const holeDepth = isHole ? resolve(body.depth) : null;
    const holeTip = isHole ? resolve(body.tipAngle) : null;
    const holeFastenDiameter = holeFasten ? resolve(body.fasten!.diameter) : null;
    const holeFastenDepth = holeFasten ? resolve(body.fasten!.depth) : null;
    const holeFastenTip = holeFasten ? resolve(body.fasten!.tipAngle) : null;
    const holeCounterbore = isHole && body.counterbore
      ? { diameter: resolve(body.counterbore.diameter), depth: resolve(body.counterbore.depth) }
      : null;
    const holeCountersink = isHole && body.countersink
      ? { diameter: resolve(body.countersink.diameter), angle: resolve(body.countersink.angle) }
      : null;
    // The repeat and both copies state their instances identically — one pass
    // resolves whichever of the three asked.
    const rawSweep = repeat?.sweep ?? copy?.sweep ?? copy2d?.sweep ?? null;
    const sweepValue = rawSweep ? resolve(rawSweep.value) : null;
    const directions = (repeat?.directions ?? copy?.directions ?? copy2d?.directions ?? []).map(direction => ({
      count: resolve(direction.count),
      offset: resolve(direction.offset),
      length: resolve(direction.length),
    }));
    const center2d = copy2d?.center
      ? [resolve(copy2d.center[0]), resolve(copy2d.center[1])]
      : null;
    const translation = translate ? translate.translation.map(v => resolve(v)) : null;
    const bridgeMagnitude = (continuity: 'g0' | 'g1' | 'g2', raw: unknown): number | null => {
      if (raw === null || raw === undefined) {
        return 1;
      }
      if (continuity !== 'g0') {
        return resolve(raw);
      }
      const read = isValueExpr(raw) ? scope.resolve(raw) : null;
      return read !== null && read > 0 ? read : 1;
    };
    const bridgeStartMagnitude = bridge ? bridgeMagnitude(bridge.startContinuity, body.startMagnitude) : null;
    const bridgeEndMagnitude = bridge ? bridgeMagnitude(bridge.endContinuity, body.endMagnitude) : null;

    if (values.some(v => v === null)) {
      // An expression this server can't evaluate — the client clears the ghost.
      res.json({ success: false, reason: 'That value is not a number the preview can resolve.' });
      return;
    }
    // The typed-in slots a dialog may hold an expression in — a flag, a
    // choice, a text: each feature's branch resolves its own through here,
    // to the literal the kernel takes, or answers why the preview draws
    // nothing (the dialog stays open on the text as written).
    const slots = new GhostSlots(scope);
    const unresolved = (slot: { reason: string }): void => {
      res.json({ success: false, reason: slot.reason });
    };

    let request: FeatureGhostRequest;
    if (isBand) {
      if (value === null) {
        res.status(400).json({ success: false, reason: 'Invalid dimension' });
        return;
      }
      request = {
        feature: body.feature as 'fillet' | 'chamfer',
        value,
        // The equal-distance chamfer, and every fillet, has no second value.
        distance2: body.feature === 'chamfer' ? distance2 : null,
        isAngle: body.feature === 'chamfer' && body.isAngle === true,
        edges: edgeRefs!,
      };
    } else if (isShell) {
      if (thickness === null || thickness === 0) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      const join = slots.choice(shellJoin, SHELL_JOINS as readonly ('arc' | 'intersection' | 'tangent')[], 'Join type');
      if ('reason' in join) {
        unresolved(join);
        return;
      }
      request = {
        feature: 'shell',
        thickness,
        joinType: join.value,
        faces: faceRefs!,
      };
    } else if (isHelix) {
      request = {
        feature: 'helix',
        source: helixSource!,
        radius,
        endRadius,
        pitch,
        turns,
        height,
        startOffset,
        endOffset,
      };
    } else if (isIntersectionCurve) {
      request = { feature: 'intersection-curve', ...intersectionRows! };
    } else if (isProjectedCurve) {
      request = { feature: 'projected-curve', ...projection! };
    } else if (isOffsetCurve) {
      if (distance === null) {
        res.status(400).json({ success: false, reason: 'Invalid offset distance' });
        return;
      }
      request = { feature: 'offset-curve', distance, ...offsetRows! };
    } else if (isCompositeCurve) {
      request = { feature: COMPOSITE_CURVE_FEATURE, ...compositeRows! };
    } else if (isThicken) {
      if (thickness === null) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      request = {
        feature: 'thicken',
        op: body.op as 'add' | 'remove' | 'new',
        thickness,
        symmetric: body.symmetric === true,
        ...thickenRows!,
        ...(exclude ? { exclude } : {}),
      };
    } else if (isOffsetSurface) {
      if (distance === null) {
        res.status(400).json({ success: false, reason: 'Invalid offset distance' });
        return;
      }
      request = { feature: 'offset-surface', distance, ...offsetSurfaceRows!, ...(exclude ? { exclude } : {}) };
    } else if (isFill) {
      request = {
        feature: 'fill', operation: fill!.op, ...fill!.rows, continuity: fill!.continuity, ...(exclude ? { exclude } : {}),
      };
    } else if (isDeleteFace) {
      request = { feature: 'delete-face', ...deleteFace!.rows, mode: deleteFace!.mode, ...(exclude ? { exclude } : {}) };
    } else if (isBend) {
      request = {
        feature: 'bend',
        ...bend!.rows,
        // A statement without `.angle()` folds by the default.
        angle: angle ?? BEND_DEFAULT_ANGLE,
        flip: bend!.flip,
        keep: bend!.keep,
        align: bend!.align,
        radius,
        kFactor: bendKFactor,
        ...(exclude ? { exclude } : {}),
      };
    } else if (isJog) {
      if (offset === null) {
        res.status(422).json({ success: false, reason: 'Give the offset.' });
        return;
      }
      request = {
        feature: 'jog',
        ...jogged!.rows,
        offset,
        measure: jogged!.measure,
        // A statement without `.angle()` steps by the default.
        angle: angle ?? JOG_DEFAULT_ANGLE,
        flip: jogged!.flip,
        keep: jogged!.keep,
        fixedLength: jogged!.fixedLength,
        radius,
        kFactor: bendKFactor,
        ...(exclude ? { exclude } : {}),
      };
    } else if (isBridge) {
      // Every magnitude resolved above, or the request never reached here.
      request = { feature: 'bridge', ...bridge!, startMagnitude: bridgeStartMagnitude!, endMagnitude: bridgeEndMagnitude! };
    } else if (isPlane) {
      const rotationAxes = slots.choice(planeAxes, ['local', 'world'] as PlaneRotationAxes[], 'Rotation axes');
      if ('reason' in rotationAxes) {
        unresolved(rotationAxes);
        return;
      }
      request = {
        feature: 'plane',
        type: planeType!,
        bases: planeBases,
        offset,
        rotateX,
        rotateY,
        rotateZ,
        rotationAxes: rotationAxes.value,
        position,
      };
    } else if (isRepeat) {
      const centered = slots.boolean(repeat!.centered, 'Centered');
      if ('reason' in centered) {
        unresolved(centered);
        return;
      }
      request = {
        feature: 'repeat',
        kind: repeat!.kind,
        targets: repeat!.targets,
        axes: repeat!.axes,
        plane: repeat!.plane,
        // Every value resolved above, or the request never reached here.
        directions: directions as GhostRepeatDirection[],
        centered: centered.value,
        count,
        sweep: repeat!.sweep ? { mode: repeat!.sweep.mode, value: sweepValue! } : null,
        angle,
      };
    } else if (isCopy) {
      const centered = slots.boolean(copy!.centered, 'Centered');
      if ('reason' in centered) {
        unresolved(centered);
        return;
      }
      request = {
        feature: 'copy',
        kind: copy!.kind,
        targets: copy!.targets,
        axes: copy!.axes,
        // Every value resolved above, or the request never reached here.
        directions: directions as GhostRepeatDirection[],
        centered: centered.value,
        count,
        sweep: copy!.sweep ? { mode: copy!.sweep.mode, value: sweepValue! } : null,
        skip: copy!.skip,
        ...(copy!.pattern ? { pattern: copy!.pattern } : {}),
        exclude,
      };
    } else if (isMirror) {
      request = {
        feature: 'mirror',
        op: body.op as 'add' | 'remove' | 'new',
        targets: mirror!.targets,
        plane: mirror!.plane,
        exclude,
      };
    } else if (isSplit) {
      const keep = slots.choice(split!.keep, SPLIT_KEEPS as readonly ('both' | 'front' | 'back')[], 'Keep');
      if ('reason' in keep) {
        unresolved(keep);
        return;
      }
      request = {
        feature: 'split',
        keep: keep.value,
        targets: split!.targets,
        ...split!.cut,
        exclude,
      };
    } else if (isRotate) {
      if (angle === null) {
        res.status(400).json({ success: false, reason: 'Invalid rotation angle' });
        return;
      }
      request = {
        feature: 'rotate',
        targets: rotate!.targets,
        axis: rotate!.axis,
        angle,
        exclude,
      };
    } else if (isTranslate) {
      request = {
        feature: 'translate',
        targets: translate!.targets,
        // Every value resolved above, or the request never reached here.
        translation: translation as [number, number, number],
        exclude,
      };
    } else if (isMirror2D) {
      request = {
        feature: 'mirror2d',
        entities: mirror2d!.entities,
        axis: mirror2d!.axis,
      };
    } else if (isCopy2D) {
      request = {
        feature: 'copy2d',
        kind: copy2d!.kind,
        entities: copy2d!.entities,
        axes: copy2d!.axes,
        // Every value resolved above, or the request never reached here.
        directions: directions as GhostRepeatDirection[],
        centered: copy2d!.centered,
        center: center2d ? [center2d[0]!, center2d[1]!] : null,
        count,
        sweep: copy2d!.sweep ? { mode: copy2d!.sweep.mode, value: sweepValue! } : null,
        skip: copy2d!.skip,
      };
    } else if (isLoft) {
      const op = body.op as 'add' | 'remove' | 'new';
      // A condition's type may be an expression: one that comes to 'none'
      // previews as no condition, the way the literal reads in the source.
      const conditions: ({ type: 'normal' | 'tangent'; magnitude: number } | null)[] = [];
      for (const [raw, magnitude, label] of [
        [startRaw, startMagnitude, 'Start condition'],
        [endRaw, endMagnitude, 'End condition'],
      ] as const) {
        if (raw === null) {
          conditions.push(null);
          continue;
        }
        const type = slots.choice(raw.type, CONDITION_CHOICES, label);
        if ('reason' in type) {
          unresolved(type);
          return;
        }
        conditions.push(type.value === 'none' ? null : { type: type.value, magnitude: magnitude! });
      }
      request = {
        feature: 'loft',
        op,
        thin,
        profiles: sections,
        guides,
        connections,
        startCondition: conditions[0],
        endCondition: conditions[1],
        ...(asksSurface ? { surface: true } : {}),
      };
    } else if (body.feature === 'sweep') {
      request = {
        feature: 'sweep',
        op: body.op as 'add' | 'remove' | 'new',
        thin,
        // A face is an extrude's alone: a sweep's picked profile is edges.
        profile: pickedProfile && pickedProfile.kind !== 'face' ? pickedProfile : profileRef!,
        path: path!,
        extendStart,
        extendEnd,
        ...(asksSurface ? { surface: true } : {}),
        regions,
      };
    } else if (isHole) {
      // The transform refuses these too; the ghost says so instead of a blank viewport.
      if (holeDiameter === null || holeDiameter <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid diameter' });
        return;
      }
      if (holeCounterbore && (holeCounterbore.diameter === null || holeCounterbore.depth === null)) {
        res.status(400).json({ success: false, reason: 'Invalid counterbore' });
        return;
      }
      if (holeCountersink && (holeCountersink.diameter === null || holeCountersink.angle === null)) {
        res.status(400).json({ success: false, reason: 'Invalid countersink' });
        return;
      }
      if (holeFasten && (holeFastenDiameter === null || holeFastenDiameter <= 0)) {
        res.status(400).json({ success: false, reason: 'Invalid fasten diameter' });
        return;
      }
      if (holeFastenDepth !== null && holeFastenDepth <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid fasten depth' });
        return;
      }
      request = {
        feature: 'hole',
        frames: holeFrames,
        diameter: holeDiameter,
        depth: holeDepth,
        tipAngle: holeDepth === null ? null : holeTip,
        counterbore: holeCounterbore as { diameter: number; depth: number } | null,
        countersink: holeCountersink as { diameter: number; angle: number } | null,
        scope: holeScope,
        exclude,
        fasten: holeFasten
          ? {
            diameter: holeFastenDiameter as number, depth: holeFastenDepth,
            tipAngle: holeFastenDepth === null ? null : holeFastenTip,
          }
          : null,
      };
    } else if (isTab) {
      // Absent, the thickness is the rules' of the part; given, it is the
      // one the dialog will state, which the rules refuse at zero or below.
      if (thickness !== null && thickness <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      request = {
        feature: 'tab',
        op: body.op as 'add' | 'new',
        flip: body.side === 'flip',
        symmetric: body.side === 'symmetric',
        profile: profileRef!,
        regions,
        thickness,
        ...(exclude ? { exclude } : {}),
      };
    } else if (isFlange) {
      request = {
        ...flange!,
        ...flangeValues!,
        feature: 'flange',
        op: body.op as 'add' | 'new',
        // A statement without `.angle()` bends by the default.
        angle: angle ?? FLANGE_DEFAULT_ANGLE,
        radius,
        offset,
      };
    } else if (isHem) {
      request = {
        ...hem!,
        ...hemValues!,
        feature: 'hem',
        // Null takes the type's default (a roll's 270°, the rules' radius).
        angle,
        radius,
        offset,
      };
    } else if (isCutout) {
      request = { ...cutout!, feature: 'cutout', ...(exclude ? { exclude } : {}) };
    } else if (isUnbend) {
      request = { ...unbend!, feature: 'unbend', ...(exclude ? { exclude } : {}) };
    } else if (isRebend) {
      request = { ...rebend!, feature: 'rebend', ...(exclude ? { exclude } : {}) };
    } else if (isContourFlange) {
      // Starting a part, the thickness is the rules' of the part, or the one
      // the dialog will state; along edges, the rules' of the part the edges are on.
      if (thickness !== null && thickness <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      request = {
        ...contourFlange!,
        ...contourFlangeValues!,
        feature: 'contour-flange',
        op: body.op as 'add' | 'new',
        profile: profileRef!,
        distance,
        distance2,
        radius,
        thickness,
        offset,
      };
    } else if (isLoftedFlange) {
      // The thickness is the rules' of the part, or the one the dialog will
      // state; a count or a tolerance the build refuses is refused in its words.
      if (thickness !== null && thickness <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      request = {
        ...loftedFlange!,
        ...loftedFlangeValues!,
        feature: 'lofted-flange',
        op: body.op as 'add' | 'new',
        thickness,
      };
    } else if (isRib) {
      if (thickness === null || thickness === 0) {
        res.status(400).json({ success: false, reason: 'Invalid thickness' });
        return;
      }
      request = {
        feature: 'rib',
        op: body.op as 'add' | 'remove' | 'new',
        thickness,
        parallel: body.parallel === true,
        extend: body.extend === true,
        draft,
        spine: spineRef!,
        scope: ribScope,
        exclude,
      };
    } else if (isOffset) {
      // A zero distance never leaves the dialog (its sign check refuses it);
      // an absent one is a malformed request rather than a silent no-ghost.
      if (distance === null || distance === 0) {
        res.status(400).json({ success: false, reason: 'Invalid distance' });
        return;
      }
      request = {
        feature: 'offset',
        distance,
        close: body.close === true,
        entities: sketchEntities!,
      };
    } else if (isFillet2D) {
      // A non-positive radius never leaves the dialog (its sign check refuses
      // it); an absent one is a malformed request rather than a silent
      // no-ghost.
      if (radius === null || radius <= 0) {
        res.status(400).json({ success: false, reason: 'Invalid radius' });
        return;
      }
      request = {
        feature: 'fillet2d',
        radius,
        entities: sketchEntities!,
      };
    } else if (body.feature === 'revolve') {
      if (angle === null) {
        res.status(400).json({ success: false, reason: 'Invalid sweep angle' });
        return;
      }
      request = {
        feature: 'revolve',
        op: body.op as 'add' | 'remove' | 'new',
        angle,
        symmetric: body.symmetric === true,
        thin,
        // A face is an extrude's alone: a revolve's picked profile is edges.
        profile: pickedProfile && pickedProfile.kind !== 'face' ? pickedProfile : profileRef!,
        axis: axis!,
        ...(asksSurface ? { surface: true } : {}),
        regions,
      };
    } else {
      const drill = slots.boolean(body.drill ?? true, 'Drill holes');
      if ('reason' in drill) {
        unresolved(drill);
        return;
      }
      request = {
        feature: 'extrude',
        op: body.op as 'add' | 'remove' | 'new',
        distance,
        distance2,
        symmetric: body.symmetric === true,
        draft,
        endOffset,
        drill: drill.value,
        thin,
        profile: pickedProfile ?? profileRef!,
        ...(asksSurface ? { surface: true } : {}),
        regions,
        ...(toFace ? { toFace } : {}),
      };
    }

    const result = await fluidCadServer.featureGhost(request);
    if (!result.solids) {
      // `surface` marks the few refusals a dialog should say out loud; without
      // it the client just clears the overlay.
      res.status(result.status).json({
        success: false,
        reason: result.reason,
        surface: result.surface,
      });
      return;
    }
    res.json({
      success: true,
      solids: result.solids,
      ...(result.frames ? { frames: result.frames } : {}),
      // What the build of these values would warn of: the dialog says it
      // beside the preview.
      ...(result.warnings ? { warnings: result.warnings } : {}),
      // What the build settled from the picks (a tab's sketch lying on a
      // wall): the dialog follows it.
      ...(result.derived ? { derived: result.derived } : {}),
      // The bodies stand in for what the build refuses, in these words: the
      // dialog draws them as feedback and says the refusal beside them.
      ...(result.approximate ? { approximate: result.approximate } : {}),
      // A translate's distances as the statement will read them: the dialog
      // stands its gizmo on these, a value it cannot evaluate itself included.
      ...(isTranslate ? { translation } : {}),
    });
  });

  /**
   * The region picker's faces: every closed region of a profile, keyed and
   * meshed, with the dialog's current picks marked — what the feature dialogs
   * lay over the sketch for as long as they hold a sketch profile. Read-only, the
   * ghost's sibling: nothing here writes code or scene state.
   */
  router.post('/sketch-regions', async (req, res) => {
    const body = (req.body ?? {}) as { profile?: { filePath?: unknown; line?: unknown }; picks?: unknown };
    const profile = body.profile;
    if (typeof profile?.filePath !== 'string' || typeof profile?.line !== 'number') {
      res.status(400).json({ success: false, reason: 'Invalid profile reference' });
      return;
    }
    const picks = validateRegionPicks({ regions: body.picks });
    if ('error' in picks) {
      res.status(400).json({ success: false, reason: picks.error });
      return;
    }
    const result = await fluidCadServer.sketchRegions({
      profile: { filePath: profile.filePath, line: profile.line },
      picks: picks.regions,
    });
    if (!result.regions) {
      res.status(result.status).json({ success: false, reason: result.reason });
      return;
    }
    res.json({ success: true, regions: result.regions });
  });

  /**
   * The sketcher's constrained Offset plan: the picked edges offset by OCCT
   * with sharp corners, each result edge described as the line/arc/circle
   * the tool writes plus the source it follows, and the wires meshed as the
   * dialog's ghost. Read-only, the ghost's sibling.
   */
  router.post('/sketch-offset-plan', async (req, res) => {
    const body = (req.body ?? {}) as { entities?: unknown; distance?: unknown; close?: unknown };
    const entities = parseSketchEntityRefs(body.entities);
    if (!entities || entities.length === 0) {
      res.status(400).json({ success: false, reason: 'Invalid edge selection' });
      return;
    }
    if (typeof body.distance !== 'number' || !Number.isFinite(body.distance) || body.distance === 0) {
      res.status(400).json({ success: false, reason: 'Invalid distance' });
      return;
    }
    const result = await fluidCadServer.sketchOffsetPlan({
      entities,
      distance: body.distance,
      close: body.close === true,
    });
    if (!result.chains) {
      res.status(result.status).json({ success: false, reason: result.reason });
      return;
    }
    res.json({ success: true, chains: result.chains, solids: result.solids ?? [] });
  });

  return router;
}

/** The hole's placement frames: finite xyz origin + normal triples. */
function parseHoleFrames(value: unknown): HoleGhostRequest['frames'] | null {
  if (!Array.isArray(value) || value.length > 256) {
    return null;
  }
  const triple = (raw: unknown): [number, number, number] | null =>
    Array.isArray(raw) && raw.length === 3 && raw.every(v => typeof v === 'number' && Number.isFinite(v))
      ? [raw[0], raw[1], raw[2]]
      : null;
  const frames: HoleGhostRequest['frames'] = [];
  for (const raw of value) {
    const origin = triple((raw as { origin?: unknown })?.origin);
    const normal = triple((raw as { normal?: unknown })?.normal);
    if (!origin || !normal || normal.every(v => v === 0)) {
      return null;
    }
    frames.push({ origin, normal });
  }
  return frames;
}
