import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import { Explorer } from "../oc/explorer.js";
import { ShapeHasher } from "../oc/shape-hash.js";
import { Shell } from "../features/shell.js";
import { Color } from "../features/color.js";
import { Fillet } from "../features/fillet.js";
import { Chamfer } from "../features/chamfer.js";
import { Sweep } from "../features/sweep.js";
import { Loft } from "../features/loft.js";
import { ExtrudeBase } from "../features/extrude-base.js";
import { ExtrudeToFace } from "../features/extrude-to-face.js";
import { Revolve } from "../features/revolve.js";
import { Wrap } from "../features/wrap.js";
import { Tab } from "../features/sheet-metal/tab.js";
import { Flange } from "../features/sheet-metal/flange.js";
import { LoftedFlange } from "../features/sheet-metal/lofted-flange.js";
import { ContourFlange } from "../features/sheet-metal/contour-flange.js";
import { Hem } from "../features/sheet-metal/hem.js";
import { Cutout } from "../features/sheet-metal/cutout.js";
import { Bend } from "../features/sheet-metal/bend.js";
import { Unbend } from "../features/sheet-metal/unbend.js";
import { Rebend } from "../features/sheet-metal/rebend.js";
import { Jog } from "../features/sheet-metal/jog.js";
import { Thicken } from "../features/thicken.js";
import { Helix } from "../features/helix.js";
import { AxisObjectBase } from "../features/axis-renderable-base.js";
import { AxisFromEdge } from "../features/axis-from-edge.js";
import { MirrorFeature } from "../features/mirror-feature.js";
import { MirrorShape } from "../features/mirror-shape.js";
import { Split, type SplitCut, type SplitCutKind, type SplitKeep, type SplitMode } from "../features/split.js";
import { CutterFromSketchEdge } from "../features/cutter-from-sketch-edge.js";
import { Rotate } from "../features/rotate.js";
import { Translate } from "../features/translate.js";
import { PlaneFromObject } from "../features/plane-from-object.js";
import { PlaneMiddleRenderable } from "../features/plane-mid.js";
import { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { RepeatAxisSource, RepeatBase } from "../features/repeat-base.js";
import { RepeatCircular } from "../features/repeat-circular.js";
import { RepeatLinear } from "../features/repeat-linear.js";
import { RepeatMatrix } from "../features/repeat-matrix.js";
import { CopyAxisSource } from "../features/copy-base.js";
import { ConnectorAxis } from "../features/connector-axis.js";
import { CopyCircular } from "../features/copy-circular.js";
import { CopyLinear } from "../features/copy-linear.js";
import { CopyPattern } from "../features/copy-pattern.js";
import { Rib } from "../features/rib.js";
import { Hole, type HolePlacement } from "../features/hole/hole.js";
import { Connector } from "../features/connector.js";
import { ConnectorCopy } from "../features/connector-copy.js";
import { AxisFromConnector } from "../features/axis-from-connector.js";
import { AnchoredLazyVertex } from "../features/anchored-vertex.js";
import { LazyVertex } from "../features/lazy-vertex.js";
import { SolvedPoint } from "../features/2d/solved/point.js";
import { Sketch } from "../features/2d/sketch.js";
import { Projection } from "../features/2d/projection.js";
import { Intersect } from "../features/2d/intersect.js";
import { IntersectionCurve } from "../features/intersection-curve.js";
import { ProjectedCurve } from "../features/projected-curve.js";
import { OffsetCurve } from "../features/offset-curve.js";
import { OffsetSurface } from "../features/offset-surface.js";
import { DeleteFace } from "../features/delete-face.js";
import { Fill, type FillGuides } from "../features/fill.js";
import { Bridge } from "../features/bridge.js";
import { CompositeCurve } from "../features/composite-curve.js";
import { CurveEndVertex } from "../features/curve-end-vertex.js";
import { CurveEnds } from "../helpers/curve-end.js";
import { Feature } from "../sdk/feature.js";
import {
  PickRef, SelectionBoundary, SelectionScene, objectAtRow, resolveScopedScene,
} from "./types.js";
import { Producers } from "./producers.js";
import { topologyVertices } from "./vertex-pick.js";
import type { Point } from "../math/point.js";
import type { Vertex } from "../common/vertex.js";
import { mmTol } from "../units/tolerance.js";

/**
 * One source slot of a feature statement, resolved for edit-dialog seeding:
 * a sketch input by call site, a selection input as viewport entities on the
 * pre-statement solids (what a rollback to just before the statement
 * displays), an axis that is a connector by the connector's site (its
 * `connector()` statement, plus the slot of one of its copies:
 * `bolt.instance(2)`), or `opaque` — real but not representable as picks
 * (inline sketches, clones, loop call sites, to-face targets, unmappable
 * shapes), so the dialog keeps that slot's verbatim text.
 */
export type SourceSlot =
  | { kind: 'sketch'; filePath: string; line: number; column: number }
  | { kind: 'entities'; entities: PickRef[] }
  | { kind: 'connector'; filePath: string; line: number; column: number; slot?: number }
  | { kind: 'opaque' };

/**
 * One end of a bridge, resolved for edit-dialog seeding: the start or the
 * end of an edge — of a pre-statement solid or surface, or of a curve or a
 * sketch — as a viewport entity with the end in the edge's own sense
 * (`.start()` / `.end()`, as the end row's anchors offer it); where a curve
 * object starts or ends (`c.start()`, `c.end()`), by the curve's call site;
 * or `opaque` — a bare point (a sketch point, a vertex), or an edge nothing
 * on screen holds — so the dialog keeps the end's verbatim text.
 */
export type EndSourceSlot =
  | { kind: 'edge-end'; entity: PickRef; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; column: number; end: 'start' | 'end' }
  | { kind: 'opaque' };

export type FeatureSources =
  | {
    feature: 'extrude' | 'cut';
    /**
     * The profile: a sketch by its call site; faces as entities for a
     * face-sourced extrude. Of an extrude in surface mode, a sketch or a
     * curve by its call site (`kind: 'sketch'`), or the edges of an edge
     * selection as entities.
     */
    profile: SourceSlot;
    /** In surface mode, every profile the statement gives, in the order written: `profile` is the first. */
    profiles?: SourceSlot[];
    /** Up-to-face target; absent for a distance extrude. */
    toFace?: SourceSlot;
  }
  /**
   * A rib: its spine sketch, plus the solid statements its `.scope(…)` names
   * — empty when the rib fuses with the whole scene (no scope chain, or a
   * `'none'` scope that names no statements).
   */
  | { feature: 'rib'; spine: SourceSlot; scope: SourceSlot[] }
  /** A tab: its profile sketch by call site, plus the solid statements its `.scope(…)` names. */
  | { feature: 'tab'; profile: SourceSlot; scope: SourceSlot[] }
  /**
   * A flange: the edges it grows from — or the narrow faces picked for
   * them —, every edge of every operand of its argument in order, as
   * viewport entities on the pre-statement solid, and the target of its
   * `.upTo(…)` when it is an object of the scene: a `plane()` by its call
   * site, a face as an entity (`opaque` for a vertex or an origin plane's
   * name, which the dialog keeps as written).
   */
  | { feature: 'flange'; edge: SourceSlot; target?: SourceSlot }
  /**
   * A contour flange: its profile sketch by call site and, along edges,
   * the edges it runs along — every edge of every operand in order, as
   * viewport entities on the pre-statement solid; absent for one that
   * starts a part.
   */
  | { feature: 'contour-flange'; profile: SourceSlot; edges?: SourceSlot }
  /** A lofted flange: its two profile sketches by call site, in argument order. */
  | { feature: 'lofted-flange'; profile: SourceSlot; second: SourceSlot }
  /**
   * A bend: its lines, one slot per operand in argument order, as a curve
   * tool's operands resolve ({@link SourceResolver.curveOperandSlot}): a
   * line of a sketch by its own statement's call site, a curve by its
   * statement, an edge selection as viewport entities on the pre-statement
   * solid.
   */
  | { feature: 'bend'; lines: SourceSlot[] }
  /**
   * A jog: its line, one slot in a list as a bend's lines are (the row the
   * dialog keeps), resolved as a bend's lines resolve
   * ({@link SourceResolver.curveOperandSlot}).
   */
  | { feature: 'jog'; line: SourceSlot[] }
  /**
   * A hem: the edges it folds — or the narrow faces picked for them —,
   * every edge of every operand of its argument in order, as viewport
   * entities on the pre-statement solid, as a flange's.
   */
  | { feature: 'hem'; edges: SourceSlot }
  /** A cut-out: its profile sketch by call site, plus the solid statements its `.scope(…)` names. */
  | { feature: 'cutout'; profile: SourceSlot; scope: SourceSlot[] }
  /**
   * An unbend: the bends it laid flat — one face per bend as viewport
   * entities on the pre-statement solid, whatever the statement wrote (a
   * face, a feature, nothing for every bend); `all` when it wrote nothing —
   * and the face its `.fixed(…)` names, or null.
   */
  | { feature: 'unbend'; bends: SourceSlot; all: boolean; fixed: SourceSlot | null }
  /** A rebend: the unbend it folds back, by call site; null when there was none. */
  | { feature: 'rebend'; unbend: SourceSlot | null }
  /**
   * A hole: its placements in argument order — a connector by call site,
   * anything else (a sketch point, an anchored vertex) opaque so the dialog
   * keeps the argument text — plus the solid statements its `.scope(…)` names.
   */
  | { feature: 'hole'; placements: SourceSlot[]; scope: SourceSlot[] }
  | { feature: 'sweep'; profile: SourceSlot; profiles?: SourceSlot[]; path: SourceSlot }
  /**
   * A loft: its profiles in argument order — a sketch or a curve by its
   * call site, faces as entities; in surface mode each read as curves, the
   * edges of an edge selection as entities on the solids and surfaces — its
   * guides, and its connections as the built world points.
   */
  | { feature: 'loft'; profiles: SourceSlot[]; guides: SourceSlot[]; connections: [number, number, number][][] }
  /**
   * A revolve: its profile — a sketch by its call site; in surface mode a
   * sketch or a curve by its call site, or the edges of an edge selection
   * as entities — and its axis.
   */
  | { feature: 'revolve'; profile: SourceSlot; profiles?: SourceSlot[]; axis: SourceSlot }
  | { feature: 'wrap'; sketch: SourceSlot; face: SourceSlot }
  /** The single source: an axis statement (axis mode) or a face (face mode). */
  | { feature: 'helix'; source: SourceSlot }
  | { feature: 'shell' | 'fillet' | 'chamfer'; selection: SourceSlot }
  /**
   * A colour: the faces it paints, as entities on the pre-statement solids
   * (`opaque` when it paints whole objects or nothing pickable), plus the
   * objects it paints whole, by call site — a bare `color(value)` reports an
   * opaque selection and no targets.
   */
  | { feature: 'color'; selection: SourceSlot; targets: SourceSlot[] }
  /**
   * The projected (or, for `intersect()`, sectioned) 3D sources, as entities
   * on the pre-statement solids — the two statements share one dialog.
   */
  | {
    feature: 'projection' | 'intersect';
    selection: SourceSlot;
    /**
     * Whole sketch statements the projection references (`project(s1)`), by
     * call site, in argument order; `selection` covers the other sources.
     * Always empty for `intersect()`, which sections solids and surfaces,
     * never a sketch.
     */
    sketches: SourceSlot[];
  }
  /**
   * An intersection curve — `intersect(first, second)` outside a sketch: one
   * slot per operand of each argument, in its order. A face selection
   * resolves as viewport entities on the pre-statement solids and surfaces,
   * a solid or a surface by the statement that built it, a `plane()` as a
   * mirror's plane does.
   */
  | { feature: 'intersection-curve'; first: SourceSlot[]; second: SourceSlot[] }
  /**
   * A projected curve — `project(source, target)` outside a sketch: one slot
   * per operand of each argument, in its order, and the direction
   * `.direction()` holds (null when it is left out). A source sketch or
   * curve resolves by the statement that built it, an edge selection as
   * viewport entities on the pre-statement solids and surfaces; the target
   * as an intersection curve's side does. The direction resolves as an axis
   * or a plane does — a world axis or origin plane literal is `opaque`, read
   * off the argument text — and a picked edge or face as viewport entities.
   * The mode and what is kept are read off the statement.
   */
  | { feature: 'projected-curve'; source: SourceSlot[]; target: SourceSlot[]; direction: SourceSlot | null }
  /**
   * An offset curve — `offset(distance, edges, { on: faces })` outside a
   * sketch: one slot per operand of the edges argument and of `{ on }`, in
   * its order. The edges resolve as a projected curve's source does, the
   * faces as its target does. The distance is read off the statement.
   */
  | { feature: 'offset-curve'; edges: SourceSlot[]; on: SourceSlot[] }
  /**
   * An offset surface — `offset(distance, ...faces)` outside a sketch: one
   * slot per operand of the faces, in the order written, resolved as an
   * intersection curve's side is (a face selection as viewport entities on
   * the pre-statement solids and surfaces, a surface or a solid by the
   * statement that built it). A statement that names no faces offsets the
   * `select(…)` written before it, which is its one slot. The distance is
   * read off the statement.
   */
  | { feature: 'offset-surface'; faces: SourceSlot[] }
  /**
   * A delete face — `deleteFace(...faces)`: one slot per operand of the
   * faces, in the order written, resolved as an offset surface's are (a
   * face selection as viewport entities on the pre-statement solids and
   * surfaces). A statement that names no faces deletes the `select(…)`
   * written before it, which is its one slot. The mode is read off the
   * statement.
   */
  | { feature: 'delete-face'; faces: SourceSlot[] }
  /**
   * A fill — `fill(...boundary)`: one slot per piece of the boundary, in
   * the order written, each resolved as a composite curve's part is (a
   * sketch or a curve by the statement that built it, an edge selection as
   * viewport entities on the pre-statement solids and surfaces); one per
   * operand of `.adjacent()`, resolved as an intersection curve's side is;
   * one per guide, a curve as a boundary piece is and a point as the vertex
   * lying at it — of a pre-statement solid or surface, or of a sketch or a
   * curve — as a viewport entity, which a preview takes as a picked vertex;
   * a point no vertex of the scene lies at (a centre, an offset point) is
   * `opaque`, so the dialog keeps its text. The continuity is read off the
   * statement.
   */
  | { feature: 'fill'; boundary: SourceSlot[]; adjacent: SourceSlot[]; guides: SourceSlot[] }
  /**
   * A bridge — `bridge(from, to)`: each end (see {@link EndSourceSlot}). The
   * continuity and the magnitudes are read off the statement.
   */
  | { feature: 'bridge'; from: EndSourceSlot; to: EndSourceSlot }
  /**
   * A composite curve — `curve(...parts)`: one slot per part, in the order
   * written, which is the order the curve is walked in. A part resolves as
   * a projected curve's source does: a sketch or a curve by the statement
   * that built it, an edge selection as viewport entities on the
   * pre-statement solids and surfaces.
   */
  | { feature: 'curve'; parts: SourceSlot[] }
  /**
   * A thicken — `thicken(thickness, surfaces)`: one slot per operand of the
   * surfaces argument, in its order, resolved as an intersection curve's
   * side is (a face selection as viewport entities on the pre-statement
   * solids and surfaces, a surface or a solid by the statement that built
   * it), plus the solid statements its `.scope(…)` names. The thickness,
   * symmetric and the operation are read off the statement.
   */
  | { feature: 'thicken'; surfaces: SourceSlot[]; scope: SourceSlot[] }
  /**
   * A repeat: the features it replays, by call site, plus what it replays them
   * along — an axis per linear direction (one for circular and rotate), or the
   * mirror plane. A world-axis or origin-plane literal is `opaque`: it names no
   * statement, and the dialog reads it straight off the argument text.
   */
  | { feature: 'repeat'; targets: SourceSlot[]; axes: SourceSlot[]; plane?: SourceSlot }
  /**
   * A copy: the solids it clones, by call site, plus the axis each direction
   * walks (one for circular). A world-axis literal is `opaque` as it is for a
   * repeat, and an implicit copy — one naming no targets at all, cloning every
   * active solid — reports an empty target list, which is what "implicit"
   * looks like from here. A copy that follows a repeat (`copy(holes, bolt)`)
   * walks no axis: it reports the repeat it follows as its `pattern`.
   */
  | { feature: 'copy'; targets: SourceSlot[]; axes: SourceSlot[]; pattern?: SourceSlot }
  /**
   * A standalone `mirror(plane, …)`: the solids it reflects, by call site,
   * plus the plane it reflects them across. An origin-plane literal is
   * `opaque` as everywhere else, and an implicit mirror — one naming no
   * targets, reflecting the last feature — reports an empty target list.
   */
  | { feature: 'mirror'; targets: SourceSlot[]; plane: SourceSlot }
  /**
   * A `split(cut, …)`: what it divides (`mode`) — `solid`, its targets the
   * solids it cuts by call site (empty for an implicit split of every solid
   * in scope); `face`, each target as a surface tool's face operand
   * resolves (a face selection as viewport entities on the pre-statement
   * solids and surfaces, a surface by the statement that built it). The cut
   * in `plane` — a plane the way a mirror's resolves, the sketched edge
   * seeding it by the edge's call site, a surface or a curve by the
   * statement that built it, a face or an edge selection as viewport
   * entities on the pre-statement solids and surfaces — and what the cut
   * was built as (`cutKind`): a `plane` or a sketched edge's `sheet` is the
   * dialog's plane slot, a `surface` or a `curve` its operand picks. `keep`
   * is the side kept, whichever form wrote it (`.keep()` or the deprecated
   * `{ keep }` object).
   */
  | { feature: 'split'; mode: SplitMode; targets: SourceSlot[]; plane: SourceSlot; cutKind: SplitCutKind; keep: SplitKeep }
  /**
   * A standalone `rotate(axis, angle, …)`: the solids it turns, by call site,
   * plus the axis it turns them around. A world-axis literal is `opaque` as
   * everywhere else, and an implicit rotate — one naming no targets, turning
   * every active object — reports an empty target list.
   */
  | { feature: 'rotate'; targets: SourceSlot[]; axis: SourceSlot }
  /**
   * A standalone `translate(x, y, z, …)`: the solids it moves, by call site.
   * The distances are the dialog's own, read off the statement text; an
   * implicit translate — one naming no targets, moving every active object —
   * reports an empty target list.
   */
  | { feature: 'translate'; targets: SourceSlot[] }
  /**
   * A construction plane, by its bases in argument order — one for the offset
   * and edge forms, two for a mid plane. An origin-plane literal names nothing
   * and stays opaque; the dialog reads it straight off the argument text.
   */
  | { feature: 'plane'; bases: SourceSlot[] }
  /**
   * A custom feature — any `Feature`, whatever its class — by its picked
   * values: one slot per value that holds a scene object, a list value one
   * per element, in its order. A statement (a sketch, a helix, an axis or
   * plane statement, a solid or feature) resolves by call site; a face or
   * edge selection as viewport entities on the pre-statement solids; an
   * inline `axis(<edge>)` or `plane(<face>)` as the geometry it names; a
   * connector by its statement (a copy opaque), an anchor as the face or
   * edge it is taken on, a point opaque.
   * Typed-in values, and picked ones left out, have no slot.
   */
  | { feature: 'custom'; id: string; slots: Record<string, SourceSlot | SourceSlot[]> };

export type FeatureSourcesResult =
  | ({ ok: true } & FeatureSources)
  | { ok: false; reason: string };

/**
 * Resolve the current sources of the statement at `boundary` for seeding its
 * edit dialog. Selection inputs read the resolved shapes the build stored on
 * the select objects (`addedShapes` — build-time truth, no re-resolution) and
 * hash-map them onto the pre-statement terminal solids, mirroring what the
 * rolled-back viewport displays. All-or-nothing per selection slot: one
 * unmappable shape makes the whole slot opaque, never a silently smaller
 * pick set.
 */
export function resolveFeatureSources(
  scene: SelectionScene,
  boundary: SelectionBoundary,
): FeatureSourcesResult {
  const scoped = resolveScopedScene(scene, boundary);
  if (scoped.ok === false) {
    return scoped;
  }
  const feature = objectAtRow(scene, boundary.index);
  const resolver = new SourceResolver(scoped.scene.getAllSceneObjects(), boundary);
  try {
    // Kernel-side, so `instanceof` holds for a workspace module's class,
    // which is evaluated anew every render.
    if (feature instanceof Feature) {
      return { ok: true, feature: 'custom', id: feature.getType(), slots: resolver.featureSlots(feature.values) };
    }
    if (feature instanceof Shell) {
      return { ok: true, feature: 'shell', selection: resolver.entitiesSlot(feature.faceSelections) };
    }
    if (feature instanceof Fillet) {
      return { ok: true, feature: 'fillet', selection: resolver.entitiesSlot(feature.targetEdges) };
    }
    if (feature instanceof Chamfer) {
      return { ok: true, feature: 'chamfer', selection: resolver.entitiesSlot(feature.selections) };
    }
    if (feature instanceof Color) {
      const faces = feature.faceSelections;
      return {
        ok: true,
        feature: 'color',
        selection: faces.length > 0 ? resolver.entitiesSlot(faces) : OPAQUE,
        targets: resolver.statementSlots(feature.objectSelections),
      };
    }
    if (feature instanceof Projection) {
      return { ok: true, feature: 'projection', ...resolver.projectionSlots(feature.sources) };
    }
    if (feature instanceof Intersect) {
      return { ok: true, feature: 'intersect', selection: resolver.entitiesSlot(feature.sources), sketches: [] };
    }
    if (feature instanceof IntersectionCurve) {
      return {
        ok: true,
        feature: 'intersection-curve',
        first: feature.firstOperands.map(operand => resolver.faceOperandSlot(operand)),
        second: feature.secondOperands.map(operand => resolver.faceOperandSlot(operand)),
      };
    }
    if (feature instanceof ProjectedCurve) {
      const direction = feature.directionOperand;
      return {
        ok: true,
        feature: 'projected-curve',
        source: feature.sourceOperands.map(operand => resolver.curveOperandSlot(operand)),
        target: feature.targetOperands.map(operand => resolver.faceOperandSlot(operand)),
        direction: direction ? resolver.directionSlot(direction) : null,
      };
    }
    if (feature instanceof OffsetCurve) {
      return {
        ok: true,
        feature: 'offset-curve',
        edges: feature.edgeOperands.map(operand => resolver.curveOperandSlot(operand)),
        on: feature.onOperands.map(operand => resolver.faceOperandSlot(operand)),
      };
    }
    if (feature instanceof OffsetSurface) {
      return {
        ok: true,
        feature: 'offset-surface',
        faces: feature.faceOperands.map(operand => resolver.faceOperandSlot(operand)),
      };
    }
    if (feature instanceof DeleteFace) {
      return {
        ok: true,
        feature: 'delete-face',
        faces: feature.faceOperands.map(operand => resolver.faceOperandSlot(operand)),
      };
    }
    if (feature instanceof Fill) {
      return {
        ok: true,
        feature: 'fill',
        boundary: feature.boundaryOperands.map(operand => resolver.curveOperandSlot(operand)),
        adjacent: feature.adjacentOperands.map(operand => resolver.faceOperandSlot(operand)),
        guides: feature.guideOperands.map(operand => resolver.guideSlot(operand)),
      };
    }
    if (feature instanceof Bridge) {
      return {
        ok: true,
        feature: 'bridge',
        from: resolver.endSlot(feature.fromOperand),
        to: resolver.endSlot(feature.toOperand),
      };
    }
    if (feature instanceof CompositeCurve) {
      return {
        ok: true,
        feature: 'curve',
        parts: feature.partOperands.map(operand => resolver.curveOperandSlot(operand)),
      };
    }
    if (feature instanceof Sweep) {
      return {
        ok: true,
        feature: 'sweep',
        profile: resolver.profileSlot(feature),
        ...resolver.surfaceProfileSlots(feature),
        path: resolver.mixedSlot(feature.path),
      };
    }
    if (feature instanceof Loft) {
      return {
        ok: true,
        feature: 'loft',
        profiles: feature.profiles.map(p => feature.isSurface() ? resolver.curveOperandSlot(p) : resolver.mixedSlot(p)),
        guides: feature.guideObjects.map(g => resolver.wireSlot(g)),
        connections: feature.getConnectionPoints().map(connection => connection.map(point => [point.x, point.y, point.z])),
      };
    }
    if (feature instanceof Hole) {
      return {
        ok: true,
        feature: 'hole',
        placements: feature.placements.map(placement => resolver.placementSlot(placement)),
        scope: resolver.statementSlots(feature.scopeObjects()),
      };
    }
    // Rib extends ExtrudeBase — its case must come first.
    if (feature instanceof Rib) {
      return {
        ok: true,
        feature: 'rib',
        spine: resolver.sketchSlot(feature.spine instanceof Sketch ? feature.spine : null),
        scope: resolver.statementSlots(feature.scopeObjects()),
      };
    }
    if (feature instanceof Unbend) {
      return {
        ok: true,
        feature: 'unbend',
        bends: resolver.facesSlot(feature.pickedFaces()),
        all: feature.targetOperands.length === 0,
        fixed: feature.fixedOperand ? resolver.faceOperandSlot(feature.fixedOperand) : null,
      };
    }
    if (feature instanceof Rebend) {
      return {
        ok: true,
        feature: 'rebend',
        unbend: feature.unbendOperand ? resolver.statementSlots([feature.unbendOperand])[0] : null,
      };
    }
    if (feature instanceof Bend) {
      return {
        ok: true,
        feature: 'bend',
        lines: feature.lineOperands.map(operand => resolver.curveOperandSlot(operand)),
      };
    }
    if (feature instanceof Jog) {
      return {
        ok: true,
        feature: 'jog',
        line: [resolver.curveOperandSlot(feature.lineOperand)],
      };
    }
    // Hem extends ExtrudeBase — its case must come first.
    if (feature instanceof Hem) {
      return {
        ok: true,
        feature: 'hem',
        edges: resolver.entitiesSlot([...feature.edgeOperands]),
      };
    }
    // LoftedFlange extends ExtrudeBase — its case must come first.
    if (feature instanceof LoftedFlange) {
      const [first, second] = feature.getSources();
      return {
        ok: true,
        feature: 'lofted-flange',
        profile: resolver.sketchSlot(first ?? null),
        second: resolver.sketchSlot(second ?? null),
      };
    }
    // ContourFlange extends ExtrudeBase — its case must come first.
    if (feature instanceof ContourFlange) {
      const edges = feature.edgeOperands;
      return {
        ok: true,
        feature: 'contour-flange',
        profile: resolver.extrudeProfileSlot(feature),
        ...(edges.length > 0 ? { edges: resolver.entitiesSlot([...edges]) } : {}),
      };
    }
    // Flange extends ExtrudeBase — its case must come first.
    if (feature instanceof Flange) {
      const target = feature.target;
      return {
        ok: true,
        feature: 'flange',
        edge: resolver.entitiesSlot([...feature.edgeOperands]),
        ...(target ? { target: resolver.directionSlot(target) } : {}),
      };
    }
    // Cutout extends ExtrudeBase — its case must come first.
    if (feature instanceof Cutout) {
      return {
        ok: true,
        feature: 'cutout',
        profile: resolver.extrudeProfileSlot(feature),
        scope: resolver.statementSlots(feature.scopeObjects()),
      };
    }
    // Tab extends ExtrudeBase — its case must come first.
    if (feature instanceof Tab) {
      return {
        ok: true,
        feature: 'tab',
        profile: resolver.extrudeProfileSlot(feature),
        scope: resolver.statementSlots(feature.scopeObjects()),
      };
    }
    // Thicken extends ExtrudeBase — its case must come first.
    if (feature instanceof Thicken) {
      return {
        ok: true,
        feature: 'thicken',
        surfaces: feature.surfaceOperands.map(operand => resolver.faceOperandSlot(operand)),
        scope: resolver.statementSlots(feature.scopeObjects()),
      };
    }
    // Wrap extends ExtrudeBase — its case must come first.
    if (feature instanceof Wrap) {
      return {
        ok: true,
        feature: 'wrap',
        sketch: resolver.profileSlot(feature),
        face: resolver.entitiesSlot([feature.face]),
      };
    }
    // Revolve extends ExtrudeBase — its case must come first.
    if (feature instanceof Revolve) {
      return {
        ok: true,
        feature: 'revolve',
        profile: resolver.profileSlot(feature),
        ...resolver.surfaceProfileSlots(feature),
        axis: resolver.axisSlot(feature.axis),
      };
    }
    // A helix has one source: an axis statement (axis mode) or a picked
    // face (face mode). It extends SceneObject, so ordering is unconstrained.
    if (feature instanceof Helix) {
      return {
        ok: true,
        feature: 'helix',
        source: feature.source instanceof AxisObjectBase
          ? resolver.axisSlot(feature.source)
          : resolver.entitiesSlot([feature.source]),
      };
    }
    // The repeat family, each kind holding its own inputs. `RepeatMatrix`
    // backs both `rotate` and the raw-matrix overload — the latter names no
    // axis at all, and its empty list says so.
    if (feature instanceof RepeatLinear) {
      return {
        ok: true,
        feature: 'repeat',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: feature.axes.map(axis => resolver.axisSourceSlot(axis)),
      };
    }
    if (feature instanceof RepeatCircular) {
      return {
        ok: true,
        feature: 'repeat',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: [resolver.axisSourceSlot(feature.axis)],
      };
    }
    if (feature instanceof RepeatMatrix) {
      return {
        ok: true,
        feature: 'repeat',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: feature.sources.map(source => resolver.axisSlot(source)),
      };
    }
    if (feature instanceof MirrorFeature) {
      return {
        ok: true,
        feature: 'repeat',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: [],
        plane: resolver.planeSlot(feature.plane),
      };
    }
    // The standalone mirror — `mirror(plane, …)`, MirrorShape, not the
    // repeat's clone-tree MirrorFeature above. Same slots, its own feature
    // tag: the mirror dialog seeds from it, the repeat dialog never sees it.
    if (feature instanceof MirrorShape) {
      return {
        ok: true,
        feature: 'mirror',
        targets: resolver.statementSlots(feature.targetObjects),
        plane: resolver.planeSlot(feature.plane),
      };
    }
    if (feature instanceof Split) {
      const mode = feature.getMode();
      return {
        ok: true,
        feature: 'split',
        mode,
        targets: mode === 'face'
          ? (feature.targetObjects ?? []).map(target => resolver.faceOperandSlot(target))
          : resolver.statementSlots(feature.targetObjects),
        plane: resolver.splitCutSlot(feature.cut),
        cutKind: feature.getCutKind(),
        keep: feature.getKeep(),
      };
    }
    // The standalone rotate — `rotate(axis, angle, …)`, the transform, not
    // the repeat's `'rotate'` kind (RepeatMatrix above). Same slot shapes as
    // a revolve's axis plus a copy's targets.
    if (feature instanceof Rotate) {
      return {
        ok: true,
        feature: 'rotate',
        targets: resolver.statementSlots(feature.targetObjects),
        axis: resolver.axisSlot(feature.axis),
      };
    }
    // The standalone translate — the rotate's straight-line sibling, with no
    // axis: its distances are numbers the dialog reads off the statement.
    if (feature instanceof Translate) {
      return {
        ok: true,
        feature: 'translate',
        targets: resolver.statementSlots(feature.targetObjects),
      };
    }
    // The copy family: the repeat's shape without a mirror. Its targets are
    // solids rather than features, but they are named the same way — by the
    // statement that built them — so they resolve through the same slots.
    if (feature instanceof CopyLinear) {
      return {
        ok: true,
        feature: 'copy',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: feature.axes.map(axis => resolver.axisSourceSlot(axis)),
      };
    }
    if (feature instanceof CopyCircular) {
      return {
        ok: true,
        feature: 'copy',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: [resolver.axisSourceSlot(feature.axis)],
      };
    }
    if (feature instanceof CopyPattern) {
      return {
        ok: true,
        feature: 'copy',
        targets: resolver.statementSlots(feature.targetObjects),
        axes: [],
        pattern: resolver.repeatSlot(feature.pattern),
      };
    }
    // The plane family, each form holding its own bases. All three extend
    // PlaneObjectBase, so the two that carry sources come first and the bare
    // literal (`plane('xy', 10)`) falls through to a base it can't re-target.
    if (feature instanceof PlaneMiddleRenderable) {
      return {
        ok: true,
        feature: 'plane',
        bases: [resolver.planeBaseSlot(feature.p1), resolver.planeBaseSlot(feature.p2)],
      };
    }
    if (feature instanceof PlaneFromObject) {
      return { ok: true, feature: 'plane', bases: [resolver.planeBaseSlot(feature.sourceObject)] };
    }
    if (feature instanceof PlaneObjectBase) {
      return { ok: true, feature: 'plane', bases: [OPAQUE] };
    }
    if (feature instanceof ExtrudeBase) {
      const kind = feature.getType() === 'cut' ? 'cut' as const : 'extrude' as const;
      if (feature instanceof ExtrudeToFace) {
        return {
          ok: true,
          feature: kind,
          profile: resolver.extrudeProfileSlot(feature),
          ...resolver.surfaceProfileSlots(feature),
          // The target face as viewport entities; 'first-face'/'last-face'
          // literals have no picked face to resolve.
          toFace: feature.face instanceof SceneObject
            ? resolver.entitiesSlot([feature.face])
            : OPAQUE,
        };
      }
      return { ok: true, feature: kind, profile: resolver.extrudeProfileSlot(feature), ...resolver.surfaceProfileSlots(feature) };
    }
    return { ok: false, reason: `${feature.getType()}() has no editable sources` };
  } finally {
    resolver.dispose();
  }
}

const OPAQUE: SourceSlot = { kind: 'opaque' };
const OPAQUE_END: EndSourceSlot = { kind: 'opaque' };

/**
 * What a consumed shape is mapped onto: the terminal solids; those and the
 * terminal surfaces (`bodies`); or, for an edge a curve tool reads, the
 * bodies first and then the edges and wires the prefix's curves and sketches
 * hold (`curves`).
 */
type MapScope = 'solids' | 'bodies' | 'curves';

/** The scope that applies no removal: every object reads as holding all it was given. */
const UNCONSUMED = new Set<SceneObject>();

class SourceResolver {
  private hasher = new ShapeHasher();
  private solids: Shape[] | null = null;
  private bodies: Shape[] | null = null;
  private keyMaps = new Map<string, Map<number, number>>();
  private callSiteCounts: Map<string, number> | null = null;

  constructor(private prefix: SceneObject[], private boundary: SelectionBoundary) {}

  dispose(): void {
    this.hasher.delete();
  }

  /** A sketch input, by call site — opaque when binding it could mis-target. */
  sketchSlot(obj: SceneObject | null): SourceSlot {
    return obj instanceof Sketch ? this.callSiteSlot(obj) : OPAQUE;
  }

  /**
   * The repeat a copy follows, by call site — a `repeat()` statement the
   * dialog's Pattern slot can point at; a repeat written inline in the copy
   * itself has none of its own and stays opaque.
   */
  repeatSlot(obj: SceneObject | null): SourceSlot {
    return obj instanceof RepeatBase ? this.callSiteSlot(obj) : OPAQUE;
  }

  /**
   * A wire input (a loft guide), by call site: a sketch or a curve producer,
   * the statements a wire slot can re-target.
   */
  wireSlot(obj: SceneObject | null): SourceSlot {
    return obj && this.isWireSource(obj) ? this.callSiteSlot(obj) : OPAQUE;
  }

  /**
   * Whether `obj` is a statement a wire slot names whole: a sketch, or a
   * curve producer — a helix, a curve tool's result, an imported curve. The
   * question is asked with no removal applied, as the edges are read: the
   * edited statement took its own path, and a curve an earlier statement
   * hid is still the one a later statement reads.
   */
  private isWireSource(obj: SceneObject): boolean {
    return obj instanceof Sketch || Producers.isCurveProducer(obj, UNCONSUMED);
  }

  /**
   * A revolve's axis input, by call site — an axis statement the dialog can
   * point at and highlight. An axis built inline in the revolve's own
   * arguments captures a line on the statement itself: see
   * {@link axisObjectSlot} for the inline forms that still resolve.
   */
  axisSlot(obj: SceneObject | null): SourceSlot {
    return obj instanceof AxisObjectBase ? this.axisObjectSlot(obj) : OPAQUE;
  }

  /**
   * A repeat's or a copy's axis input. A world-axis literal
   * (`repeat('linear', 'x', …)`) builds no scene object at all and stays
   * opaque — nothing to re-target, and the dialog reads `'x'` straight off the
   * argument text. A copy's connector axis resolves to the connector's site.
   */
  axisSourceSlot(source: RepeatAxisSource | CopyAxisSource): SourceSlot {
    if (source instanceof ConnectorAxis) {
      return this.connectorSlot(source.connector);
    }
    return source instanceof AxisObjectBase ? this.axisObjectSlot(source) : OPAQUE;
  }

  /**
   * An axis object by call site — the axis sibling of {@link planeSlot}. An
   * axis built inline in the statement's own arguments (`revolve('z')`,
   * `copy('linear', axis(…), …)`) has no standalone statement to re-target,
   * but two inline forms still resolve: the bare `axis(<edge>)` a dialog's
   * edge pick writes resolves to that edge, the pick the slot holds, and a
   * connector handed in where the axis goes (`revolve(bolt, s)`) to the
   * connector's site. An axis carrying its own offset or rotation does not —
   * the edge or connector alone would name a different line than the
   * statement builds.
   */
  private axisObjectSlot(obj: AxisObjectBase): SourceSlot {
    const slot = this.callSiteSlot(obj);
    if (slot.kind !== 'opaque') {
      return slot;
    }
    if (obj instanceof AxisFromEdge && obj.options == null && !(obj.source instanceof AxisObjectBase)) {
      return this.entitiesSlot([obj.source]);
    }
    if (obj instanceof AxisFromConnector && obj.options == null) {
      return this.connectorSlot(obj.connector);
    }
    return OPAQUE;
  }

  /**
   * A connector standing for an axis, by its site: the `connector()`
   * statement that declares it — the seed's, for one of its copies, with
   * the copy's slot (`bolt.instance(2)`). The dialog shows it as that
   * connector's chip and the ghost turns its Z axis.
   */
  private connectorSlot(connector: Connector): SourceSlot {
    const seed = connector instanceof ConnectorCopy ? connector.seed : connector;
    const site = this.callSiteSlot(seed);
    if (site.kind !== 'sketch') {
      return OPAQUE;
    }
    const slot = connector.copySlot();
    return {
      kind: 'connector', filePath: site.filePath, line: site.line, column: site.column,
      ...(slot !== undefined ? { slot } : {}),
    };
  }

  /**
   * A mirror's plane input, by call site — the plane sibling of
   * {@link axisSlot}. A plane built inline in the repeat's own arguments has
   * no standalone statement to re-target, but one inline form still resolves:
   * the bare `plane(<face>)` the dialog's face mode writes
   * (`repeat('mirror', select(face(…)))`) resolves to that face, the pick the
   * slot holds. A plane carrying its own offset or rotation does not — the
   * face alone would name a different plane than the statement builds.
   */
  planeSlot(obj: PlaneObjectBase): SourceSlot {
    const slot = this.callSiteSlot(obj);
    if (slot.kind !== 'opaque') {
      return slot;
    }
    if (obj instanceof PlaneFromObject && obj.optionsOrPosition == null
      && !(obj.sourceObject instanceof PlaneObjectBase)) {
      return this.entitiesSlot([obj.sourceObject]);
    }
    return OPAQUE;
  }

  /**
   * A split's cut: a sketched edge seeding it — a line's plane, a curve's
   * sheet — resolves to the edge's own statement inside the sketch, by call
   * site; a plane datum as a mirror's plane does; anything else — a surface,
   * a curve, a face or edge selection — as the operand a surface or curve
   * tool reads ({@link curveOperandSlot}).
   */
  splitCutSlot(obj: SplitCut): SourceSlot {
    if (obj instanceof CutterFromSketchEdge) {
      return this.callSiteSlot(obj.geometry);
    }
    if (obj instanceof PlaneObjectBase) {
      return this.planeSlot(obj);
    }
    return this.curveOperandSlot(obj);
  }

  /**
   * One base of a plane statement — what the plane dialog re-picks in that
   * slot. A base that is itself a statement (another plane, or the sketch or
   * curve an edge plane stands on) resolves by call site; anything else is a
   * selector, and resolves to the face or edge it named as viewport entities
   * on the pre-statement solids.
   */
  planeBaseSlot(obj: SceneObject): SourceSlot {
    if (obj instanceof PlaneObjectBase || this.isWireSource(obj)) {
      return this.callSiteSlot(obj);
    }
    return this.entitiesSlot([obj]);
  }

  /**
   * A hole placement: a declared connector by its statement (the dialog
   * re-picks it as a connector chip); a connector copy, a sketch point or an
   * anchored vertex has no statement of its own to re-target and stays
   * opaque, its argument text kept verbatim.
   */
  placementSlot(placement: HolePlacement): SourceSlot {
    if (placement instanceof Connector && placement.copySlot() === undefined) {
      return this.callSiteSlot(placement);
    }
    return OPAQUE;
  }

  /**
   * A custom feature's picked values, by name: a reference value its slot,
   * a list of them one slot per element. Scalars have none.
   */
  featureSlots(values: Readonly<Record<string, unknown>>): Record<string, SourceSlot | SourceSlot[]> {
    const slots: Record<string, SourceSlot | SourceSlot[]> = {};
    for (const [name, value] of Object.entries(values)) {
      if (value instanceof SceneObject) {
        slots[name] = this.referenceSlot(value);
      } else if (Array.isArray(value) && value.length > 0 && value.every(entry => entry instanceof SceneObject)) {
        slots[name] = value.map(entry => this.referenceSlot(entry));
      }
    }
    return slots;
  }

  /**
   * One scene object a custom feature reads, as its dialog picks it again:
   * a statement by call site, a selection as entities, an inline axis or
   * plane as the geometry it was built from.
   */
  private referenceSlot(obj: SceneObject): SourceSlot {
    if (this.isWireSource(obj)) {
      return this.callSiteSlot(obj);
    }
    // Locations, the way a hole's placements resolve: a declared connector
    // by its statement — a copy (`bolt.instance(2)`) has none of its own —
    // an anchor as the face or edge it is taken on, a point as nothing to
    // re-pick: the dialog keeps its text.
    if (obj instanceof Connector) {
      return this.placementSlot(obj);
    }
    if (obj instanceof AnchoredLazyVertex) {
      return this.entitiesSlot([obj.getSourceSelection()]);
    }
    if (obj instanceof LazyVertex || obj instanceof SolvedPoint) {
      return OPAQUE;
    }
    if (obj instanceof AxisObjectBase) {
      return this.axisObjectSlot(obj);
    }
    if (obj instanceof PlaneObjectBase) {
      return this.planeSlot(obj);
    }
    if (obj.isSelection() || obj.isLazy()) {
      return this.entitiesSlot([obj]);
    }
    return this.callSiteSlot(obj);
  }

  /**
   * One operand a surface tool reads as faces: a face selection as viewport
   * entities on the pre-statement solids and surfaces, a `plane()` as a
   * mirror's plane resolves, and anything else — a solid, a surface — by
   * the statement that built it.
   */
  faceOperandSlot(obj: SceneObject): SourceSlot {
    if (obj instanceof PlaneObjectBase) {
      return this.planeSlot(obj);
    }
    if (obj.isSelection() || obj.isLazy()) {
      return this.entitiesSlot([obj], 'bodies');
    }
    return this.callSiteSlot(obj);
  }

  /**
   * One operand a curve tool reads as curves: a sketch or a curve object by
   * the statement that built it, an edge selection as viewport entities on
   * the pre-statement solids and surfaces, or on the curve or sketch holding
   * the edge (one curve of a curve object, `ic.edges(1, 2)`), anything else
   * (a sketch statement) by its call site.
   */
  curveOperandSlot(obj: SceneObject): SourceSlot {
    if (this.isWireSource(obj)) {
      return this.callSiteSlot(obj);
    }
    if (obj.isSelection() || obj.isLazy()) {
      return this.entitiesSlot([obj], 'curves');
    }
    return this.callSiteSlot(obj);
  }

  /**
   * One guide of a fill: a curve as {@link curveOperandSlot} resolves it; a
   * point (its own vertex, or what `Fill.readGuide` reads as one) as the
   * vertex lying at it, on
   * what the rolled-back scene shows — a body first, then a sketch or a
   * curve — and opaque where no vertex lies there or the point cannot be
   * read.
   */
  guideSlot(obj: SceneObject): SourceSlot {
    const read: FillGuides = { guidePoints: [], guideCurves: [] };
    // A point the build took with its selection is still what it built: its own vertex.
    const built = obj.getAddedShapes();
    if (built.length > 0 && built.every(shape => shape.isVertex())) {
      read.guidePoints.push(...(built as Vertex[]).map(vertex => vertex.toPoint()));
    } else {
      try {
        Fill.readGuide(obj, 0, read);
      } catch {
        return this.curveOperandSlot(obj);
      }
    }
    if (read.guidePoints.length === 0 || read.guideCurves.length > 0) {
      return this.curveOperandSlot(obj);
    }
    const entities = read.guidePoints.map(point => this.mapPoint(point));
    return entities.every((entity): entity is PickRef => entity !== null) ? { kind: 'entities', entities } : OPAQUE;
  }

  /**
   * The vertex lying at `point`, as the viewport addresses it: the shape
   * that holds it — a terminal body, else a prefix object's own edge, wire
   * or vertex — and its index among that shape's vertices. Null when no
   * vertex before the statement lies there.
   */
  private mapPoint(point: Point): PickRef | null {
    // unit: OCCT-internal floor — two points at one place.
    const exact = mmTol(1e-7);
    const curves = this.prefix.filter(obj => !obj.isLazy()).flatMap(obj => obj.getAddedShapes()
      .filter(shape => !shape.isMetaShape() && (shape.isEdge() || shape.isWire() || shape.isVertex())));
    for (const shape of [...this.terminalBodies(), ...curves]) {
      const vertices = topologyVertices(shape);
      for (let index = 0; index * 3 < vertices.length; index++) {
        if (Math.hypot(vertices[index * 3] - point.x, vertices[index * 3 + 1] - point.y, vertices[index * 3 + 2] - point.z) < exact) {
          return { shapeId: shape.id, sub: { type: 'vertex', index } };
        }
      }
    }
    return null;
  }

  /**
   * One end of a bridge (see {@link EndSourceSlot}): a curve object's own
   * start or end by the curve's call site; any other end of an edge as
   * that edge, mapped onto what the rolled-back scene shows, and the end in
   * the edge's own sense; a bare point, or an edge nothing holds, opaque.
   */
  endSlot(obj: SceneObject): EndSourceSlot {
    if (obj instanceof CurveEndVertex) {
      const site = this.callSiteSlot(obj.curveObject);
      if (site.kind === 'sketch') {
        return { kind: 'curve-end', filePath: site.filePath, line: site.line, column: site.column, end: obj.walkEnd };
      }
    }
    let at: ReturnType<typeof CurveEnds.edgeEndOf>;
    try {
      at = CurveEnds.edgeEndOf(obj);
    } catch {
      return OPAQUE_END;
    }
    if (!at) {
      return OPAQUE_END;
    }
    const entity = this.mapShape(at.edge, 'curves');
    return entity ? { kind: 'edge-end', entity, end: at.end } : OPAQUE_END;
  }

  /**
   * What a tool's `.direction()` holds: an axis as an axis slot resolves (a
   * connector by its site), a plane as a mirror's plane does, a picked edge
   * or face as viewport entities on the pre-statement solids and surfaces,
   * anything else (a sketch line) by its call site. A world axis or origin
   * plane literal makes an axis or plane of the statement's own, with no
   * call site: `opaque`, read off the argument text.
   */
  directionSlot(obj: SceneObject): SourceSlot {
    if (obj instanceof AxisObjectBase) {
      return this.axisSlot(obj);
    }
    if (obj instanceof PlaneObjectBase) {
      return this.planeSlot(obj);
    }
    if (obj.isSelection() || obj.isLazy()) {
      return this.entitiesSlot([obj], 'bodies');
    }
    return this.callSiteSlot(obj);
  }

  /** Statements by call site — a repeat's targets are features, not sketches. */
  statementSlots(objects: SceneObject[] | null): SourceSlot[] {
    return (objects ?? []).map(obj => this.callSiteSlot(obj));
  }

  /** An input statement by call site — opaque when binding it could mis-target. */
  private callSiteSlot(obj: SceneObject): SourceSlot {
    if (obj.getCloneSource()) {
      return OPAQUE;
    }
    const loc = obj.getSourceLocation();
    // An inline argument captures a line on/inside the edited statement
    // itself — it has no standalone statement to re-target.
    if (!loc || loc.line >= this.boundary.line) {
      return OPAQUE;
    }
    if ((this.countCallSites().get(`${obj.getType()}@${loc.filePath}:${loc.line}:${loc.column}`) ?? 0) > 1) {
      return OPAQUE;
    }
    return { kind: 'sketch', filePath: loc.filePath, line: loc.line, column: loc.column };
  }

  /**
   * An extrude's or a cut's profile: as {@link profileSlot} reads it, or —
   * a solid face-sourced, `extrude(d, <face>)` — the faces it sweeps as
   * viewport entities.
   */
  extrudeProfileSlot(feature: ExtrudeBase): SourceSlot {
    return feature.faceSource && !feature.isSurface() ? this.entitiesSlot([feature.faceSource]) : this.profileSlot(feature);
  }

  /**
   * The profile of an extrude-family feature: a sketch, or nothing
   * pickable. In surface mode the profile is read as curves, whatever it
   * is: a sketch or a curve object by its statement, an edge selection as
   * entities on the pre-statement solids and surfaces (see
   * {@link curveOperandSlot}).
   */
  profileSlot(feature: ExtrudeBase): SourceSlot {
    if (feature.isSurface()) {
      const source = feature.getSource();
      return source ? this.curveOperandSlot(source) : OPAQUE;
    }
    return this.sketchSlot(feature.extrudable instanceof Sketch ? feature.extrudable : null);
  }

  /**
   * Every profile of a feature in surface mode, each read as
   * {@link profileSlot} reads the one: what the edit dialog's profile row
   * opens on, one chip per argument. Nothing for a solid, which has one.
   */
  surfaceProfileSlots(feature: ExtrudeBase): { profiles?: SourceSlot[] } {
    return feature.isSurface() ? { profiles: feature.getSources().map(source => this.curveOperandSlot(source)) } : {};
  }

  /**
   * A projection's sources: whole sketch statements by call site
   * (`project(s1)`), and everything else as viewport entities on the
   * pre-statement solids. A sketch entity referenced on its own
   * (`s1.geometries.c`) is sketch geometry with no pick to seed — it rides
   * `selection` and leaves it opaque, so the dialog keeps the verbatim text.
   */
  projectionSlots(sources: SceneObject[]): { selection: SourceSlot; sketches: SourceSlot[] } {
    const sketches = sources.filter(obj => obj instanceof Sketch).map(obj => this.callSiteSlot(obj));
    const rest = sources.filter(obj => !(obj instanceof Sketch));
    const selection: SourceSlot = rest.length === 0 && sketches.length > 0
      ? { kind: 'entities', entities: [] }
      : this.entitiesSlot(rest);
    return { selection, sketches };
  }

  /** A slot holding either a wire statement (a sketch, a curve producer) or a geometry selection (loft profile, sweep path). */
  mixedSlot(obj: SceneObject | null): SourceSlot {
    if (obj && this.isWireSource(obj)) {
      return this.callSiteSlot(obj);
    }
    return obj ? this.entitiesSlot([obj]) : OPAQUE;
  }

  /** Faces or edges a feature kept of the pre-statement solids, as viewport entities there; opaque when one is not shown. */
  facesSlot(shapes: Shape[]): SourceSlot {
    if (shapes.length === 0) {
      return OPAQUE;
    }
    const entities: PickRef[] = [];
    for (const shape of shapes) {
      const ref = this.mapShape(shape);
      if (!ref) {
        return OPAQUE;
      }
      entities.push(ref);
    }
    return { kind: 'entities', entities };
  }

  /**
   * Selection inputs as viewport entities on the pre-statement terminal
   * solids — or as far as `scope` reaches ({@link MapScope}). The
   * selections' `addedShapes` are the exact shapes the feature consumed at
   * build time.
   */
  entitiesSlot(selections: SceneObject[], scope: MapScope = 'solids'): SourceSlot {
    const shapes = selections.flatMap(sel => sel.getAddedShapes());
    if (shapes.length === 0) {
      return OPAQUE;
    }
    const entities: PickRef[] = [];
    for (const shape of shapes) {
      const ref = this.mapShape(shape, scope);
      if (!ref) {
        return OPAQUE;
      }
      entities.push(ref);
    }
    return { kind: 'entities', entities };
  }

  /**
   * Hash-map one consumed sub-shape onto a terminal solid's (or surface's)
   * mesh-order universe — failing that, in the `curves` scope, an edge onto
   * the curve or sketch holding it ({@link mapCurveEdge}).
   */
  private mapShape(shape: Shape, scope: MapScope = 'solids'): PickRef | null {
    const kind = shape.getType() === 'edge' ? 'edge' : shape.getType() === 'face' ? 'face' : null;
    if (!kind) {
      return null;
    }
    const key = this.hasher.key(shape.getShape());
    for (const solid of scope === 'solids' ? this.terminalSolids() : this.terminalBodies()) {
      const index = this.keyMapFor(solid, kind).get(key);
      if (index !== undefined) {
        return { shapeId: solid.id, sub: { type: kind, index } };
      }
    }
    return scope === 'curves' && kind === 'edge' ? this.mapCurveEdge(shape) : null;
  }

  /**
   * The solids a rollback to just before the statement displays: every
   * prefix object's own solids whose removal (if any) was recorded by a
   * feature outside the prefix — the same scope rule renderRollback applies.
   */
  private terminalSolids(): Shape[] {
    if (this.solids) {
      return this.solids;
    }
    const scope = new Set(this.prefix);
    this.solids = [];
    for (const obj of this.prefix) {
      if (obj.isLazy()) {
        continue;
      }
      for (const shape of obj.getOwnShapes({ excludeMeta: false, excludeGuide: false }, scope)) {
        if (shape.getType() === 'solid') {
          this.solids.push(shape);
        }
      }
    }
    return this.solids;
  }

  /**
   * An edge of a curve or of a sketch, as the viewport addresses it: the
   * prefix object's own edge or wire that holds it, and its index among
   * that shape's edges. Null when nothing before the statement holds it.
   */
  private mapCurveEdge(edge: Shape): PickRef | null {
    const key = this.hasher.key(edge.getShape());
    for (const obj of this.prefix) {
      if (obj.isLazy()) {
        continue;
      }
      for (const shape of obj.getAddedShapes()) {
        if ((shape.getType() !== 'edge' && shape.getType() !== 'wire') || shape.isMetaShape()) {
          continue;
        }
        const index = this.keyMapFor(shape, 'edge').get(key);
        if (index !== undefined) {
          return { shapeId: shape.id, sub: { type: 'edge', index } };
        }
      }
    }
    return null;
  }

  /** {@link terminalSolids} and the terminal surfaces, in prefix order. */
  private terminalBodies(): Shape[] {
    if (this.bodies) {
      return this.bodies;
    }
    const scope = new Set(this.prefix);
    this.bodies = [];
    for (const obj of this.prefix) {
      if (obj.isLazy()) {
        continue;
      }
      for (const shape of obj.getOwnShapes({ excludeMeta: false, excludeGuide: false }, scope)) {
        if (shape.getType() === 'solid' || shape.getType() === 'surface') {
          this.bodies.push(shape);
        }
      }
    }
    return this.bodies;
  }

  private keyMapFor(solid: Shape, kind: 'edge' | 'face'): Map<number, number> {
    const mapKey = `${solid.id}:${kind}`;
    let map = this.keyMaps.get(mapKey);
    if (!map) {
      map = new Map();
      const universe: Shape[] = kind === 'face'
        ? Explorer.findFacesWrapped(solid)
        : Explorer.findEdgesWrapped(solid);
      universe.forEach((sub: Shape, index: number) => {
        const key = this.hasher.key(sub.getShape());
        if (!map!.has(key)) {
          map!.set(key, index);
        }
      });
      this.keyMaps.set(mapKey, map);
    }
    return map;
  }

  private countCallSites(): Map<string, number> {
    if (this.callSiteCounts) {
      return this.callSiteCounts;
    }
    this.callSiteCounts = new Map();
    for (const obj of this.prefix) {
      const loc = obj.getSourceLocation();
      if (!loc) {
        continue;
      }
      const key = `${obj.getType()}@${loc.filePath}:${loc.line}:${loc.column}`;
      this.callSiteCounts.set(key, (this.callSiteCounts.get(key) ?? 0) + 1);
    }
    return this.callSiteCounts;
  }
}
