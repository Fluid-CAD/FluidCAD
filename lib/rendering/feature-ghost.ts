import type { FeatureScalar } from "../sdk/feature-inputs.js";
import type { TopoDS_Face } from "ocjs-fluidcad";
import type { BodyShape } from "../common/body-shape.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { ShapeFactory } from "../common/shape-factory.js";
import { SceneObject } from "../common/scene-object.js";
import { Shape } from "../common/shape.js";
import type { Sheet } from "../common/sheet.js";
import type { SweptSurfaceParts } from "../oc/swept-surface.js";
import { Wire } from "../common/wire.js";
import { Solid } from "../common/solid.js";
import { AxisObjectBase } from "../features/axis-renderable-base.js";
import { Connector } from "../features/connector.js";
import { ConnectorAxis } from "../features/connector-axis.js";
import { CopyLayout } from "../features/copy-layout.js";
import { CopyPattern } from "../features/copy-pattern.js";
import { RepeatBase } from "../features/repeat-base.js";
import {
  buildCircularCopyGhostMatrices, buildLinearCopyGhostMatrices,
} from "../features/copy-ghost.js";
import { buildExtrudeGhostSolids, ghostExtent, type ExtrudeGhostTarget } from "../features/extrude-ghost.js";
import { ExtrudeSurface } from "../features/extrude-surface.js";
import { SurfaceMode, type SurfaceProfile } from "../features/surface-mode.js";
import { RevolveSurface, RevolveTurn } from "../features/revolve-surface.js";
import { UnfillableProfile } from "../features/unfillable-profile.js";
import { buildRibGhostSolids } from "../features/rib-ghost.js";
import { buildHoleTool, fastenedAxis, resolveHoleDimensions, type HoleDimensions } from "../features/hole/hole-profile.js";
import { heldBodiesOf, liveBodiesIn, liveOperandShapes, liveSolidsIn, type LiveSolidOptions } from "../helpers/live-solids.js";
import { offSolidPart, offSolidRefusal, type SolidReshaper } from "../common/operand-check.js";
import { Vector3d } from "../math/vector3d.js";
import { buildFilletGhostBands } from "../features/fillet-ghost.js";
import { buildShellGhostWalls } from "../features/shell-ghost.js";
import { buildHelixGhostWires } from "../features/helix-ghost.js";
import {
  buildIntersectionWires, intersectionFaces, type IntersectionFaces, type IntersectionSide,
} from "../features/intersection-curve-geometry.js";
import { buildProjectedWires, naturalDirection } from "../features/projected-curve-geometry.js";
import { buildOffsetCurveWires } from "../features/offset-curve-geometry.js";
import { Bridge } from "../features/bridge.js";
import { CompositeCurve } from "../features/composite-curve.js";
import { Thicken } from "../features/thicken.js";
import { OffsetSurface } from "../features/offset-surface.js";
import { DeleteFace, type DeleteFaceGroup } from "../features/delete-face.js";
import { buildDeleteFaceGhostParts } from "../features/delete-face-ghost.js";
import type { DeleteFaceMode } from "../oc/delete-face-ops.js";
import { Fill, type FillGuides } from "../features/fill.js";
import { CurveObject } from "../features/curve-object.js";
import { CurveEndVertex, type CurveEnds as RecordedCurveEnds } from "../features/curve-end-vertex.js";
import { CurveEnds, type CurveEnd } from "../helpers/curve-end.js";
import { VertexPointSynthesizer } from "../selection/vertex-synthesis.js";
import { sketchGeometryOwner } from "../features/2d/projection.js";
import { FaceOperand, type BodyFaces, type HeldFace } from "../helpers/face-operand.js";
import { DirectionInput } from "../helpers/direction-input.js";
import { Tab, type WallUnder } from "../features/sheet-metal/tab.js";
import { Flange, type EdgeToolNames } from "../features/sheet-metal/flange.js";
import { ContourFlange } from "../features/sheet-metal/contour-flange.js";
import { convertLength } from "../units/units.js";
import { LoftedFlange, type LoftSide } from "../features/sheet-metal/lofted-flange.js";
import { LoftSkin } from "../oc/sheet-metal/loft-skin.js";
import { Hem } from "../features/sheet-metal/hem.js";
import type { HemPosition, HemType } from "../oc/sheet-metal/hem-section.js";
import { Bend, type BendLineRead, type LineWords } from "../features/sheet-metal/bend.js";
import { Jog } from "../features/sheet-metal/jog.js";
import { Cutout, type CutoutThrough, type CutoutTools } from "../features/sheet-metal/cutout.js";
import { Unbend } from "../features/sheet-metal/unbend.js";
import { Rebend } from "../features/sheet-metal/rebend.js";
import { CutoutOps, type CutoutExtent } from "../oc/sheet-metal/cutout-ops.js";
import { ContourProfile, type ContourSide } from "../oc/sheet-metal/contour-section.js";
import { FlangeCorners, type FlangeEdgeRead, type FlangePlan } from "../features/sheet-metal/flange-corners.js";
import { FlangeGeometry, type FlangeMeasure, type FlangePosition } from "../features/sheet-metal/flange-geometry.js";
import { SheetModel } from "../features/sheet-metal/sheet-model.js";
import { EdgeWallOps } from "../oc/sheet-metal/edge-wall-ops.js";
import type { BendReliefShape } from "../oc/sheet-metal/relief-ops.js";
import { SheetMetalRules, type CornerReliefType } from "../features/sheet-metal/rules.js";
import { SheetMetalPart } from "../features/sheet-metal/sheet-metal-part.js";
import { BuildError } from "../common/build-error.js";
import { StripRefusal } from "../oc/sheet-metal/fold-ops.js";
import { JogRefusal } from "../oc/sheet-metal/jog-ops.js";
import { describeError } from "../common/describe-error.js";
import {
  HelixSourceKind, resolveHelixEdgeSource, resolveHelixFaceSource,
} from "../features/helix-geometry.js";
import { buildLoftGhostSolids, buildLoftGhostSurfaces, loftMatchLines, LoftGhostOptions, LoftGhostProfile } from "../features/loft-ghost.js";
import { LoftSurface } from "../features/loft-surface.js";
import { buildOffsetGhostWires } from "../features/2d/offset-ghost.js";
import { buildFillet2DGhostArcs } from "../features/fillet2d-ghost.js";
import { Sketch } from "../features/2d/sketch.js";
import { buildPlaneGhostQuad, PlaneGhostBase, PlaneGhostSource } from "../features/plane-ghost.js";
import { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { sketchEdgeCutter } from "../features/cutter-from-sketch-edge.js";
import { SplitCutSource, type ResolvedCut } from "../features/split-cutter.js";
import { SplitStock, type SplitMode, type SplitTarget, type StockBody } from "../features/split-stock.js";
import { Split } from "../features/split.js";
import {
  buildCircularGhostMatrices, buildLinearGhostMatrices, buildMirrorGhostMatrices,
  buildRotateGhostMatrices, linearGhostInstanceCount, RepeatGhostDirection, RepeatGhostSweep,
} from "../features/repeat-ghost.js";
import { buildRevolveGhostSolids } from "../features/revolve-ghost.js";
import { buildSweepGhostSolids, extendedSpine } from "../features/sweep-ghost.js";
import { SweepSurface } from "../features/sweep-surface.js";
import { BoundingBox, Extrudable } from "../helpers/types.js";
import { GeometrySceneObject } from "../features/2d/geometry.js";
import type { RegionPick } from "../features/2d/regions/region-wire.js";
import { resolveRegionPicks, sourceRegionContext } from "../features/2d/regions/source-regions.js";
import { throughAllLength } from "../helpers/through-all.js";
import type { ShellJoinType } from "../core/interfaces.js";
import { Axis, StandardAxis, toAxis } from "../math/axis.js";
import { Matrix4 } from "../math/matrix4.js";
import { Plane, PlaneRotationAxes, toPlane } from "../math/plane.js";
import { Point, Point2D } from "../math/point.js";
import { BooleanOps } from "../oc/boolean-ops.js";
import { EdgeOps } from "../oc/edge-ops.js";
import { EdgeQuery } from "../oc/edge-query.js";
import { Explorer } from "../oc/explorer.js";
import { FaceQuery } from "../oc/face-query.js";
import type { LoftEndCondition } from "../oc/loft-ops.js";
import type { MeshSettings } from "../oc/mesh.js";
import { ShapeProps } from "../oc/props.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { SheetOps } from "../oc/sheet-ops.js";
import { SplitOps } from "../oc/split-ops.js";
import { FaceOps } from "../oc/face-ops.js";
import { CurveOperand } from "../helpers/curve-operand.js";
import { Producers } from "../selection/producers.js";
import { MeshBuilder } from "./mesh-builder.js";
import { ColorTransfer } from "../oc/color-transfer.js";
import { ShapeHistoryTracker, type ShapeHistory } from "../common/shape-history-tracker.js";
import { transformMeshes } from "./mesh-transform.js";
import { MeshPieces } from "./mesh-pieces.js";
import { renderFacePatch } from "./render-face.js";
import { Scene, SceneObjectMesh } from "./scene.js";
import { getActiveUnit, withUnit } from "../units/registry.js";
import { GhostScene } from "./ghost-scene.js";
import { CustomFeatureGhost, type CustomGhostRequest } from "./custom-feature-ghost.js";
import { mmTol } from "../units/tolerance.js";

/**
 * A dialog's live geometry request, every value already resolved to a number
 * (expression resolution is the server's job — the kernel never parses code).
 * Discriminated on `feature` so later features add a branch, not an endpoint.
 */
export type FeatureGhostRequest =
  | ExtrudeGhostRequest
  | RibGhostRequest
  | TabGhostRequest
  | FlangeGhostRequest
  | ContourFlangeGhostRequest
  | LoftedFlangeGhostRequest
  | HemGhostRequest
  | BendGhostRequest
  | JogGhostRequest
  | CutoutGhostRequest
  | UnbendGhostRequest
  | RebendGhostRequest
  | HoleGhostRequest
  | RevolveGhostRequest
  | SweepGhostRequest
  | LoftGhostRequest
  | FilletGhostRequest
  | ShellGhostRequest
  | HelixGhostRequest
  | IntersectionCurveGhostRequest
  | ProjectedCurveGhostRequest
  | OffsetCurveGhostRequest
  | BridgeGhostRequest
  | CompositeCurveGhostRequest
  | ThickenGhostRequest
  | OffsetSurfaceGhostRequest
  | FillGhostRequest
  | DeleteFaceGhostRequest
  | RepeatGhostRequest
  | CopyGhostRequest
  | MirrorGhostRequest
  | SplitGhostRequest
  | RotateGhostRequest
  | TranslateGhostRequest
  | PlaneGhostRequest
  | OffsetGhostRequest
  | Fillet2DGhostRequest
  | Copy2DGhostRequest
  | Mirror2DGhostRequest
  | CustomGhostRequest;

export type { CustomGhostRequest, GhostCustomRef } from "./custom-feature-ghost.js";

export type ExtrudeGhostRequest = {
  feature: 'extrude';
  op: 'add' | 'remove' | 'new';
  distance: number | null;
  distance2: number | null;
  symmetric: boolean;
  draft: number | null;
  /** `.endOffset()` — pulls each swept end back by this much; null for none. */
  endOffset: number | null;
  drill: boolean;
  thin: [number] | [number, number] | null;
  /**
   * The profile to extrude: a sketch by its producing statement, or a face
   * picked on a scene solid — `extrude(d, <face>)`, which sweeps the face
   * itself and so takes no regions and no thin offsets. In surface mode, a
   * sketch or a curve by its statement, or picked edges.
   */
  profile: GhostExtrudeProfileRef;
  /**
   * Surface mode — `extrude(…).surface()`: the answer is the surfaces the
   * profile's curves sweep, as bodies of kind `surface`, built by the call
   * the feature's build makes. `distance`, `distance2`, `symmetric` and
   * `endOffset` are read as for a solid. `op` and `drill` are not read: a
   * surface is always a body of its own, and the dialog has no way to say
   * the statement wrote either. What the build refuses is refused here in
   * its words: thin offsets, a draft, region picks, an up-to-face target, a
   * face as the profile.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
  /**
   * The "Up to face" directions: the extrusion ends on this target and the
   * distance fields are not read. Absent is the distance form.
   */
  toFace?: GhostExtrudeTargetRef;
};

/**
 * An extrude's profile: a statement by its call site — a sketch, or in
 * surface mode a curve as well — a picked face of a scene solid, or, for
 * surface mode, picked edges of the scene's bodies and curves.
 */
export type GhostExtrudeProfileRef =
  | GhostCurveProfileRef
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The profile of a feature that sweeps a sketch, or in surface mode its
 * curves: a statement by its call site — a sketch, or in surface mode a
 * curve as well — or, for surface mode, picked edges of the scene's bodies
 * and curves, or several of these read as one profile (`curves`): the
 * statements — a sketch, a curve, one entity of a sketch by its own line —
 * and the picked edges together.
 */
export type GhostCurveProfileRef =
  | { filePath: string; line: number }
  | { kind: 'edges'; edges: { shapeId: string; index: number }[] }
  | { kind: 'curves'; statements: { filePath: string; line: number }[]; edges: { shapeId: string; index: number }[] };

/**
 * Where an up-to-face extrude ends, as the dialog addresses it: a picked face
 * on a scene solid, or the `'first-face'` / `'last-face'` literal the
 * statement writes — resolved here against every face in the rendered scene,
 * the way the kernel resolves it at build time.
 */
export type GhostExtrudeTargetRef =
  | { kind: 'first-face' }
  | { kind: 'last-face' }
  | { kind: 'face'; shapeId: string; index: number };

export type TabGhostRequest = {
  feature: 'tab';
  op: 'add' | 'new';
  flip: boolean;
  symmetric: boolean;
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The dialog's region picks, as an extrude's. */
  regions?: RegionPick[];
  /**
   * The thickness the dialog asks for while the part states no rules: it
   * will write the `sheetMetal()` with the tab. Null reads the thickness
   * from the rules the part states.
   */
  thickness: number | null;
  /**
   * Edit mode: the edited tab's own call site. The wall its sketch was
   * drawn on has since merged with the tab, so it is read from what that
   * tab found when it built.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The flange — `flange(length, edges)`: the bends and the walls the
 * statement would sweep along the picked edges, each over the part of its
 * edge the width options leave, with their corners as the build makes
 * them: mitred or ending square, and the bends cut back where a corner
 * relief takes them. The trim of the wall the edges are on and the reliefs
 * cut from it are the build's alone. What the build refuses of these values
 * is refused here in its words.
 *
 * The answer's `derived` carries each edge as the flange reads it, for the
 * dialog's dimensions on the model: `edgeCount`, then per edge `i` (in the
 * request's order) `frame<i>.originX/Y/Z` (the edge's start),
 * `frame<i>.alongX/Y/Z`, `frame<i>.outwardX/Y/Z`, `frame<i>.upX/Y/Z`,
 * `frame<i>.edgeLength`, `frame<i>.spanStart` and `frame<i>.spanLength`;
 * the first edge's are also given without the prefix.
 */
export type FlangeGhostRequest = {
  feature: 'flange';
  op: 'add' | 'new';
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on: one or more. */
  edges: GhostEntityRef[];
  /** The length as written; null for a flange that ends on `upTo`. */
  length: number | null;
  /** The target the wall ends on; null for a flange with a length. */
  upTo: GhostPlaneRef | null;
  angle: number;
  flip: boolean;
  position: FlangePosition;
  from: FlangeMeasure;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** The width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendReliefShape | null;
  reliefDepth: number | null;
  reliefWidth: number | null;
  /** Whether walls meeting at an outside corner are mitred (true, the default) or end square. */
  miter: boolean;
  /** The statement's own gap between walls that meet at a corner; null follows the rules. */
  gap: number | null;
  /** The statement's own corner relief; null follows the rules. */
  cornerRelief: CornerReliefType | null;
};

/**
 * The hem — `hem(length, edges)`: the fold and the returning flat the
 * statement would sweep along the picked edges, each over the part of its
 * edge the width options leave, with their corners as the build makes them.
 * The trim of the wall and the reliefs are the build's alone. What the
 * build refuses of these values is refused here in its words. `derived`
 * carries each edge's frame and span as the flange's does.
 */
export type HemGhostRequest = {
  feature: 'hem';
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on: one or more. */
  edges: GhostEntityRef[];
  /** The length as written; null for a rolled hem. */
  length: number | null;
  type: HemType;
  /** The statement's own gap, radius and roll angle; null takes the type's default. A value the type does not use is ignored. */
  gap: number | null;
  radius: number | null;
  angle: number | null;
  flip: boolean;
  position: HemPosition;
  /** The statement's own K-factor; null follows the rules. */
  kFactor: number | null;
  /** The width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendReliefShape | null;
  reliefDepth: number | null;
  reliefWidth: number | null;
  /** Whether hems meeting at an outside corner are mitred (true, the default) or end square. */
  miter: boolean;
};

/**
 * The contour flange — `contourFlange(profile)` or `contourFlange(profile,
 * edges)`: the section folded from the open profile, swept along the
 * sketch plane's normal for one that starts a part, or along the picked
 * edges with their corners as the build makes them. What the build refuses
 * is refused here in its words.
 *
 * Along edges the answer's `derived` carries each edge's frame as the
 * flange's does, for the dialog's dimensions on the model.
 */
export type ContourFlangeGhostRequest = {
  feature: 'contour-flange';
  op: 'add' | 'new';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The picked edges of a wall, or narrow faces of one, on the solid they were picked on; empty for a contour flange that starts a part. */
  edges: GhostEntityRef[];
  /** Starting a part: the distance as written — along the normal; with `distance2`, against it too. */
  distance: number | null;
  distance2: number | null;
  symmetric: boolean;
  /** Starting a part: the side of the profile the sheet goes to; null is the left. */
  side: ContourSide | null;
  /** The statement's own radius of the sharp corners; null follows the rules. */
  radius: number | null;
  /**
   * Starting a part while the part states no rules: the thickness the
   * dialog will write the `sheetMetal()` with. Null reads the rules.
   */
  thickness: number | null;
  /** Along edges: the width options as the statement writes them; all null is the whole edge. */
  width: number | null;
  offset: number | null;
  offsetFrom: 'start' | 'end';
  inset: [number, number] | null;
  miter: boolean;
  gap: number | null;
  cornerRelief: CornerReliefType | null;
};

/**
 * The lofted flange — `loftedFlange(a, b)`: the transition between two
 * profile sketches as the build makes it, walls, bends and the rip. What
 * the build refuses is refused here in its words. The answer's `derived`
 * carries `ripX`, `ripY`, `ripZ`, the point of the first profile where the
 * sheet is split (absent for open profiles) — the default place while the
 * dialog names none — and `warning` when a curved region asked rolled
 * stays faceted.
 */
export type LoftedFlangeGhostRequest = {
  feature: 'lofted-flange';
  op: 'add' | 'new';
  /** The producing statement of the first profile's sketch. */
  profile: { filePath: string; line: number };
  /** The producing statement of the second profile's sketch. */
  second: { filePath: string; line: number };
  /** Bends per curved region; null takes them from the tolerance. */
  facets: number | null;
  /** How far a facet may stand off its curve; null is the default. */
  tolerance: number | null;
  rolled: boolean;
  /** Which side of the profiles the thickness goes to; null is outside. */
  side: LoftSide | null;
  /** A point of the first profile where the sheet is split, in the model; null is the default place. */
  rip: [number, number, number] | null;
  /**
   * While the part states no rules: the thickness the dialog will write
   * the `sheetMetal()` with. Null reads the rules.
   */
  thickness: number | null;
};

/**
 * The bend — `bend(lines)`: the wall folded along each line, as the build
 * folds it. The answer is every face the statement makes or moves (the
 * bends and the sides that moved, in their folded place), as one body.
 * What the build refuses is refused here in its words.
 *
 * The answer's `derived` carries each line as the build read it, for the
 * dialog's glyph on the model: `lineCount`, then per line `i` (in the
 * request's order) `line<i>.middleX/Y/Z` (the middle of the line carried
 * across the wall), `line<i>.fixedX/Y/Z` (in the wall's plane, square to
 * the line, towards the side that stays), `line<i>.normalX/Y/Z` (out of
 * the face the line is on) and `line<i>.length`; the first line's are also
 * given without the prefix.
 *
 * In edit mode `exclude` names the edited bend's own call site: the lines
 * and the wall read as of just before it — the applied bend took the
 * lines and folded the wall the scene now holds.
 */
export type BendGhostRequest = {
  feature: 'bend';
  /**
   * The line row's picks, in pick order: a sketch line by its own
   * statement (the line inside a sketch drawn on a wall's face), or a
   * straight edge of a wall by its viewport address.
   */
  lines: GhostOperandRef[];
  angle: number;
  flip: boolean;
  keep: 'larger' | 'other';
  align: 'center' | 'start' | 'end';
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** Edit mode: the edited bend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The jog — `jog(line, offset)`: the wall stepped along the line, as the
 * build steps it. The answer is every face the statement makes or moves
 * (the two bends, the middle wall and the far side, in their place), as one
 * body. What the build refuses — an offset too small for the two bends
 * (naming the smallest), a jog that runs off its wall or into a bend
 * (naming the offset or the side that fits) — is refused here in its words.
 *
 * The answer's `derived` carries the line as the build read it, for the
 * dialog's glyph on the model, as a bend's does for one line: `lineCount`
 * (1), `middleX/Y/Z`, `fixedX/Y/Z`, `normalX/Y/Z`, `length` (also with the
 * `line0.` prefix), and the layout: `minimum` (the smallest offset of this
 * measure), `added` (how much longer the flat grows, 0 while material is
 * preserved).
 *
 * In edit mode `exclude` names the edited jog's own call site: the line
 * and the wall read as of just before it.
 */
export type JogGhostRequest = {
  feature: 'jog';
  /** The line row's pick: one sketch line by its own statement, or a straight edge of a wall by its viewport address. */
  line: GhostOperandRef[];
  offset: number;
  measure: 'inside' | 'outside' | 'overall';
  angle: number;
  flip: boolean;
  keep: 'larger' | 'other';
  fixedLength: boolean;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: number | null;
  kFactor: number | null;
  /** Edit mode: the edited jog's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The unbend — `unbend(bends)`: the part with the bends laid flat, as the
 * build lays them, drawn as one body. What the build refuses (a face that
 * is no bend's, bends of two parts, a part with no bend, a side that would
 * run into the part once flat) is refused here in its words. The answer's
 * `derived` carries `bendCount`, the bends laid flat.
 *
 * In edit mode `exclude` names the edited unbend's own call site: the part
 * is read as of just before it.
 */
export type UnbendGhostRequest = {
  feature: 'unbend';
  /** The Bends row's picks: faces of bends, by viewport address. */
  bends: { shapeId: string; index: number }[];
  /** Every bend of the part: the statement names none. */
  all: boolean;
  /** The face to keep in place; null for the part's first wall. */
  fixed: { shapeId: string; index: number } | null;
  /** Edit mode: the edited unbend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The rebend — `rebend(u)`: the part with the unbend's bends folded back,
 * as the build folds them, drawn as one body; what the build refuses (a
 * strip that is no longer a flat strip one sheet thick, a side that runs
 * into the part) is refused here in its words.
 */
export type RebendGhostRequest = {
  feature: 'rebend';
  /** The unbend to fold back, by its statement; null when there is none. */
  unbend: { filePath: string; line: number } | null;
  /** Edit mode: the edited rebend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The cut-out — `cutout(profile)`: the material it would remove, the
 * profile projected along its sketch's normal onto the walls it meets and
 * cut through each square to the sheet. What the build refuses (an open
 * profile, a profile that meets no wall, a cut that would reach a bend) is
 * refused here in its words.
 *
 * The answer's `derived` carries `tilted`: whether the sketch is tilted to
 * a wall the cut goes through, where the dialog offers its Extent row.
 */
export type CutoutGhostRequest = {
  feature: 'cutout';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  extent: CutoutExtent;
  through: CutoutThrough;
  /** The `.scope(…)` solids by producing statement; empty means every part in the scene. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited cut-out's own call site — its cut is unwound before the walls are read. */
  exclude?: { filePath: string; line: number };
};

export type RibGhostRequest = {
  feature: 'rib';
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. Nonzero. */
  thickness: number;
  parallel: boolean;
  extend: boolean;
  draft: number | null;
  /** The producing statement of the spine sketch. */
  spine: { filePath: string; line: number };
  /**
   * The `.scope(…)` solids by producing statement; empty means the rib
   * conforms to every solid in the scene (the kernel's own default).
   */
  scope: { filePath: string; line: number }[];
  /**
   * Edit mode: the edited rib statement's own call site. The scene already
   * contains that rib — built and fused — so the scope solids are read as of
   * just before it (its consumption and its own body unwound); conforming
   * the new prism against a body that already contains the applied rib
   * leaves only boundary slivers.
   */
  exclude?: { filePath: string; line: number };
};

export type HoleGhostRequest = {
  feature: 'hole';
  /** One frame per placement: the surface point and the outward normal, world space. */
  frames: { origin: [number, number, number]; normal: [number, number, number] }[];
  diameter: number;
  /** Blind depth to the shoulder; null is through all. */
  depth: number | null;
  tipAngle: number | null;
  counterbore: { diameter: number; depth: number } | null;
  countersink: { diameter: number; angle: number } | null;
  /** The `.scope(…)` solids by producing statement; empty sizes a through hole to every solid. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited hole's own call site — its cut is unwound before the stock is measured. */
  exclude?: { filePath: string; line: number };
  /**
   * `.fasten(…)`: the tap-drill diameter of one more bore per placement, into
   * the next solid along its axis past the clearance (see fastenedAxis) —
   * through that solid, or to `depth` from the face the axis enters it
   * through. The clearance tool stops where that solid begins.
   */
  fasten?: { diameter: number; depth?: number | null; tipAngle?: number | null } | null;
};

export type RevolveGhostRequest = {
  feature: 'revolve';
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees. */
  angle: number;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [number] | [number, number] | null;
  /**
   * The profile to revolve: a sketch by its producing statement. In surface
   * mode, a sketch or a curve by its statement, or picked edges.
   */
  profile: GhostCurveProfileRef;
  axis: GhostAxisRef;
  /**
   * Surface mode — `revolve(…).surface()`: the answer is the surfaces the
   * profile's curves turn into, as bodies of kind `surface`, built by the
   * call the feature's build makes. `angle`, `symmetric` and `axis` are
   * read as for a solid; an angle of zero shows nothing. `op` is not read:
   * a surface is always a body of its own. What the build refuses is
   * refused here in its words: thin offsets, region picks, a profile with
   * no curve, one that forks, lies on the axis or crosses it.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
};

/**
 * An axis slot on the wire (revolve, helix, repeat, rotate, copy): a world
 * axis clicked in the viewport, an `axis()` statement by call site, an edge
 * picked in the viewport, or a connector — by its `connector()` statement's
 * call site, plus the pattern slot for one of its copies
 * (`bolt.instance(2)`) — standing for its Z axis through its origin
 * ({@link ConnectorAxis}): the things every axis slot can hold, mirrored
 * from the apply request's own axis ref. "Keep the current axis" never
 * reaches here; the client resolves it to what the edited statement's own
 * axis names first.
 */
export type GhostAxisRef =
  | { kind: 'standard'; axis: StandardAxis }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number };

export type SweepGhostRequest = {
  feature: 'sweep';
  op: 'add' | 'remove' | 'new';
  thin: [number] | [number, number] | null;
  /**
   * The profile to sweep: a sketch by its producing statement. In surface
   * mode, a sketch or a curve by its statement, or picked edges.
   */
  profile: GhostCurveProfileRef;
  path: GhostPathRef;
  /** `.extend('start', …)` lead-in before the path, or null. */
  extendStart?: number | null;
  /** `.extend('end', …)` run-out past the path, or null. */
  extendEnd?: number | null;
  /**
   * Surface mode — `sweep(…).surface()`: the answer is the surfaces the
   * profile's curves leave along the path, as bodies of kind `surface`,
   * built by the call the feature's build makes. `path`, `extendStart` and
   * `extendEnd` are read as for a solid. `op` is not read: a surface is
   * always a body of its own. What the build refuses is refused here in its
   * words: thin offsets, region picks, a profile with no curve or one that
   * forks, a path with a sharp corner.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
  /**
   * The dialog's region picks: the declared names and/or boundaries of the
   * regions to build. Absent builds every region; an empty list is the
   * argument-less `.region()`, which builds nothing.
   */
  regions?: RegionPick[];
};

/**
 * The sweep dialog's path slot on the wire: a wire statement by call site — a
 * sketch or a helix, the two things the slot accepts as a named source — or
 * the edges picked in the viewport, which the apply writes as a selector. As
 * with the revolve's axis, "keep the current path" never reaches here; the
 * client resolves it to one of the two first.
 */
export type GhostPathRef =
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

export type LoftGhostRequest = {
  feature: 'loft';
  op: 'add' | 'remove' | 'new';
  thin: [number] | [number, number] | null;
  /** The sections to skin through, in the loft's argument order. */
  profiles: GhostSectionRef[];
  /** Side rails, by producing statement — a sketch or a helix. */
  guides: { filePath: string; line: number }[];
  startCondition: GhostLoftCondition | null;
  endCondition: GhostLoftCondition | null;
  /** World-space points, one per profile in each connection. */
  connections?: [number, number, number][][];
  /**
   * Surface mode — `loft(…).surface()`: the answer is the surface skinned
   * through the profiles' curves, as a body of kind `surface`, built by the
   * call the feature's build makes. Each section is a statement read as
   * curves — a sketch, a curve, one entity of a sketch by its own line — or
   * picked edges, one profile each; `guides`, `connections` and the
   * conditions are read as for a solid. `op` is not read: a surface is
   * always a body of its own. What the build refuses is refused here in its
   * words: thin offsets, a face as a profile, a profile with no curve, one
   * of several chains or one that forks, open and closed profiles mixed.
   *
   * (This flag asks for a surface. The `surface` field of a refused answer
   * is another thing: it marks a reason worth showing to the user.)
   */
  surface?: boolean;
};

/**
 * One loft section on the wire: a sketch by call site, or faces picked in the
 * viewport. A chip holds a single pick, but an edit dialog's kept argument
 * resolves to whatever faces its `select()` named — hence the list. In
 * surface mode, the statement is any that holds curves (a sketch, a curve,
 * one entity of a sketch by its own line), and the edges picked in the
 * viewport are one profile.
 */
export type GhostSectionRef =
  | { kind: 'sketch'; filePath: string; line: number }
  | { kind: 'faces'; entities: { shapeId: string; index: number }[] }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/** A takeoff condition as the dialog states it (`.startCondition(type, mag)`). */
export type GhostLoftCondition = { type: 'normal' | 'tangent'; magnitude: number };

/**
 * The edge-modifying features. They ghost differently from the swept ones:
 * there is no standalone body to build, only the surfaces the feature lays
 * along edges of a solid that already exists — see `buildFilletGhostBands`.
 */
export type FilletGhostRequest = {
  feature: 'fillet' | 'chamfer';
  /** Fillet radius, or the chamfer's first distance. */
  value: number;
  /** The chamfer's second value; null is the equal-distance overload. */
  distance2: number | null;
  /** The chamfer's second value is an angle in degrees, not a distance. */
  isAngle: boolean;
  /** The picks, each by the solid it was made on and its index there. */
  edges: GhostEntityRef[];
};

/**
 * A viewport pick: a scene shape, which kind of subshape was clicked, and its
 * index in that shape's mesh order. A face pick means "every edge of that
 * face" — the edge features explode faces at build time.
 */
export type GhostEntityRef = { shapeId: string; index: number; kind: 'edge' | 'face' };

/**
 * The shell. It modifies a solid the scene already holds, like a fillet, so
 * it carries no `op` and no profile: the dialog's thickness and join, and the
 * faces to leave open. What comes back is the walls the hollowing would
 * create — see `buildShellGhostWalls`.
 */
export type ShellGhostRequest = {
  feature: 'shell';
  /** Wall thickness: negative hollows inward, positive builds the wall outside the solid. */
  thickness: number;
  /** How the offset walls meet at a corner — `shell().join()`. */
  joinType: ShellJoinType;
  /** The faces to open, each by the solid it was picked on and its index there. */
  faces: GhostFaceRef[];
};

/** A viewport face pick: a scene shape and the face's index in its mesh order. */
export type GhostFaceRef = { shapeId: string; index: number };

/**
 * The helix. It sweeps nothing and modifies nothing: the feature IS a curve,
 * so its ghost is that curve, and it carries neither an `op` nor a profile —
 * just the source it coils around and the dialog's dimensions, each null when
 * the field is empty and the API default applies.
 */
export type HelixGhostRequest = {
  feature: 'helix';
  source: GhostHelixSourceRef;
  radius: number | null;
  endRadius: number | null;
  pitch: number | null;
  turns: number | null;
  height: number | null;
  startOffset: number | null;
  endOffset: number | null;
};

/**
 * What the helix dialog's source slot holds, on the wire. The first four are
 * the axis family ({@link GhostAxisRef}) — a world axis, an `axis()`
 * statement, a connector, and an edge the dialog turns into `axis(<edge>)`. The last two
 * are the helix's own: a cylindrical or conical face (the From-face tab), and
 * a bare edge used as the source directly, which only an edit dialog produces
 * — `helix(select(edge().circle()))` coils in that circle's frame, and reading
 * it as an axis instead would ghost a different curve, or none at all.
 */
export type GhostHelixSourceRef =
  | { kind: 'standard'; axis: StandardAxis }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  | { kind: 'axis-edge'; shapeId: string; index: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The intersection curve — `intersect(first, second)` outside a sketch: the
 * curve where the two rows' picks meet, built by the call the feature's
 * build makes. Each row lists its picks in pick order, the order the
 * statement writes them in.
 */
export type IntersectionCurveGhostRequest = {
  feature: 'intersection-curve';
  first: GhostOperandRef[];
  second: GhostOperandRef[];
};

/**
 * The projected curve — `project(source, target)` outside a sketch: the
 * source row's curves thrown onto the target row's faces, built by the call
 * the feature's build makes. Each row lists its picks in pick order, the
 * order the statement writes them in. `direction` is what `.direction()`
 * holds, null when it is left out (the normal of the plane the source lies
 * in); with mode `'normal'` it must be null, and a direction sent with it is
 * refused as the build refuses it.
 */
export type ProjectedCurveGhostRequest = {
  feature: 'projected-curve';
  source: GhostOperandRef[];
  target: GhostOperandRef[];
  mode: 'direction' | 'normal';
  direction: GhostDirectionRef | null;
  keep: 'nearest' | 'all';
};

/**
 * The offset curve — `offset(distance, edges, { on })` outside a sketch: a
 * curve beside the `edges` row's curves at `distance` (signed: positive to
 * the left), lying on the `on` row's faces, built by the call the feature's
 * build makes. Each row lists its picks in pick order, the order the
 * statement writes them in. A zero distance is refused as the build
 * refuses it.
 */
export type OffsetCurveGhostRequest = {
  feature: 'offset-curve';
  distance: number;
  edges: GhostOperandRef[];
  on: GhostOperandRef[];
};

/**
 * The bridge — `bridge(from, to)`: a smooth curve between two ends, built by
 * the call the feature's build makes. Each end as the dialog picked it
 * ({@link GhostEndRef}), with the continuity it meets that end at. The
 * magnitudes are checked as the build checks them, whatever the
 * continuity: a magnitude that is not above zero is refused.
 */
export type BridgeGhostRequest = {
  feature: 'bridge';
  from: GhostEndRef;
  to: GhostEndRef;
  startContinuity: 'g0' | 'g1' | 'g2';
  endContinuity: 'g0' | 'g1' | 'g2';
  startMagnitude: number;
  endMagnitude: number;
};

/**
 * The composite curve — `curve(...parts)`: the picks of its one row joined
 * into one curve, built by the call the feature's build makes. The picks
 * come in pick order, the order the statement writes them in — it is the
 * order the curve is walked in. A fork, or a pick that is not a curve (a
 * face, a solid), is refused as the build refuses it.
 */
export type CompositeCurveGhostRequest = {
  feature: 'curve';
  parts: GhostOperandRef[];
};

/**
 * One end of a bridge on the wire:
 *
 * - `edge-end` — the start or the end of an edge of a solid, a surface, a
 *   curve or a sketch, by its viewport address, `end` in the edge's own
 *   sense (`.start()` / `.end()`, the anchors the hover rail offers); the
 *   statement writes the edge's selector with that accessor;
 * - `curve-end` — where a curve object starts or ends (`c.start()`,
 *   `c.end()`), by its statement;
 * - `vertex` — a picked vertex, read as the point synthesis writes it: a
 *   solid's as the end of the edge that names it (`e.endEdges(0).start()`,
 *   so with that edge's tangent), a sketch's as its sketch point.
 */
export type GhostEndRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * A direction slot on the wire: the axis forms of {@link GhostAxisRef} — a
 * world axis, an `axis()` statement, a connector, a picked straight edge —
 * plus the plane forms, each standing for its normal: an origin plane, a
 * `plane()` statement, a picked planar face. Mirrors the server's
 * `GhostDirectionRef`.
 */
export type GhostDirectionRef =
  | GhostAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * One pick of a curve or surface operand row on the wire: a whole object by
 * its statement's call site — a solid, a surface, a face selection, a curve,
 * a sketch, or (on the intersection's second row) a `plane()` — or an edge
 * or a face of a body by its viewport address.
 */
export type GhostOperandRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number };

/**
 * The thicken — `thicken(thickness, surfaces)`: the surfaces row's picks
 * given the thickness, built by the call the feature's build makes. A
 * statement pick stands for the faces the build reads off it (a whole
 * surface, a face selection, the faces of a solid), a picked face for that
 * face; picked faces that meet are thickened as one. The solid comes back
 * drawn as removed material for `op` 'remove', as added material for 'add'
 * and 'new'. A refusal of the build — a zero thickness, a closed surface, a
 * thickness past a bend — is said.
 */
export type ThickenGhostRequest = {
  feature: 'thicken';
  op: 'add' | 'remove' | 'new';
  /** Signed: positive along the faces' normals, negative against them. */
  thickness: number;
  /** Half the thickness to each side. */
  symmetric: boolean;
  /** The surfaces row's picks, in pick order. */
  surfaces: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. The surfaces are read
   * as of just before it, so a surface the applied statement consumed is
   * read as the surface it was.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The offset surface — `offset(distance, ...faces)` outside a sketch: the
 * faces row's picks given the distance, built by the call the feature's
 * build makes. A statement pick stands for the faces the build reads off it
 * (a face selection, every face of a surface or a solid), a picked face for
 * that face; picked faces that meet are offset as one surface. A refusal of
 * the build — a distance past a bend — is said.
 */
export type OffsetSurfaceGhostRequest = {
  feature: 'offset-surface';
  /** Signed: positive along the faces' normals, negative against them, 0 for a copy. */
  distance: number;
  /** The faces row's picks, in pick order. */
  faces: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. The faces are read as
   * of just before it, so a body a later feature changed is read as the
   * body the statement offsets.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The fill — `fill(...boundary)`: the boundary row's picks filled with a
 * surface, built by the call the feature's build makes. The boundary comes
 * in pick order, each pick one piece: a statement pick stands for the
 * curves the build reads off it (a sketch, a curve, an edge selection), a
 * picked edge for that edge. `adjacent` is the faces to be continuous with,
 * empty where the row is: the faces along a surface's rim are then matched
 * as the build matches them. A refusal of the build — several loops, a
 * surface the kernel cannot fit — is said. What the build would warn of
 * comes back beside the surface, as `warnings`. A boundary still open is
 * drawn closed by a straight segment across each gap, as feedback while it
 * is picked, with the build's refusal beside it (`approximate`); where no
 * such stand-in can be fitted, the refusal alone. Joined to the surfaces
 * whose rim the boundary runs along (`operation` `add`), the fill is still
 * drawn alone, and a join the build would refuse is said the same way.
 */
export type FillGhostRequest = {
  feature: 'fill';
  /**
   * `add` (the default): the fill is sewn into the surfaces whose rim it
   * runs along, as the statement does; `new`: it stands apart (`.new()`).
   */
  operation?: 'add' | 'new';
  /** The boundary row's picks, in pick order. */
  boundary: GhostOperandRef[];
  continuity: 'g0' | 'g1' | 'g2';
  /** The adjacent faces row's picks: single faces, or statements that hold faces. */
  adjacent: GhostOperandRef[];
  /** The guides row's picks, in pick order. */
  guides: GhostGuideRef[];
  /**
   * Edit mode: the edited statement's own call site. The bodies beside the
   * boundary are read as of just before it.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The delete face — `deleteFace(...faces).mode(mode)`: the faces row's
 * picks deleted from the bodies that own them, built by the call the
 * feature's build makes. A statement pick stands for the faces the build
 * reads off it (a face selection, an accessor such as `e.endFaces()`), a
 * picked face for that face. What comes back: the faces to delete, kind
 * `remove`; in cap mode the faces that would close the openings, kind
 * `surface`; in open mode the rim left open, kind `wire`. No picks is an
 * empty preview. A refusal of the build — a feature that will not heal
 * because some of its faces are left out, an opening no face fits, every
 * face of a body — comes back as the faces alone, with the refusal as
 * `approximate`.
 */
export type DeleteFaceGhostRequest = {
  feature: 'delete-face';
  /** The faces row's picks, in pick order. */
  faces: GhostOperandRef[];
  mode: DeleteFaceMode;
  /**
   * Edit mode: the edited statement's own call site. The bodies are read
   * as of just before it, so a body the applied statement changed is read
   * as the body it changes.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * One guide of a fill on the wire: a curve as a pick of a curve row is
 * ({@link GhostOperandRef}), or a vertex by its viewport address, read as
 * the point it lies at.
 */
export type GhostGuideRef =
  | GhostOperandRef
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * The repeat. Alone among the features it builds nothing: the instances it
 * places are the target features themselves, moved — so the ghost stamps the
 * targets' *already meshed* shapes at each instance transform instead of
 * replaying the feature per instance, which would cost what the apply costs.
 *
 * That makes it honest about position and approximate about the result: a
 * repeated cut ghosts its tool body at each new place rather than the material
 * it removes, which is both what SolidWorks shows for a pattern preview and
 * the thing the dialog's numbers actually steer.
 */
export type RepeatGhostRequest = {
  feature: 'repeat';
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The timeline rows being replayed, by call site — the repeat's targets. */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular and rotate: one. Mirror: none. */
  axes: GhostAxisRef[];
  /** The mirror plane; null for every other kind. */
  plane: GhostPlaneRef | null;
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the pattern on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to distribute, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /** Rotate: how far the single clone turns, in degrees. */
  angle: number | null;
};

/**
 * One linear direction on the wire: how many instances, and how far apart —
 * either directly (`offset`) or as the span they share (`length`), the two
 * forms the dialog's spacing mode writes. Shared with the copy, which states a
 * direction exactly as the repeat does.
 */
export type GhostRepeatDirection = {
  count: number;
  offset: number | null;
  length: number | null;
};

/**
 * The copy — the repeat's quieter twin, and the second feature whose ghost
 * builds no geometry of its own.
 *
 * Where a repeat *replays* the features it names, `copy()` clones the shapes
 * its targets already hold and moves them (`CopyBase.build`): what an
 * instance puts on screen IS the target's body, no boolean and no re-run. So
 * the ghost stamps that body — whole, a boss fused into its plate included,
 * because that whole fused body is precisely what the apply will clone.
 *
 * A copy also takes solids rather than timeline rows, and the ghost reads that
 * literally: `targets` name the statements whose solids are being cloned, and
 * their meshes (made by the last render) are stamped at each instance
 * transform. Per keystroke that is N array transforms and no OCC work.
 *
 * The origin instance is never drawn — it is the geometry already on screen.
 *
 * A copy that follows a repeat (`kind: 'pattern'`, `copy(holes, bolt)`)
 * states no instances of its own: they are the repeat's, read off it at its
 * call site, and its targets are connectors only — the ghost answers frames.
 */
export type CopyGhostRequest = {
  feature: 'copy';
  kind: 'linear' | 'circular' | 'pattern';
  /**
   * The statements being copied, by call site: solid-bearing ones, whose
   * bodies are stamped, and `connector()` statements, whose frames come back
   * as {@link GhostFrame}s — a connector copy is its seed's frame moved.
   */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular: one. */
  axes: GhostAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: instances around the axis, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /**
   * Instances the copy leaves out, one index per direction — the statement's
   * own `skip` option (`CopyLayout.linear`, `CopyLayout.circular`). A circular
   * copy's entries carry a single index each; absent skips none.
   */
  skip?: number[][];
  /**
   * Pattern: the `repeat()` the copies follow, by call site — each copy lands
   * where the repeat put its instance (`CopyLayout.follow`). Only the pattern
   * kind carries one, and it carries no axes, directions, count or sweep.
   */
  pattern?: { filePath: string; line: number };
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror — the copy's reflected sibling, and like it a ghost that builds
 * no geometry of its own. `mirror()` clones the solids its targets hold and
 * reflects them across the plane (mirror-shape.ts:78-86), so the ghost stamps
 * those bodies verbatim under the one reflection matrix — the same
 * `Matrix4.mirrorPlane` the apply hands OCC, so the preview cannot diverge
 * from the render. The original bodies are never drawn: they are the geometry
 * already on screen.
 */
export type MirrorGhostRequest = {
  feature: 'mirror';
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** The solid-bearing statements being mirrored, by call site. */
  targets: { filePath: string; line: number }[];
  /** The plane to mirror across. */
  plane: GhostPlaneRef;
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The split — the modifier that cuts solids or divides faces along a cut;
 * the targets decide which (`SplitStock`). Its ghost is the cut itself,
 * with its front marked (the `plane` frame's normal points to the front
 * side): the plane quad `split()` would cut along or a sketched curve's
 * sheet, sized to the bodies it reaches; a cutting surface's faces; a
 * curve's edges, drawn as lines (`wire`). Then what the cut makes:
 *
 * - solids: when one side is dropped, the pieces that go, in the cut's red
 *   — the kept pieces are never drawn, they are the geometry already on
 *   screen;
 * - a solid's faces: the division, the edges the cut draws on them, as
 *   lines (`wire`) — the solid itself does not change;
 * - a surface's faces: every surface it falls into (one, its faces
 *   divided, where the cut does not part it), as surface previews
 *   (`surface`), and the faces a kept side drops in red (`remove`).
 *
 * A refusal of the build — a surface or a curve given solids, solids mixed
 * with faces, a side kept on a solid's faces, a curve given no faces or
 * ones it does not lie on, a surface cutting itself — is said. When faces
 * are divided and the cut divides none of them, the build's warning comes
 * back beside the cut (`warnings`).
 */
export type SplitGhostRequest = {
  feature: 'split';
  /** The pieces the split keeps. */
  keep: 'both' | 'front' | 'back';
  /**
   * The targets, in the order written; empty for every solid in the scene.
   * A statement by call site — written `{ filePath, line }` or `{ kind:
   * 'statement', filePath, line }` — stands for what it holds: solids to
   * cut, or a surface or a face selection to divide. A face picked on a
   * body (`{ kind: 'face', shapeId, index }`) is a face to divide.
   */
  targets: SplitGhostTarget[];
  /** The plane to cut along, or the sketched edge seeding the cut. Absent when `cut` names the cut. */
  plane?: GhostPlaneRef;
  /**
   * The cut row's picks, when the cut is a surface or a curve — read as the
   * build reads its cut argument (`SplitCutSource`): a statement as what it
   * holds (a surface, a curve, a sketch, a face or an edge selection), a
   * picked face or edge as itself. Faces of selections and picked faces all
   * flat on one plane stand for that plane, as a planar face selection
   * does. Absent when `plane` names the cut.
   */
  cut?: GhostOperandRef[];
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/** One target of a split preview: a statement by call site (bare, or as an operand ref), or a picked face. */
export type SplitGhostTarget = { filePath: string; line: number } | GhostOperandRef;

/**
 * The rotate — the transform sibling of the mirror, and like it a ghost that
 * builds no geometry of its own. `rotate()` transforms the bodies its targets
 * hold around the axis (rotate.ts:63-78), so the ghost stamps those bodies
 * verbatim under the one rotation matrix — the same
 * `Matrix4.fromRotationAroundAxis` the apply hands OCC, so the preview cannot
 * diverge from the render. Whether the statement moves or copies makes no
 * visual difference here: either way the stamp is where the bodies land.
 */
export type RotateGhostRequest = {
  feature: 'rotate';
  /** The solid-bearing statements being rotated, by call site. */
  targets: { filePath: string; line: number }[];
  /** The axis to rotate around. */
  axis: GhostAxisRef;
  /** The rotation angle in degrees. */
  angle: number;
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The translate — the rotate's straight-line sibling, and like it a ghost
 * that builds no geometry of its own. `translate()` moves the solids its
 * targets hold by one world-space vector (translate.ts:50-58), so the ghost
 * stamps those bodies verbatim under the same `Matrix4.fromTranslation` the
 * apply hands OCC. Unlike a rotate's zero turn, a zero translation still
 * stamps the bodies — exactly where they stand: the dialog slides its ghost
 * rigidly under a gizmo drag, and the first drag starts from rest.
 */
export type TranslateGhostRequest = {
  feature: 'translate';
  /** The solid-bearing statements being moved, by call site. */
  targets: { filePath: string; line: number }[];
  /** The world-space distance along X, Y and Z. */
  translation: [number, number, number];
  /**
   * Edit mode: the edited statement's own call site. Its targets are read as
   * of just before it — a body it (or anything after it) took from a target
   * stays where it stood then — since the applied statement is in the scene
   * mid-edit and would otherwise hand the ghost its own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror dialog's plane slot on the wire, the plane sibling of
 * {@link GhostAxisRef}: an origin plane from its viewport quad, a `plane()`
 * statement by call site, or a planar face picked in the viewport. As with the
 * axis, "keep the current plane" never travels — the client resolves it first.
 */
export type GhostPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number }
  /**
   * A sketched edge, by its statement's call site inside its sketch — the
   * split dialog's seed: what it stands for is what the edge sweeps out of
   * its sketch (`sketchEdgeCutter`) — a line its plane, a curve its sheet,
   * which only the split reads. `column` tells two edges written on one
   * source line apart.
   */
  | { kind: 'sketchEdge'; filePath: string; line: number; column?: number };

/**
 * The construction plane, and the second feature (after the helix) whose ghost
 * is the feature itself rather than material: a plane adds nothing and removes
 * nothing, so what comes back is the quad `plane()` would render, drawn in the
 * same yellow the settled plane wears.
 *
 * The bases arrive resolved, in argument order — one for the offset and edge
 * forms, two for a mid plane — and the numbers already evaluated, as everywhere
 * else on this wire.
 */
export type PlaneGhostRequest = {
  feature: 'plane';
  type: 'offset' | 'mid' | 'edge';
  bases: GhostPlaneBaseRef[];
  /** Offset along the base normal; null when the field is empty. */
  offset: number | null;
  rotateX: number | null;
  rotateY: number | null;
  rotateZ: number | null;
  /** The axes the rotations turn around: the plane's own, or the world's. */
  rotationAxes: PlaneRotationAxes;
  /** Edge form: the normalized 0–1 position along the curve. */
  position: number | null;
};

/**
 * What the plane dialog's base slot holds, on the wire. The first three are
 * the mirror plane's family ({@link GhostPlaneRef}) — an origin plane, a
 * `plane()` statement, a picked planar face. The last two are the edge form's
 * own: a picked edge, and a statement drawing a single curve (a helix, or a
 * sketch holding one curve), which `plane(<statement>, position)` resolves to
 * that curve. As everywhere else, a keep chip resolves to one of these
 * client-side, so "keep" never travels.
 */
export type GhostPlaneBaseRef =
  | GhostPlaneRef
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number };

/**
 * The 2D offset — the first sketch-op ghost, and the third feature (after the
 * helix and the plane) that puts no material anywhere: what an `offset()`
 * adds is curves, so its ghost is the offset wires themselves, drawn in the
 * same blue a ghost helix wears.
 *
 * The targets are the dialog's picked sketch edges, addressed the way every
 * sketch-op apply addresses them: one `shapeId` names one sketch edge (the
 * Stage 0 emission invariant — no sub-shape indices in 2D). An empty list is
 * the `offset(d)` form, which offsets the whole active sketch; only the edit
 * dialog produces it, for a statement that names no targets of its own.
 */
export type OffsetGhostRequest = {
  feature: 'offset';
  /** Signed offset distance — the kernel's own side convention. Nonzero. */
  distance: number;
  /** `.close()` — cap an open offset back onto its source with two straight edges. */
  close: boolean;
  /** The picked sketch edges (1 shapeId = 1 edge); empty offsets the whole sketch. */
  entities: { shapeId: string }[];
};

/**
 * The 2D fillet — the second sketch-op ghost, keyed `fillet2d` on the wire
 * because plain `fillet` already names the 3D band ghost. What comes back is
 * only the new corner arcs, in the same blue every curve ghost wears: the
 * trimmed survivors lie on the sketch's own lines, so ghosting them would
 * just repaint the profile — the arcs ARE the change, the way the 3D fillet
 * ghosts its band and not its whole result.
 *
 * The targets are addressed the way every sketch-op apply addresses them:
 * one `shapeId` names one sketch edge (the Stage 0 emission invariant — no
 * sub-shape indices in 2D). An empty list is the `fillet(r)` form, which
 * fillets the whole active sketch; only the edit dialog produces it, for a
 * statement that names no targets of its own.
 */
export type Fillet2DGhostRequest = {
  feature: 'fillet2d';
  /** Corner radius. Positive. */
  radius: number;
  /** The picked sketch edges (1 shapeId = 1 edge); empty fillets the whole sketch. */
  entities: { shapeId: string }[];
};

/**
 * The in-sketch copy — keyed `copy2d` on the wire because plain `copy`
 * already names the 3D body-stamping ghost. Like its 3D twin it builds
 * nothing: the clones a `copy()` places inside a sketch are its targets' own
 * curves, moved (copy-linear2d.ts:82-100), so the ghost stamps those curves'
 * meshes at each instance transform, drawn in the blue every curve ghost
 * wears.
 *
 * The targets are addressed the way every sketch-op apply addresses them
 * (1 shapeId = 1 sketch edge), and each pick stands for its whole producing
 * primitive — the statement the apply will name, whose every edge the copy
 * clones. An empty list is the target-less statement form, which copies the
 * whole active sketch; only the edit dialog produces it.
 */
export type Copy2DGhostRequest = {
  feature: 'copy2d';
  kind: 'linear' | 'circular';
  /** The picked sketch edges; empty copies the whole active sketch. */
  entities: { shapeId: string }[];
  /** Linear: one per direction (1–2). Circular: none — the center serves. */
  axes: GhostSketchAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: the rotation center, in sketch coordinates. */
  center: [number, number] | null;
  /** Circular: instances around the center, the original included. */
  count: number | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: RepeatGhostSweep | null;
  /**
   * Instances the copy leaves out, one index per direction — the statement's
   * own `skip` option. A circular copy's entries carry a single index each;
   * absent skips none.
   */
  skip?: number[][];
};

/**
 * The 2D copy dialog's direction slot on the wire: a sketch-local axis from
 * the Sketch X / Sketch Y quick buttons (`xAxis()`), or a picked sketch line
 * the apply writes as `axis(<var>)`. A top-level `axis()` statement never
 * appears here — it cannot bind into a sketch body — and "keep the current
 * axis" only travels once the client reads it back as a local form; a kept
 * `axis(v)` text is unaddressable and simply draws no ghost.
 */
export type GhostSketchAxisRef =
  | { kind: 'local'; axis: 'x' | 'y' }
  | { kind: 'edge'; shapeId: string };

/**
 * The in-sketch mirror — keyed `mirror2d` on the wire because plain `mirror`
 * names the 3D body-reflecting ghost. Like the 2D copy it builds nothing:
 * the reflection a `mirror()` places inside a sketch is its targets' own
 * curves through one mirror matrix (mirror-shape2d.ts), so the ghost stamps
 * those curves' meshes once, reflected, in the blue every curve ghost wears.
 * Targets are addressed like every sketch-op apply's (1 shapeId = 1 edge,
 * each pick standing for its whole producing primitive); the empty list is
 * the target-less form, which mirrors the whole active sketch. The axis is
 * the 2D copy's direction slot: a sketch-plane datum, or a picked line.
 */
export type Mirror2DGhostRequest = {
  feature: 'mirror2d';
  /** The picked sketch edges; empty mirrors the whole active sketch. */
  entities: { shapeId: string }[];
  /** The line to reflect across. */
  axis: GhostSketchAxisRef;
};

/**
 * One ghost body, in the same mesh wire format a rendered solid uses. `kind`
 * overrides the overlay's per-dialog color for this body alone — a fillet's
 * picks can take material away at one edge and put it back at the next, so the
 * two have to be told apart within a single answer. The swept features leave it
 * unset and the whole ghost takes the dialog's own add/remove color.
 */
export type GhostSolid = {
  meshes: SceneObjectMesh[];
  /**
   * `wire` draws the meshes as lines: a curve tool's result, or a curve a
   * move or a copy carries along with the bodies. `surface` draws a surface
   * tool's result: a body with no inside, seen from both sides.
   */
  kind?: 'add' | 'remove' | 'wire' | 'surface';
  /** Loft side-edge polylines, packed xyz. */
  matchLines?: number[][];
  /**
   * A construction plane's own frame: its normal, and the point its quad is
   * centered on. Only the plane ghost carries it — the overlay draws the
   * normal arrow from these, the way a rendered `plane()` draws its own.
   */
  plane?: { normal: Vector3Wire; center: Vector3Wire };
};

/** A point or direction on the wire, in the shape the scene already sends. */
type Vector3Wire = { x: number; y: number; z: number };

/**
 * One connector frame a ghost places — a copy of a connector, where the copy
 * would put it. The same four vectors a rendered connector serializes, so the
 * overlay draws it with the connector's own triad.
 */
export type GhostFrame = {
  origin: Vector3Wire;
  xDirection: Vector3Wire;
  yDirection: Vector3Wire;
  normal: Vector3Wire;
};

export type FeatureGhostResult =
  | {
    ok: true;
    solids: GhostSolid[];
    /** Connector frames the ghost places — only a copy of connectors has any. */
    frames?: GhostFrame[];
    /** A custom feature's values its `derive()` fixed from the picks, by name — the dialog locks their rows; a tab's `onWall` when its sketch lies on a wall. Absent when nothing was fixed. */
    derived?: Record<string, FeatureScalar>;
    /** What the build of these values would warn of (`SceneObject.getWarnings`), for the dialog to show beside the preview. Absent when there is nothing. */
    warnings?: string[];
    /**
     * The bodies are a stand-in, not what the build would make: the build
     * refuses these values, in these words (a fill's boundary still open,
     * drawn closed by straight segments). The dialog shows the bodies as
     * feedback and the refusal beside them. Absent for a true preview.
     */
    approximate?: string;
  }
  | {
    ok: false;
    reason: string;
    /**
     * This refusal is worth putting in front of the user. Almost none are:
     * a scene that moved on, a pick that went stale, values still being typed
     * — all ordinary mid-composition states a dialog would only flash noise
     * about. It is set for a *limit* instead, something the user can act on
     * by changing a number, where a silently blank viewport reads as a bug.
     */
    surface?: boolean;
    /**
     * The ghost took longer than its budget to build (a custom feature's):
     * the dialog stops asking for one on every keystroke and says so. Its
     * geometry is not sent — a preview that slow lags what is typed.
     */
    paused?: boolean;
  };

/**
 * How many instances a repeat or copy ghost will draw. Past it the answer is a
 * refusal carrying the count, not silence: a pattern that simply vanished
 * when the count grew would read as a bug rather than a limit.
 */
const MAX_GHOST_INSTANCES = 200;

/**
 * Mesh the geometry a feature dialog would produce, without touching the
 * model: the shapes are built from the profile alone, meshed once, and freed
 * before returning. Nothing is registered, cached onto a scene shape, or
 * broadcast — the caller ships the meshes straight back to the one client
 * that asked.
 *
 * Runs entirely inside the caller's OCC serialization window; it holds no
 * shape past its own return.
 */
export function buildFeatureGhost(
  scene: Scene,
  request: FeatureGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // Ghosts preview a statement of the open document, so they build in the
  // root document's unit (Phase 3 tolerances read it).
  return withUnit(scene.unit, () => buildFeatureGhostInUnit(scene, request, meshConfig));
}

function buildFeatureGhostInUnit(
  scene: Scene,
  request: FeatureGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // Each arm tests its own feature so the union narrows — `FilletGhostRequest`
  // is keyed on TWO literals, which a negative test can't rule out.
  if (request.feature === 'extrude' && request.surface) {
    return buildExtrudeSurfaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'revolve' && request.surface) {
    return buildRevolveSurfaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'sweep' && request.surface) {
    return buildSweepSurfaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'loft' && request.surface) {
    return buildLoftSurfaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'extrude' || request.feature === 'revolve') {
    return meshGhostBodies(buildProfileGhost(scene, request), meshConfig);
  }
  if (request.feature === 'rib') {
    return meshGhostBodies(buildRibGhost(scene, request), meshConfig);
  }
  if (request.feature === 'tab') {
    return meshGhostBodies(buildTabGhost(scene, request), meshConfig);
  }
  if (request.feature === 'flange') {
    return meshGhostBodies(buildFlangeGhost(scene, request), meshConfig);
  }
  if (request.feature === 'contour-flange') {
    return meshGhostBodies(buildContourFlangeGhost(scene, request), meshConfig);
  }
  if (request.feature === 'lofted-flange') {
    return meshGhostBodies(buildLoftedFlangeGhost(scene, request), meshConfig);
  }
  if (request.feature === 'hem') {
    return meshGhostBodies(buildHemGhost(scene, request), meshConfig);
  }
  if (request.feature === 'bend') {
    return meshGhostBodies(buildBendGhost(scene, request), meshConfig);
  }
  if (request.feature === 'jog') {
    return meshGhostBodies(buildJogGhost(scene, request), meshConfig);
  }
  if (request.feature === 'cutout') {
    return meshGhostBodies(buildCutoutGhost(scene, request), meshConfig);
  }
  if (request.feature === 'unbend') {
    return meshGhostBodies(buildUnbendGhost(scene, request), meshConfig);
  }
  if (request.feature === 'rebend') {
    return meshGhostBodies(buildRebendGhost(scene, request), meshConfig);
  }
  if (request.feature === 'hole') {
    return meshGhostBodies(buildHoleGhost(scene, request), meshConfig);
  }
  if (request.feature === 'sweep') {
    return meshGhostBodies(buildSweepGhost(scene, request), meshConfig);
  }
  if (request.feature === 'loft') {
    return meshGhostBodies(buildLoftGhost(scene, request), meshConfig);
  }
  if (request.feature === 'helix') {
    return meshGhostBodies(buildHelixGhost(scene, request), meshConfig);
  }
  if (request.feature === 'intersection-curve') {
    return buildIntersectionCurveGhost(scene, request, meshConfig);
  }
  if (request.feature === 'projected-curve') {
    return buildProjectedCurveGhost(scene, request, meshConfig);
  }
  if (request.feature === 'offset-curve') {
    return buildOffsetCurveGhost(scene, request, meshConfig);
  }
  if (request.feature === 'bridge') {
    return buildBridgeGhost(scene, request, meshConfig);
  }
  if (request.feature === 'curve') {
    return buildCompositeCurveGhost(scene, request, meshConfig);
  }
  if (request.feature === 'thicken') {
    return buildThickenGhost(scene, request, meshConfig);
  }
  if (request.feature === 'offset-surface') {
    return buildOffsetSurfaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'fill') {
    return buildFillGhost(scene, request, meshConfig);
  }
  if (request.feature === 'delete-face') {
    return buildDeleteFaceGhost(scene, request, meshConfig);
  }
  if (request.feature === 'repeat') {
    return buildRepeatGhost(scene, request, meshConfig);
  }
  if (request.feature === 'copy') {
    return buildCopyGhost(scene, request, meshConfig);
  }
  if (request.feature === 'mirror') {
    return buildMirrorGhost(scene, request, meshConfig);
  }
  if (request.feature === 'split') {
    return buildSplitGhost(scene, request, meshConfig);
  }
  if (request.feature === 'rotate') {
    return buildRotateGhost(scene, request, meshConfig);
  }
  if (request.feature === 'translate') {
    return buildTranslateGhost(scene, request, meshConfig);
  }
  if (request.feature === 'plane') {
    return buildPlaneGhost(scene, request, meshConfig);
  }
  if (request.feature === 'offset') {
    return meshGhostBodies(buildOffsetGhost(scene, request), meshConfig);
  }
  if (request.feature === 'fillet2d') {
    return meshGhostBodies(buildFillet2DGhost(scene, request), meshConfig);
  }
  if (request.feature === 'copy2d') {
    return buildCopy2DGhost(scene, request, meshConfig);
  }
  if (request.feature === 'mirror2d') {
    return buildMirror2DGhost(scene, request, meshConfig);
  }
  if (request.feature === 'custom') {
    return CustomFeatureGhost.build(scene, request, meshConfig);
  }
  if (request.feature === 'shell') {
    return buildShellGhost(scene, request, meshConfig);
  }
  return buildBandGhost(scene, request, meshConfig);
}

/**
 * The preview of a curve tool: each curve (a wire or an edge) as one ghost
 * body of kind `wire`. Every shape handed in is freed here once meshed —
 * the curves, and `scratch`, whatever was built on the way to them.
 */
export function ghostOfCurves(curves: Shape[], meshConfig: MeshSettings, scratch: Shape[] = []): FeatureGhostResult {
  return meshGhostBodies({ solids: curves, scratch, kind: 'wire' }, meshConfig);
}

/**
 * The preview of a curve tool built from its dialog's rows of picks:
 * `build` resolves the rows as the feature's build reads its arguments and
 * builds the curves, keeping whatever it makes on the way in `scratch`, or
 * answers null when a pick names what the scene no longer holds. A refusal
 * of the build (a `BuildError`) is said, since changing a pick or an option
 * is what the user can do about it. Every shape is freed, whatever the
 * outcome.
 */
export function ghostOfPickedCurves(meshConfig: MeshSettings, build: (scratch: Shape[]) => Shape[] | null): FeatureGhostResult {
  return ghostOfPicked(meshConfig, build, ghostOfCurves);
}

/** {@link ghostOfPickedCurves} for a tool that leaves surfaces: `build` answers the sheets. */
export function ghostOfPickedSheets(meshConfig: MeshSettings, build: (scratch: Shape[]) => Sheet[] | null): FeatureGhostResult {
  return ghostOfPicked(meshConfig, build, ghostOfSheets);
}

/** What `build` made of the dialog's picks, drawn by `draw`, or why it made nothing: see {@link ghostOfPickedCurves}. */
function ghostOfPicked<S extends Shape>(
  meshConfig: MeshSettings,
  build: (scratch: Shape[]) => S[] | null,
  draw: (shapes: S[], meshConfig: MeshSettings, scratch: Shape[]) => FeatureGhostResult,
): FeatureGhostResult {
  const scratch: Shape[] = [];
  let shapes: S[] | null;
  try {
    shapes = build(scratch);
  } catch (error) {
    scratch.forEach(shape => shape.dispose());
    return error instanceof BuildError
      ? { ok: false, reason: error.diagnostic, surface: true }
      : { ok: false, reason: describeError(error) };
  }
  if (!shapes) {
    scratch.forEach(shape => shape.dispose());
    return { ok: false, reason: 'Those picks are not in the rendered scene.' };
  }
  return draw(shapes, meshConfig, scratch);
}

/**
 * The preview of a surface tool: each surface as one ghost body of kind
 * `surface`. Every shape handed in is freed here once meshed — the sheets,
 * and `scratch`, whatever was built on the way to them.
 */
export function ghostOfSheets(sheets: Sheet[], meshConfig: MeshSettings, scratch: Shape[] = []): FeatureGhostResult {
  return meshGhostBodies({ solids: sheets, scratch, kind: 'surface' }, meshConfig);
}

/**
 * Mesh the features that build their own geometry — the swept bodies, a
 * curve tool's curves, a surface tool's surfaces — then free every shape
 * they were built from.
 */
function meshGhostBodies(built: GhostBuild, meshConfig: MeshSettings): FeatureGhostResult {
  if ('reason' in built) {
    return { ok: false, reason: built.reason, ...(built.surface ? { surface: true } : {}) };
  }

  try {
    const builder = new MeshBuilder(meshConfig);
    const solids: GhostSolid[] = [];
    for (const solid of built.solids) {
      const meshes = builder.build(solid);
      if (meshes) {
        solids.push({
          meshes,
          ...(built.kind ? { kind: built.kind } : {}),
          ...(built.matchLines ? { matchLines: built.matchLines(solid) } : {}),
        });
      }
    }
    return { ok: true, solids, ...(built.derived ? { derived: built.derived } : {}) };
  } finally {
    for (const shape of built.solids) {
      shape.dispose();
    }
    for (const shape of built.scratch) {
      shape.dispose();
    }
  }
}

/**
 * The edge-modifying branch: fillet and chamfer. The picks are grouped by the
 * solid they were made on and each group runs its own maker, the way
 * `Fillet.doBuild` walks the scene's solids and takes the edges that belong to
 * each — a selection can straddle two bodies, and a maker only ever modifies
 * one. A group whose maker refuses contributes nothing and the rest still draw.
 */
function buildBandGhost(
  scene: Scene,
  request: FilletGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const surfaceRefusal = offSolidPickRefusal(scene, request.feature, request.edges);
  if (surfaceRefusal) {
    return { ok: false, reason: surfaceRefusal, surface: true };
  }
  const groups = resolvePickedEdgeGroups(scene, request.edges);
  if (!groups) {
    return { ok: false, reason: 'Those edges are not in the rendered scene.' };
  }

  const solids: GhostSolid[] = [];
  try {
    for (const group of groups) {
      const built = buildFilletGhostBands(group.solid, group.edges, {
        feature: request.feature,
        value: request.value,
        distance2: request.distance2,
        isAngle: request.isAngle,
      });
      try {
        const builder = new MeshBuilder(meshConfig);
        for (const band of built.bands) {
          const meshes = renderFacePatch(band.face, builder.resolveConfig(band.face));
          if (meshes.length > 0) {
            solids.push({ meshes, kind: band.kind });
          }
        }
      } finally {
        for (const band of built.bands) {
          band.face.dispose();
        }
        for (const shape of built.scratch) {
          shape.dispose();
        }
      }
    }
    return { ok: true, solids };
  } finally {
    for (const group of groups) {
      for (const edge of group.edges) {
        edge.dispose();
      }
    }
  }
}

/**
 * Why the build would refuse the picks for lying off a solid — on a surface
 * or a curve — or null. The statement takes the picks as one selection, its
 * first, so the dialog reads the words the apply would give, rather than
 * drawing nothing with no reason.
 */
function offSolidPickRefusal(
  scene: Scene,
  feature: SolidReshaper,
  refs: readonly GhostEntityRef[],
): string | null {
  for (const ref of refs) {
    const owner = findShapeById(scene, ref.shapeId);
    const given = owner ? offSolidPart(owner, ref.kind) : null;
    if (given) {
      return offSolidRefusal(feature, given).diagnostic;
    }
  }
  return null;
}

/**
 * The picked edges, grouped by the solid each was picked on. Picks address
 * subshapes by index into the mesh order, so every subshape of a named solid
 * is wrapped to reach the indexed one; the spares go back here and the picks
 * themselves are the caller's to free. A face pick contributes all of that
 * face's edges, the way `Fillet.doBuild` explodes a face selection
 * (fillet.ts:63) — the ghost has to show what the apply will do, not what was
 * clicked. A pick the scene no longer has is a refusal: a band ghost missing
 * one of its edges shows a feature the apply won't produce.
 */
function resolvePickedEdgeGroups(
  scene: Scene,
  refs: GhostEntityRef[],
): { solid: Solid; edges: Edge[] }[] | null {
  const groups = new Map<string, { solid: Solid; edges: Edge[] }>();
  const owned: Shape[] = [];
  let complete = true;

  for (const ref of refs) {
    const shape = findShapeById(scene, ref.shapeId);
    if (!(shape instanceof Solid)) {
      complete = false;
      break;
    }
    let group = groups.get(ref.shapeId);
    if (!group) {
      group = { solid: shape, edges: [] };
      groups.set(ref.shapeId, group);
    }

    if (ref.kind === 'face') {
      const faces = Explorer.findFacesWrapped(shape);
      owned.push(...faces);
      const face = faces[ref.index];
      if (!face) {
        complete = false;
        break;
      }
      const faceEdges = Explorer.findEdgesWrapped(face);
      owned.push(...faceEdges);
      group.edges.push(...faceEdges);
      continue;
    }

    const edges = Explorer.findEdgesWrapped(shape);
    owned.push(...edges);
    const edge = edges[ref.index];
    if (!edge) {
      complete = false;
      break;
    }
    group.edges.push(edge);
  }

  if (!complete) {
    for (const shape of owned) {
      shape.dispose();
    }
    return null;
  }
  // The picks travel on in the groups; everything explored to reach them —
  // sibling edges, the face wrappers themselves — goes back now.
  const resolved = [...groups.values()];
  const picked = new Set<Shape>(resolved.flatMap(g => g.edges));
  for (const shape of owned) {
    if (!picked.has(shape)) {
      shape.dispose();
    }
  }
  return resolved;
}

/**
 * The shell branch. The picks are grouped by the solid each face was made on
 * and each group hollows its own solid, the way `Shell.build` walks the
 * scene's solids and opens on each the faces that belong to it — a selection
 * can straddle two bodies, and the maker only ever offsets one. A group whose
 * maker refuses contributes nothing and the rest still draw. The walls carry
 * their own kind: an inward shell's bound the material leaving, an outward
 * one's the material arriving.
 */
function buildShellGhost(
  scene: Scene,
  request: ShellGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const surfaceRefusal = offSolidPickRefusal(scene, 'shell', request.faces.map(face => ({ ...face, kind: 'face' as const })));
  if (surfaceRefusal) {
    return { ok: false, reason: surfaceRefusal, surface: true };
  }
  const groups = resolvePickedFaceGroups(scene, request.faces);
  if (!groups) {
    return { ok: false, reason: 'Those faces are not in the rendered scene.' };
  }

  const solids: GhostSolid[] = [];
  try {
    for (const group of groups) {
      const built = buildShellGhostWalls(group.solid, group.faces, {
        thickness: request.thickness,
        joinType: request.joinType,
      });
      try {
        const builder = new MeshBuilder(meshConfig);
        for (const wall of built.walls) {
          const meshes = renderFacePatch(wall, builder.resolveConfig(wall));
          if (meshes.length > 0) {
            solids.push({ meshes, kind: built.kind });
          }
        }
      } finally {
        for (const wall of built.walls) {
          wall.dispose();
        }
        for (const shape of built.scratch) {
          shape.dispose();
        }
      }
    }
    return { ok: true, solids };
  } finally {
    for (const group of groups) {
      for (const face of group.faces) {
        face.dispose();
      }
    }
  }
}

/**
 * The picked faces, grouped by the solid each was picked on. Picks address
 * faces by index into the mesh order, so every face of a named solid is
 * wrapped to reach the indexed one; the spares go back here and the picks
 * themselves are the caller's to free. A face picked twice counts once. A
 * pick the scene no longer has is a refusal: a shell ghost missing one of
 * its openings shows a feature the apply won't produce.
 */
function resolvePickedFaceGroups(
  scene: Scene,
  refs: GhostFaceRef[],
): { solid: Solid; faces: Face[] }[] | null {
  const groups = new Map<string, { solid: Solid; faces: Face[]; explored: Face[] }>();
  const release = () => {
    for (const group of groups.values()) {
      for (const face of group.explored) {
        face.dispose();
      }
    }
  };

  for (const ref of refs) {
    let group = groups.get(ref.shapeId);
    if (!group) {
      const shape = findShapeById(scene, ref.shapeId);
      if (!(shape instanceof Solid)) {
        release();
        return null;
      }
      group = { solid: shape, faces: [], explored: Explorer.findFacesWrapped(shape) };
      groups.set(ref.shapeId, group);
    }
    const face = group.explored[ref.index];
    if (!face) {
      release();
      return null;
    }
    if (!group.faces.includes(face)) {
      group.faces.push(face);
    }
  }

  // The picks travel on in the groups; everything explored to reach them
  // goes back now.
  for (const group of groups.values()) {
    for (const face of group.explored) {
      if (!group.faces.includes(face)) {
        face.dispose();
      }
    }
  }
  return [...groups.values()].map(group => ({ solid: group.solid, faces: group.faces }));
}

/**
 * The plane branch: the one ghost that is neither a body nor a curve but a
 * *frame* — the quad `plane()` renders, at the place the dialog's bases and
 * numbers put it. Nothing is added and nothing is taken away, so it carries no
 * add/remove color; it wears the plane's own yellow instead, and rides back
 * with its normal so the overlay can draw the same arrow a settled plane does.
 *
 * The slots resolve here — the kernel's half of the dialog's base list — and
 * the geometry comes from `buildPlaneGhostQuad`, which mirrors the three plane
 * features. A base the scene no longer holds refuses outright: half a mid
 * plane is not a plane.
 */
function buildPlaneGhost(
  scene: Scene,
  request: PlaneGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // Only a face or edge pick opens shapes here; the named sources are read off
  // scene objects and the numbers are plain numbers.
  const scratch: Shape[] = [];
  try {
    const source = resolvePlaneGhostSource(scene, request, scratch);
    if ('reason' in source) {
      return { ok: false, reason: source.reason };
    }
    const quad = buildPlaneGhostQuad(source, {
      offset: request.offset ?? 0,
      rotateX: request.rotateX ?? 0,
      rotateY: request.rotateY ?? 0,
      rotateZ: request.rotateZ ?? 0,
      rotationAxes: request.rotationAxes,
    });
    try {
      const meshes = new MeshBuilder(meshConfig).build(quad.face);
      if (!meshes) {
        return { ok: true, solids: [] };
      }
      return {
        ok: true,
        solids: [{
          meshes,
          plane: { normal: toVector3Wire(quad.normal), center: toVector3Wire(quad.center) },
        }],
      };
    } finally {
      quad.face.dispose();
    }
  } finally {
    for (const shape of scratch) {
      shape.dispose();
    }
  }
}

/**
 * The dialog's base list as the form it belongs to: one plane for an offset,
 * two for a mid, one curve for the edge form. The counts are the route's to
 * enforce; they are re-checked here because a form built from the wrong number
 * of bases is a different plane, not a partial one.
 */
function resolvePlaneGhostSource(
  scene: Scene,
  request: PlaneGhostRequest,
  scratch: Shape[],
): PlaneGhostSource | { reason: string } {
  if (request.type === 'edge') {
    const edge = request.bases.length === 1
      ? resolvePlaneGhostEdge(scene, request.bases[0], scratch)
      : null;
    return edge
      ? { form: 'edge', edge, position: request.position ?? 0 }
      : { reason: 'That edge is not in the rendered scene.' };
  }
  const bases: PlaneGhostBase[] = [];
  for (const ref of request.bases) {
    const base = resolvePlaneGhostBase(scene, ref, scratch);
    if (!base) {
      return { reason: 'That base is not in the rendered scene.' };
    }
    bases.push(base);
  }
  if (request.type === 'mid') {
    return bases.length === 2
      ? { form: 'mid', bases: [bases[0], bases[1]] }
      : { reason: 'A mid plane takes two bases.' };
  }
  return bases.length === 1
    ? { form: 'offset', base: bases[0] }
    : { reason: 'An offset plane takes one base.' };
}

/**
 * One base of the offset and mid forms, read the way `plane()` reads it at
 * build time: an origin plane is a constant, a `plane()` statement gives up
 * its stored plane and the point its quad sits on (a statement the edited
 * plane has consumed included — consumption removes the quad, not the state),
 * and a picked face gives up its own plane, centered on the face rather than
 * on the plane's origin (plane-from-object.ts:61-64). Null means the scene no
 * longer holds what the slot names — or the face is curved, and defines no
 * plane at all.
 */
function resolvePlaneGhostBase(
  scene: Scene,
  ref: GhostPlaneBaseRef,
  scratch: Shape[],
): PlaneGhostBase | null {
  if (ref.kind === 'standard') {
    return { plane: toPlane(ref.plane) };
  }
  if (ref.kind === 'plane') {
    const obj = findByLocation(scene, ref, o => o instanceof PlaneObjectBase) as PlaneObjectBase | null;
    const plane = obj?.getPlane();
    return plane ? { plane, center: obj!.getPlaneCenter() } : null;
  }
  if (ref.kind !== 'face') {
    // A curve source belongs to the edge form alone.
    return null;
  }
  const face = resolvePickedFace(scene, ref, scratch);
  if (!face || !FaceQuery.forBuilding.isPlanar(face)) {
    return null;
  }
  try {
    const box = ShapeOps.getBoundingBox(face);
    return { plane: face.getPlane(), center: new Point(box.centerX, box.centerY, box.centerZ) };
  } catch {
    return null;
  }
}

/**
 * The edge form's base: an edge picked in the viewport, or the single curve a
 * statement draws (a helix, or a sketch holding one). A pick is wrapped fresh
 * out of the solid it was made on and goes back with the scratch; a
 * statement's edge belongs to the scene and is only borrowed. Either way the
 * source has to be exactly one curve — `plane()` refuses anything else
 * (plane-from-object.ts:39).
 */
function resolvePlaneGhostEdge(
  scene: Scene,
  ref: GhostPlaneBaseRef,
  scratch: Shape[],
): Edge | null {
  if (ref.kind === 'wire') {
    const source = findWireSource(scene, ref);
    const edges = source ? wireSourceEdges(source) : [];
    return edges.length === 1 ? edges[0] : null;
  }
  if (ref.kind !== 'edge') {
    return null;
  }
  const shape = findShapeById(scene, ref.shapeId);
  if (!shape) {
    return null;
  }
  const edges = Explorer.findEdgesWrapped(shape);
  scratch.push(...edges);
  return edges[ref.index] ?? null;
}

/** A point or direction, flattened to what the wire carries. */
function toVector3Wire(value: { x: number; y: number; z: number }): Vector3Wire {
  return { x: value.x, y: value.y, z: value.z };
}

/**
 * The 2D offset branch: resolve the picked sketch edges and hand them to the
 * ghost builder, which chains and offsets them exactly as `Offset.build`
 * would.
 */
function buildOffsetGhost(scene: Scene, request: OffsetGhostRequest): GhostBuild {
  if (request.distance === 0) {
    // A distance still being typed — nothing to draw, nothing wrong.
    return { solids: [], scratch: [] };
  }
  const resolved = resolveSketchOpTargets(scene, request.entities);
  if ('reason' in resolved) {
    return resolved;
  }
  return buildOffsetGhostWires(resolved.edges, resolved.plane, {
    distance: request.distance,
    close: request.close,
  });
}

/**
 * The 2D fillet branch: resolve the picked sketch edges and hand them to the
 * ghost builder, which chains and fillets them exactly as `Fillet2D.build`
 * would. What comes back is only the new corner arcs — the trimmed survivors
 * lie on the sketch's own lines and would just repaint the profile.
 */
function buildFillet2DGhost(scene: Scene, request: Fillet2DGhostRequest): GhostBuild {
  if (request.radius <= 0) {
    // A radius still being typed — nothing to draw, nothing wrong.
    return { solids: [], scratch: [] };
  }
  const resolved = resolveSketchOpTargets(scene, request.entities);
  if ('reason' in resolved) {
    return resolved;
  }
  return buildFillet2DGhostArcs(resolved.edges, resolved.plane, request.radius);
}

/**
 * The 2D copy branch: nothing is built here either. The clones a `copy()`
 * places inside a sketch are its targets' own curves, moved
 * (copy-linear2d.ts:82-100, copy-circular2d.ts:54-65) — so the target edges'
 * meshes are read once (the last render made them) and stamped at each
 * instance transform, the 3D copy's mesh-once-stamp-N idiom on the sketch's
 * curves. The placement math is shared with the 3D copy outright: the
 * builders are plane-agnostic, and the one rule that separates a copy from a
 * repeat (a total sweep divides by the instance count, always) lives in them.
 */
function buildCopy2DGhost(
  scene: Scene,
  request: Copy2DGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // The cap reads the stated counts alone, before any grid or mesh work —
  // a mistyped count must refuse, not allocate.
  const total = requestedInstanceCount(request);
  if (total > MAX_GHOST_INSTANCES) {
    return { ok: false, reason: `${total} instances is more than the preview draws.`, surface: true };
  }
  // Picked targets are named ones, and a copy stamps a named target's
  // `.guide()` shapes; the whole-sketch form copies real geometry only.
  const includeGuides = request.entities.length > 0;
  const resolved = resolveSketchOpTargets(scene, request.entities, { includeGuides });
  if ('reason' in resolved) {
    return { ok: false, reason: resolved.reason };
  }
  const placed = copy2DGhostMatrices(resolved.sketch, resolved.plane, request);
  if ('reason' in placed) {
    return { ok: false, reason: placed.reason };
  }
  if (placed.matrices.length === 0) {
    // A count still at one, a spacing still at zero — states the dialog
    // passes through while the user types. Nothing to draw, nothing wrong.
    return { ok: true, solids: [] };
  }
  const edges = expandToOwnerEdges(resolved.sketch, resolved.edges, { includeGuides });
  const meshes = stampMeshes(edges, new MeshBuilder(meshConfig));
  if (meshes.length === 0) {
    return { ok: false, reason: 'That selection has no curves to copy.' };
  }
  // Every target rides in one body per instance: they move together, and the
  // overlay draws a mesh list whatever it was gathered from.
  return {
    ok: true,
    solids: placed.matrices.map(matrix => ({ meshes: transformMeshes(meshes, matrix) })),
  };
}

/**
 * The in-sketch mirror: the 2D copy's stamping under a single reflection
 * matrix. `mirror()` reflects its targets' shapes across the plane through
 * the mirror line and normal to the sketch (mirror-shape2d.ts:
 * `Matrix4.mirrorPlane(axis.direction × plane.normal, axis.origin)`), so
 * the ghost reads the targets' meshes once and stamps them through that
 * exact matrix — `transformMeshes` flips the winding the reflection
 * inverts, as the applied mirror's mesh path does. The mirror line's own
 * curve is never a target (a copy of it would land on itself anyway).
 */
function buildMirror2DGhost(
  scene: Scene,
  request: Mirror2DGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // Picked targets are named ones, and a mirror reflects a named target's
  // `.guide()` shapes.
  const includeGuides = request.entities.length > 0;
  const resolved = resolveSketchOpTargets(scene, request.entities, { includeGuides });
  if ('reason' in resolved) {
    return { ok: false, reason: resolved.reason };
  }
  const axis = resolveSketchAxis(resolved.sketch, resolved.plane, request.axis);
  if ('reason' in axis) {
    return { ok: false, reason: axis.reason };
  }
  const edges = expandToOwnerEdges(resolved.sketch, resolved.edges, { includeGuides });
  const meshes = stampMeshes(edges, new MeshBuilder(meshConfig));
  if (meshes.length === 0) {
    return { ok: false, reason: 'That selection has no curves to mirror.' };
  }
  const normal = axis.axis.direction.cross(resolved.plane.normal);
  const matrix = Matrix4.mirrorPlane(normal, axis.axis.origin);
  return { ok: true, solids: [{ meshes: transformMeshes(meshes, matrix) }] };
}

/**
 * Every edge the picked edges' producing primitives drew. A 2D copy target is
 * a *statement*, not an edge: the apply synthesizes each pick's owner as a
 * bare variable, and the copy's build clones all of that object's shapes
 * (copy-linear2d.ts:25-31) — so one picked rect edge stamps the whole rect.
 * The whole-sketch form arrives holding every edge already and expands to
 * itself. `includeGuides` reads the owners' construction edges too (the 2D
 * copy's and mirror's named targets).
 */
function expandToOwnerEdges(
  sketch: Sketch,
  picked: Edge[],
  options: { includeGuides?: boolean } = {},
): Edge[] {
  const withOwner = sketch.getEdgesWithOwner({ excludeGuide: !options.includeGuides });
  const pickedIds = new Set(picked.map(edge => edge.id));
  const owners = new Set<SceneObject>();
  for (const [edge, owner] of withOwner) {
    if (pickedIds.has(edge.id)) {
      owners.add(owner);
    }
  }
  const edges: Edge[] = [];
  for (const [edge, owner] of withOwner) {
    if (owners.has(owner)) {
      edges.push(edge);
    }
  }
  return edges;
}

/**
 * Where a 2D copy's clones land. The axes come from the sketch rather than
 * the scene: `xAxis()` / `yAxis()` are the sketch plane's own axes
 * (`plane.normalizeAxis`, exactly what `AxisFromSketch` resolves), a picked
 * direction line contributes its axis the way `axis(v)` extracts it
 * (`EdgeOps.edgeToAxis`), and a circular center is a sketch-plane point spun
 * about the plane normal (copy-circular2d.ts:38-40).
 */
function copy2DGhostMatrices(
  sketch: Sketch,
  plane: Plane,
  request: Copy2DGhostRequest,
): { matrices: Matrix4[] } | { reason: string } {
  if (request.kind === 'circular') {
    if (!request.center || request.count === null || !request.sweep) {
      return { matrices: [] };
    }
    const center = plane.localToWorld(new Point2D(request.center[0], request.center[1]));
    return {
      matrices: buildCircularCopyGhostMatrices(
        new Axis(center, plane.normal), request.count, request.sweep, request.centered,
        // A circular skip names one instance per entry — the tuple form the
        // wire carries for both kinds, read back as the indices it is.
        (request.skip ?? []).map(tuple => tuple[0]),
      ),
    };
  }
  // Linear: one axis per direction. A mismatch is a malformed request the
  // route rejects; here it simply lays nothing out.
  if (request.axes.length !== request.directions.length) {
    return { matrices: [] };
  }
  const directions: RepeatGhostDirection[] = [];
  for (let i = 0; i < request.axes.length; i++) {
    const axis = resolveSketchAxis(sketch, plane, request.axes[i]);
    if ('reason' in axis) {
      return axis;
    }
    const direction = request.directions[i];
    directions.push({ axis: axis.axis, count: direction.count, offset: directionOffset(direction) });
  }
  return { matrices: buildLinearCopyGhostMatrices(directions, request.centered, request.skip ?? []) };
}

/**
 * One direction slot of the 2D copy (or the mirror's line), resolved against
 * its sketch. Anything but a straight line refuses the edge form: an arc has
 * no single direction, and the apply refuses to write it too. The lookup
 * includes `.guide()` lines — construction geometry is the classic mirror
 * line, and the apply resolves the axis pick the same way.
 */
function resolveSketchAxis(
  sketch: Sketch,
  plane: Plane,
  ref: GhostSketchAxisRef,
): { axis: Axis } | { reason: string } {
  if (ref.kind === 'local') {
    const axis = plane.normalizeAxis(ref.axis);
    return axis ? { axis } : { reason: 'That direction is not on the sketch plane.' };
  }
  for (const edge of sketch.getEdgesWithOwner({ excludeGuide: false }).keys()) {
    if (edge.id === ref.shapeId) {
      if (EdgeQuery.getEdgeCurveType(edge) !== 'line') {
        return { reason: 'The direction pick is not a straight line.' };
      }
      return { axis: EdgeOps.edgeToAxis(edge) };
    }
  }
  return { reason: 'That direction line is not in the rendered scene.' };
}

/**
 * Resolve a sketch-op dialog's picks to their edges and sketch plane, shared
 * by every 2D ghost. Resolution mirrors the apply's own (`resolvePicks`,
 * sketch-apply.ts): each shapeId names one edge in one sketch's
 * `getEdgesWithOwner` index — guides excluded unless `includeGuides` (the 2D
 * copy's and mirror's picks), as on the apply path — and picks straddling two
 * sketches refuse, because the apply refuses them too.
 *
 * An empty pick list is the target-less statement form (`offset(d)`,
 * `fillet(r)`): the whole active (last) sketch, the same edge set the builds
 * read when they have no targets. In the edit dialog the build is paused just
 * BEFORE the statement, so unlike the swept features nothing here needs the
 * empty-removal-scope fallback — the statement's own consumption hasn't
 * happened yet.
 */
export function resolveSketchOpTargets(
  scene: Scene,
  entities: { shapeId: string }[],
  options: { includeGuides?: boolean } = {},
): { sketch: Sketch; edges: Edge[]; plane: Plane } | { reason: string } {
  // The registration list, NOT `allObjects` — its stack walk reorders, and
  // the whole-sketch form needs "last" to mean last in the document, the way
  // `resolveSketchStatementTargets` reads the active sketch.
  const sketches = scene.getAllSceneObjects().filter((o): o is Sketch => o instanceof Sketch);
  if (sketches.length === 0) {
    return { reason: 'No sketch is active.' };
  }

  let sketch: Sketch;
  let edges: Edge[];
  if (entities.length === 0) {
    sketch = sketches[sketches.length - 1];
    edges = [...sketch.getEdgesWithOwner().keys()];
  } else {
    let picked: Sketch | null = null;
    const resolved: Edge[] = [];
    const seen = new Set<string>();
    for (const entity of entities) {
      if (seen.has(entity.shapeId)) {
        continue;
      }
      seen.add(entity.shapeId);
      const hit = findSketchEdge(sketches, entity.shapeId, options.includeGuides === true);
      if (!hit) {
        return { reason: 'That edge is not in the rendered scene.' };
      }
      if (picked && hit.sketch !== picked) {
        return { reason: 'The picked edges live in different sketches.' };
      }
      picked = hit.sketch;
      resolved.push(hit.edge);
    }
    sketch = picked!;
    edges = resolved;
  }
  if (edges.length === 0) {
    return { reason: 'The sketch has no edges to work on.' };
  }

  const plane = sketch.getPlane();
  if (!plane) {
    return { reason: 'The sketch has no plane.' };
  }
  return { sketch, edges, plane };
}

/** The sketch edge a pick's shapeId names, with the sketch it lives in. */
function findSketchEdge(
  sketches: Sketch[],
  shapeId: string,
  includeGuides: boolean,
): { sketch: Sketch; edge: Edge } | null {
  for (const sketch of sketches) {
    for (const edge of sketch.getEdgesWithOwner({ excludeGuide: !includeGuides }).keys()) {
      if (edge.id === shapeId) {
        return { sketch, edge };
      }
    }
  }
  return null;
}

/**
 * The repeat branch: no geometry is built at all. The instances a repeat
 * places are its target features, moved — so the targets' meshes are read
 * once (the last render already made them) and stamped at each instance
 * transform. Per keystroke that is N array transforms and no OCC work, which
 * is the only reason a pattern of two hundred bodies can live on a 250 ms
 * debounce; replaying the feature per instance is what the apply does.
 *
 * The origin instance is never drawn — it is the geometry already on screen.
 */
function buildRepeatGhost(
  scene: Scene,
  request: RepeatGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  // Only the mirror's face pick opens shapes here; the axis forms clean up
  // after themselves and the instances are plain numbers.
  const scratch: Shape[] = [];
  try {
    const placed = repeatGhostMatrices(scene, request, scratch);
    if ('reason' in placed) {
      return { ok: false, reason: placed.reason, surface: placed.surface };
    }
    if (placed.matrices.length === 0) {
      // A count still at one, a spacing still at zero — states the dialog
      // passes through while the user types. Nothing to draw, nothing wrong.
      return { ok: true, solids: [] };
    }
    const targets = targetObjectsAt(scene, request.targets);
    if (targets.length === 0) {
      return { ok: false, reason: 'That feature is not in the rendered scene.' };
    }
    // A repeat among the targets is its whole pattern, the original included
    // — the features the statement clones (RepeatBase.patternFeatures).
    const features = RepeatBase.patternFeatures(targets);
    const total = requestedInstanceCount(request) * patternInstanceCount(features);
    if (total > MAX_GHOST_INSTANCES) {
      return { ok: false, reason: `${total} instances is more than the preview draws.`, surface: true };
    }
    const flow = repeatChainFlow(scene, features);
    if (flow.outputs.size === 0) {
      return { ok: false, reason: 'That feature has no solid to preview.' };
    }
    const stamps = repeatStamps(flow, meshConfig, scratch);
    return {
      ok: true,
      solids: placed.matrices.flatMap(matrix => stamps.map(stamp => ({
        meshes: transformMeshes(stamp.meshes, matrix),
        kind: stamp.kind,
      }))),
    };
  } finally {
    for (const shape of scratch) {
      shape.dispose();
    }
  }
}

/**
 * Where the instances land, or why the request names something the scene no
 * longer holds. The cap is applied to the *stated* count first, before a grid
 * is materialized — a mistyped count must refuse, not allocate.
 */
function repeatGhostMatrices(
  scene: Scene,
  request: RepeatGhostRequest,
  scratch: Shape[],
): { matrices: Matrix4[] } | { reason: string; surface?: boolean } {
  const total = requestedInstanceCount(request);
  if (total > MAX_GHOST_INSTANCES) {
    // The one refusal here the user can do something about, and the one where
    // drawing nothing would look broken rather than unfinished.
    return { reason: `${total} instances is more than the preview draws.`, surface: true };
  }
  if (request.kind === 'mirror') {
    const plane = request.plane && resolveGhostPlane(scene, request.plane, scratch);
    return plane
      ? { matrices: buildMirrorGhostMatrices(plane) }
      : { reason: 'That mirror plane is not in the rendered scene.' };
  }

  const axes: Axis[] = [];
  for (const ref of request.axes) {
    const axis = resolveGhostAxis(scene, ref);
    if (!axis) {
      return { reason: 'That axis is not in the rendered scene.' };
    }
    axes.push(axis);
  }
  if (axes.length === 0) {
    return { matrices: [] };
  }
  if (request.kind === 'rotate') {
    return { matrices: buildRotateGhostMatrices(axes[0], request.angle ?? 0) };
  }
  if (request.kind === 'circular') {
    return {
      matrices: request.sweep
        ? buildCircularGhostMatrices(axes[0], request.count ?? 0, request.sweep, request.centered)
        : [],
    };
  }
  // Linear: one axis per direction. A mismatch is a malformed request the
  // route rejects; here it simply lays nothing out.
  if (axes.length !== request.directions.length) {
    return { matrices: [] };
  }
  const directions: RepeatGhostDirection[] = request.directions.map((direction, i) => ({
    axis: axes[i],
    count: direction.count,
    offset: directionOffset(direction),
  }));
  return { matrices: buildLinearGhostMatrices(directions, request.centered) };
}

/**
 * How many instances of one feature the targets already hold: 1, unless a
 * target is itself a repeat — then every instance the statement places is
 * that many features, and the cap counts them all.
 */
function patternInstanceCount(features: SceneObject[]): number {
  const counts = new Map<SceneObject, number>();
  let most = 1;
  for (const feature of features) {
    const original = feature.getCloneSource() ?? feature;
    const count = (counts.get(original) ?? 0) + 1;
    counts.set(original, count);
    most = Math.max(most, count);
  }
  return most;
}

/**
 * A direction's step between neighbours. The dialog's Total spacing mode
 * states the whole span instead, which `repeat()` divides across the gaps
 * (repeat.ts:153) — one fewer than the instances, the original holding the
 * first place.
 */
function directionOffset(direction: GhostRepeatDirection): number {
  if (direction.offset !== null) {
    return direction.offset;
  }
  return direction.length !== null ? direction.length / (direction.count - 1) : NaN;
}

/**
 * How many bodies the request describes, read off its numbers alone — the
 * repeat's four kinds and both copies' two, which state their instances the
 * same way.
 */
function requestedInstanceCount(
  request: RepeatGhostRequest | CopyGhostRequest | Copy2DGhostRequest,
): number {
  if (request.kind === 'linear') {
    return linearGhostInstanceCount(request.directions);
  }
  if (request.kind === 'circular') {
    return Math.max(0, Math.floor(request.count ?? 0) - 1);
  }
  return 1;
}

/**
 * The objects a target ref names — a repeat's timeline row, a copy's picked
 * solid. Two wrinkles no other ghost has:
 *
 * - **A clone carries the call site of the repeat that made it** (the
 *   builder stamps what it registers, index.ts), so a repeat's line holds the
 *   repeat *and* every clone under it — and the original too, when the
 *   target was written inline (`repeat(…, extrude(10))`). The objects that
 *   are no clone are the target: the statement the line binds to a variable.
 * - **A target can be a container** — repeating or copying a `repeat()` or a
 *   `part()` row is legal. A copy reads its bodies through `getShapes`, which
 *   gathers a container's children; a repeat of a repeat takes the whole
 *   pattern, its original included (`RepeatBase.patternFeatures`).
 */
function targetObjectsAt(
  scene: Scene,
  refs: { filePath: string; line: number }[],
): SceneObject[] {
  const targets: SceneObject[] = [];
  for (const ref of refs) {
    const objects = objectsAt(scene, ref);
    const originals = objects.filter(obj => obj.getCloneSource() === null);
    targets.push(...(originals.length > 0 ? originals : objects));
  }
  return targets;
}

/** One body stamped at every instance: its meshes, and what it stands for. */
type RepeatStamp = { meshes: SceneObjectMesh[]; kind?: 'add' | 'remove' };

/**
 * What one instance actually puts on screen.
 *
 * The obvious answer — the target's body — is only right when the instance
 * brings that whole body with it. It often doesn't: a boss sketched on a
 * plate's face *fuses into the plate*, so the target's solid is plate-plus-boss
 * while each new instance contributes the boss alone (the plate is built
 * outside the chain the repeat clones, and the clone's own fuse merges into the
 * one already there). Stamping the fused body would draw a plate per instance —
 * geometry the apply never produces.
 *
 * So the chain is stamped as the *difference* between what came out of it and
 * what went in ({@link RepeatChainFlow}): material the chain adds (green) and
 * material it takes away (red — a repeated cut previews as the pockets it will
 * open). A body made from nothing stands alone and needs no boolean at all,
 * which keeps the common case on the scene's cached meshes.
 *
 * A difference OCC refuses to compute draws nothing rather than falling back to
 * the whole body — being silent beats being wrong about what an apply does.
 */
function repeatStamps(
  flow: RepeatChainFlow,
  meshConfig: MeshSettings,
  scratch: Shape[],
): RepeatStamp[] {
  const untouched = untouchedBodies(flow);
  const changed = (bodies: Shape[]) => bodies.filter(body => !untouched.has(body));
  const added: Shape[] = [];
  const removed: Shape[] = [];
  try {
    for (const [output, inputs] of flow.outputs) {
      if (untouched.has(output)) {
        continue;
      }
      const from = changed(inputs);
      added.push(...(from.length === 0 ? [output] : solidDifference([output], from, scratch)));
    }
    for (const [input, outputs] of flow.inputs) {
      if (untouched.has(input)) {
        continue;
      }
      removed.push(...solidDifference([input], changed(outputs), scratch));
    }
  } catch {
    return [];
  }
  const builder = new MeshBuilder(meshConfig);
  const stamps: RepeatStamp[] = [];
  if (added.length > 0) {
    stamps.push({ meshes: stampMeshes(added, builder), kind: 'add' });
  }
  if (removed.length > 0) {
    stamps.push({ meshes: stampMeshes(removed, builder), kind: 'remove' });
  }
  return stamps;
}

/**
 * The solids passing through the chain a repeat clones, read both ways: each
 * body the chain hands on with the bodies it took in to make it, and each body
 * it took in with the bodies handed on in its place.
 */
type RepeatChainFlow = { outputs: Map<Shape, Shape[]>; inputs: Map<Shape, Shape[]> };

/**
 * How the solids flow through the chain a repeat clones.
 *
 * A chain is rarely one feature. `repeat('mirror', 'front', e, f, c1, f2)`
 * replays four of them, and the model may well have built something else in
 * between — so the chain reaches the scene as separate stretches, each taking
 * bodies in and handing bodies on. A stretch's boundary is exactly that: an
 * input owned by an object the chain doesn't hold, an output no chain member
 * consumed.
 *
 * Pairing every output with the inputs of *its own* stretch is what keeps the
 * difference honest. Lumping them together would subtract a later stretch's
 * input from an earlier stretch's output and attribute the features in between
 * — which the repeat does not replay — to the pattern.
 *
 * Nor is a stretch one body. A hole drilled through two solids takes both in
 * and hands both back, so the pairing runs both ways: a body handed on is set
 * against all that was taken in to make it, a body taken in against all that
 * was handed on in its place. Setting a single output against the feature's
 * inputs instead would report every *other* body it took in as removed whole.
 */
function repeatChainFlow(scene: Scene, targets: SceneObject[]): RepeatChainFlow {
  const chain = repeatCloneSet(targets);
  const objects = allObjects(scene);
  // Both directions of every solid consumption in the scene: who ate a body,
  // and which bodies a given feature ate (with the object each came from).
  const consumers = new Map<Shape, SceneObject>();
  const eaten = new Map<SceneObject, { shape: Shape; owner: SceneObject }[]>();
  for (const obj of objects) {
    for (const removal of obj.getRemovedShapes()) {
      if (removal.shape.getType() !== 'solid') {
        continue;
      }
      consumers.set(removal.shape, removal.removedBy);
      const list = eaten.get(removal.removedBy) ?? [];
      list.push({ shape: removal.shape, owner: obj });
      eaten.set(removal.removedBy, list);
    }
  }

  const flow: RepeatChainFlow = { outputs: new Map(), inputs: new Map() };
  for (const member of chain) {
    // A container reports its children's solids as its own. The children are
    // chain members too, and each answers for the bodies it built — only the
    // builder's own consumption says what was taken in to make them.
    if (member.isContainer()) {
      continue;
    }
    // A body another chain member went on to consume is internal — the
    // stretch it belongs to hands on whatever that member produced instead.
    const outputs = memberSolids(member).filter(solid => {
      const consumer = consumers.get(solid);
      return !consumer || !chain.has(consumer);
    });
    if (outputs.length === 0) {
      continue;
    }
    const inputs = chainInputs(member, chain, eaten);
    for (const output of outputs) {
      flow.outputs.set(output, inputs);
    }
    for (const input of inputs) {
      flow.inputs.set(input, [...(flow.inputs.get(input) ?? []), ...outputs]);
    }
  }
  return flow;
}

/**
 * The bodies a chain member's outputs were made from: walk back from the member
 * through everything the chain consumed, and stop at the first body built
 * outside it. A chain that consumed nothing at all — a `.new()` extrude, a
 * primitive — takes nothing in, and its output stands alone.
 */
function chainInputs(
  member: SceneObject,
  chain: Set<SceneObject>,
  eaten: Map<SceneObject, { shape: Shape; owner: SceneObject }[]>,
): Shape[] {
  const inputs = new Set<Shape>();
  const seen = new Set<SceneObject>();
  const stack = [member];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const { shape, owner } of eaten.get(current) ?? []) {
      if (chain.has(owner)) {
        stack.push(owner);
      } else {
        inputs.add(shape);
      }
    }
  }
  return [...inputs];
}

/**
 * The bodies that came out of the chain exactly as they went in — the input
 * and its output both.
 *
 * A feature can take a body in and hand it back the same shape: a colour laid
 * on its faces re-issues the solid with its geometry untouched. Such a body is
 * no part of the material the chain adds or takes away, and setting it against
 * itself would spend two booleans between identical solids to learn that.
 */
function untouchedBodies(flow: RepeatChainFlow): Set<Shape> {
  const untouched = new Set<Shape>();
  const measured = new Map<Shape, BodyMeasure | null>();
  for (const [output, inputs] of flow.outputs) {
    const twin = inputs.find(input => !untouched.has(input) && sameBody(input, output, measured));
    if (twin) {
      untouched.add(output);
      untouched.add(twin);
    }
  }
  return untouched;
}

/** Where a solid sits and how much of it there is. */
type BodyMeasure = { box: BoundingBox; volume: number; centroid: { x: number; y: number; z: number } };

/**
 * Whether two solids are one body: the same extents, the same volume, the same
 * centre of mass. A boolean that changes a body changes its volume, so a cut
 * or a fuse is never mistaken for nothing; the extents and the centre tell a
 * body that was moved from one left where it stood.
 *
 * The volume is compared relative to itself, a part in ten billion — far above
 * what integrating the same geometry twice can differ by, far below any cut
 * worth drawing. A solid the kernel can't measure is nobody's twin, which only
 * costs the booleans the answer would have saved.
 */
function sameBody(a: Shape, b: Shape, measured: Map<Shape, BodyMeasure | null>): boolean {
  const first = bodyMeasure(a, measured);
  const second = bodyMeasure(b, measured);
  if (!first || !second) {
    return false;
  }
  const length = mmTol(1e-6);
  const near = (p: number, q: number) => Math.abs(p - q) <= length;
  return near(first.box.minX, second.box.minX) && near(first.box.maxX, second.box.maxX)
    && near(first.box.minY, second.box.minY) && near(first.box.maxY, second.box.maxY)
    && near(first.box.minZ, second.box.minZ) && near(first.box.maxZ, second.box.maxZ)
    && near(first.centroid.x, second.centroid.x)
    && near(first.centroid.y, second.centroid.y)
    && near(first.centroid.z, second.centroid.z)
    // unit: dimensionless
    && Math.abs(first.volume - second.volume) <= 1e-10 * Math.max(Math.abs(first.volume), Math.abs(second.volume));
}

function bodyMeasure(solid: Shape, measured: Map<Shape, BodyMeasure | null>): BodyMeasure | null {
  if (!measured.has(solid)) {
    let measure: BodyMeasure | null = null;
    try {
      measure = {
        box: ShapeOps.getExactBoundingBox(solid),
        ...ShapeProps.getVolumeAndCentroid(solid.getShape()),
      };
    } catch {
      // Nothing to bound, or nothing to integrate.
    }
    measured.set(solid, measure);
  }
  return measured.get(solid)!;
}

/**
 * Every solid a chain member added, one a later feature consumed included —
 * the flow is read from what was *built*, not from what still survives.
 */
function memberSolids(member: SceneObject): Shape[] {
  return member.getShapes(undefined, 'solid', new Set<SceneObject>());
}

/**
 * The objects a repeat would clone, gathered exactly as `cloneWithTransform`
 * gathers them (clone-transform.ts:14-40): each target's clone-dependency closure,
 * plus every descendant. Nothing is cloned here and no transform is resolved —
 * the ghost only needs to know *which* objects an instance rebuilds.
 */
function repeatCloneSet(targets: SceneObject[]): Set<SceneObject> {
  const chain = new Set<SceneObject>();
  const addChildren = (obj: SceneObject): void => {
    for (const child of obj.getChildren()) {
      if (!chain.has(child)) {
        chain.add(child);
        addChildren(child);
      }
    }
  };
  const walk = (obj: SceneObject): void => {
    if (chain.has(obj)) {
      return;
    }
    chain.add(obj);
    for (const dep of obj.getCloneDependencies()) {
      walk(dep);
    }
    // Boundary references join the set without their own dependencies —
    // mirroring collectBoundary, so the ghost doesn't treat the referenced
    // base body as rebuilt per instance.
    for (const dep of obj.getBoundaryDependencies()) {
      if (!chain.has(dep)) {
        chain.add(dep);
        addChildren(dep);
      }
    }
    addChildren(obj);
  };
  for (const target of targets) {
    walk(target);
  }
  return chain;
}

/**
 * `stocks` minus `tools`, as solids. The result is explored raw rather than
 * wrapped whole: a difference that comes back **empty** is an ordinary answer
 * here — a cut adds nothing, a boss removes nothing — and `ShapeFactory` would
 * throw "Unknown shape type" on that empty compound instead of reporting it.
 * Exploring also keeps every piece of a difference that falls apart into
 * several, which wrapping would silently narrow to the first.
 *
 * Each wrapped piece joins the scratch; the stocks and tools are the scene's
 * and are left alone.
 */
function solidDifference(stocks: Shape[], tools: Shape[], scratch: Shape[]): Shape[] {
  let current = stocks;
  for (const tool of tools) {
    const next: Shape[] = [];
    for (const stock of current) {
      const raw = BooleanOps.cutShapesRaw(stock.getShape(), tool.getShape());
      try {
        for (const found of Explorer.findShapes(raw, Explorer.getOcShapeType('solid'))) {
          const piece = Solid.fromTopoDSSolid(Explorer.toSolid(found));
          scratch.push(piece);
          next.push(piece);
        }
      } finally {
        // The container handle is this function's alone — the pieces carry
        // their own, the way every wrapper does.
        raw.delete();
      }
    }
    current = next;
    if (current.length === 0) {
      break;
    }
  }
  // `current` is still `stocks` only when there was nothing to cut with: a
  // body taken in with nothing handed on in its place is gone whole.
  return current;
}

/**
 * The meshes of the bodies to stamp. A scene shape was meshed by the last
 * render, so that is a read; a body built here (a difference) is meshed now —
 * either way WITHOUT writing back onto the shape, since ghost code never
 * touches scene state.
 */
function stampMeshes(solids: Shape[], builder: MeshBuilder): SceneObjectMesh[] {
  const meshes: SceneObjectMesh[] = [];
  for (const solid of solids) {
    const cached = solid.getMeshPieces();
    const built = cached && (cached.faces.length > 0 || cached.meshes.length > 0)
      ? MeshPieces.group(cached)
      : builder.build(solid);
    if (built) {
      meshes.push(...built);
    }
  }
  return meshes;
}

/**
 * The copy branch: no geometry is built here either, and unlike the repeat
 * none has to be worked out. A repeat replays the features it names, so what
 * one instance contributes is the *difference* its chain makes; a copy clones
 * the bodies its targets already hold and moves them (`CopyBase.build`),
 * so what one instance contributes is those bodies, unchanged. The stamp is
 * therefore the targets' own meshes — a boss fused into its plate stamps the
 * fused body, because that is exactly what the apply will clone.
 *
 * Nothing here opens a shape: the axes resolve to plain values (a picked edge's
 * wrappers are the resolver's own and go back before it returns) and the
 * meshes are read off the scene, so there is no scratch to free.
 */
function buildCopyGhost(
  scene: Scene,
  request: CopyGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const placed = copyGhostMatrices(scene, request);
  if ('reason' in placed) {
    return { ok: false, reason: placed.reason, surface: placed.surface };
  }
  if (placed.matrices.length === 0) {
    // A count still at one, a spacing still at zero — states the dialog
    // passes through while the user types. Nothing to draw, nothing wrong.
    return { ok: true, solids: [] };
  }
  const targets = targetObjectsAt(scene, request.targets);
  if (targets.length === 0) {
    return { ok: false, reason: 'That solid is not in the rendered scene.' };
  }
  const seeds = copyTargetFrames(targets);
  // A copy that follows a repeat copies connectors only — the statement
  // refuses anything else, so nothing else is ever stamped.
  const following = request.kind === 'pattern';
  const stamp = following ? EMPTY_STAMP : targetStamp(
    copyTargetShapes(scene, targets.filter(target => !(target instanceof Connector)), request.exclude),
    new MeshBuilder(meshConfig),
  );
  if (isEmptyStamp(stamp) && seeds.length === 0) {
    return {
      ok: false,
      reason: following ? 'That statement has no connector to copy.' : 'That statement has nothing to copy.',
    };
  }
  // Every target rides in the same bodies per instance: they move together,
  // and the overlay draws a mesh list whatever it was gathered from. A
  // connector target comes back as frames instead — each copy is its seed's
  // frame moved by the slot's matrix, exactly what `ConnectorCopy.build` does.
  return {
    ok: true,
    solids: placed.matrices.flatMap(matrix => placeStamp(stamp, matrix)),
    frames: placed.matrices.flatMap(matrix => seeds.map(frame => toGhostFrame(frame.applyMatrix(matrix)))),
  };
}

/**
 * The frames of the connectors a copy's targets name — the declared
 * connectors at those call sites, as they built. A connector copy never
 * counts: the copy statement refuses one as a target, and it shares its copy
 * statement's call site rather than naming one of its own. A connector whose
 * build failed has no frame to move and draws nothing.
 */
function copyTargetFrames(targets: SceneObject[]): Plane[] {
  const frames: Plane[] = [];
  for (const target of targets) {
    if (!(target instanceof Connector) || target.copySlot() !== undefined) {
      continue;
    }
    try {
      frames.push(target.getFrame());
    } catch {
      // Unbuilt — nothing to place.
    }
  }
  return frames;
}

/** A built frame in the wire shape a rendered connector serializes. */
function toGhostFrame(frame: Plane): GhostFrame {
  return {
    origin: toVector3Wire(frame.origin),
    xDirection: toVector3Wire(frame.xDirection),
    yDirection: toVector3Wire(frame.yDirection),
    normal: toVector3Wire(frame.normal),
  };
}

/**
 * Where the clones land, or why the request names an axis the scene no longer
 * holds. As with the repeat, the cap is applied to the *stated* count first,
 * before a grid is materialized — a mistyped count must refuse, not allocate.
 */
function copyGhostMatrices(
  scene: Scene,
  request: CopyGhostRequest,
): { matrices: Matrix4[] } | { reason: string; surface?: boolean } {
  if (request.kind === 'pattern') {
    return followedRepeatMatrices(scene, request.pattern);
  }
  const total = requestedInstanceCount(request);
  if (total > MAX_GHOST_INSTANCES) {
    // The one refusal here the user can do something about, and the one where
    // drawing nothing would look broken rather than unfinished.
    return { reason: `${total} instances is more than the preview draws.`, surface: true };
  }

  const axes: Axis[] = [];
  for (const ref of request.axes) {
    const axis = resolveGhostAxis(scene, ref);
    if (!axis) {
      return { reason: 'That axis is not in the rendered scene.' };
    }
    axes.push(axis);
  }
  if (axes.length === 0) {
    return { matrices: [] };
  }
  if (request.kind === 'circular') {
    return {
      matrices: request.sweep
        ? buildCircularCopyGhostMatrices(
          axes[0], request.count ?? 0, request.sweep, request.centered,
          // A circular skip names one instance per entry — the tuple form the
          // wire carries for both kinds, read back as the indices it is.
          (request.skip ?? []).map(tuple => tuple[0]),
        )
        : [],
    };
  }
  // Linear: one axis per direction. A mismatch is a malformed request the
  // route rejects; here it simply lays nothing out.
  if (axes.length !== request.directions.length) {
    return { matrices: [] };
  }
  const directions: RepeatGhostDirection[] = request.directions.map((direction, i) => ({
    axis: axes[i],
    count: direction.count,
    offset: directionOffset(direction),
  }));
  return { matrices: buildLinearCopyGhostMatrices(directions, request.centered, request.skip ?? []) };
}

/**
 * Where a copy that follows a repeat puts its copies: the rendered repeat's
 * own slot moves, read at its call site through the rule the statement
 * builds with (`CopyLayout.follow`). A repeat the statement would refuse —
 * a mirror, rotate or matrix one, a centered circular one, a refused one —
 * is refused here in the statement's words and surfaced, so the dialog says
 * why before the apply writes a row that would.
 */
function followedRepeatMatrices(
  scene: Scene,
  ref: { filePath: string; line: number } | undefined,
): { matrices: Matrix4[] } | { reason: string; surface?: boolean } {
  // The repeat, never a clone of one it repeated — those share its line.
  const repeat = ref
    ? findByLocation(scene, ref, obj => obj instanceof RepeatBase && obj.getCloneSource() === null)
    : null;
  if (!(repeat instanceof RepeatBase)) {
    return { reason: 'That repeat is not in the rendered scene.' };
  }
  const refusal = CopyPattern.followRefusal(repeat);
  if (refusal) {
    return { reason: refusal, surface: true };
  }
  const { slots } = CopyLayout.follow(repeat);
  if (slots.length > MAX_GHOST_INSTANCES) {
    return { reason: `${slots.length} instances is more than the preview draws.`, surface: true };
  }
  return { matrices: slots.map(slot => slot.matrix.resolve()) };
}

/**
 * What a move or a copy carries, meshed once and split by how the overlay
 * draws it: solids, surfaces, and curves drawn as lines.
 */
type TargetStamp = { solids: SceneObjectMesh[]; surfaces: SceneObjectMesh[]; curves: SceneObjectMesh[] };

const EMPTY_STAMP: TargetStamp = { solids: [], surfaces: [], curves: [] };

function targetStamp(shapes: Shape[], builder: MeshBuilder): TargetStamp {
  return {
    solids: stampMeshes(shapes.filter(shape => shape.isSolid()), builder),
    surfaces: stampMeshes(shapes.filter(shape => shape.isBody() && !shape.isSolid()), builder),
    curves: stampMeshes(shapes.filter(shape => !shape.isBody()), builder),
  };
}

function isEmptyStamp(stamp: TargetStamp): boolean {
  return stamp.solids.length === 0 && stamp.surfaces.length === 0 && stamp.curves.length === 0;
}

/**
 * One instance of a stamp under `matrix`. `solidKind` colours the solids
 * (and the surfaces, except red: a surface has no material to cut, so a
 * removing mirror adds its image like any other); without it the overlay's
 * own kind applies.
 */
function placeStamp(stamp: TargetStamp, matrix: Matrix4, solidKind?: 'add' | 'remove'): GhostSolid[] {
  const placed: GhostSolid[] = [];
  if (stamp.solids.length > 0) {
    placed.push({ meshes: transformMeshes(stamp.solids, matrix), ...(solidKind ? { kind: solidKind } : {}) });
  }
  if (stamp.surfaces.length > 0) {
    const kind = solidKind === 'remove' ? 'add' : solidKind;
    placed.push({ meshes: transformMeshes(stamp.surfaces, matrix), ...(kind ? { kind } : {}) });
  }
  if (stamp.curves.length > 0) {
    placed.push({ meshes: transformMeshes(stamp.curves, matrix), kind: 'wire' });
  }
  return placed;
}

/**
 * The shapes a move or a copy takes from its targets, read as
 * {@link copyTargetSolids} reads solids: every body — solids and surfaces —
 * wherever the features since left it, and the curves each target shows at
 * the statement's point (a helix a sweep used and hid is not carried).
 */
function copyTargetShapes(
  scene: Scene,
  targets: SceneObject[],
  exclude: { filePath: string; line: number } | undefined,
): Shape[] {
  const blocked = builtFrom(scene, exclude);
  const live = liveBodiesIn(targets, readBefore(blocked));
  const bodies = live.length > 0
    ? live.map(held => held.body)
    : targets.flatMap(target => target.getShapes(undefined, undefined, new Set<SceneObject>()).filter(shape => shape.isBody()));
  const shown = new Set(scene.getAllSceneObjects().filter(obj => !blocked?.has(obj)));
  const curves = targets.flatMap(target => target.getShapes(undefined, undefined, shown)
    .filter(shape => shape.isEdge() || shape.isWire()));
  return [...new Set([...bodies, ...curves])];
}

/**
 * The solids a statement's targets hand it — what the statement reads at its
 * own point in the file. A named target stands for
 * the body it built wherever the features since left it (`liveOperandShapes`
 * in the build; `liveSolidsIn` here), so a target a later fillet or move
 * took is read as that feature left it. The ghost reads the finished scene,
 * though, so two cases need the statement's position:
 * - creating, the statement lands at the end of its scope, after everything
 *   — every removal is followed;
 * - editing, the applied statement is in the scene already and would hand
 *   the ghost its own result (a copy's clones, a rotate's turned body):
 *   `exclude` names it, and no removal by it or by anything built after it
 *   is followed — the targets read as of just before the statement.
 * A body nothing stands for any more (one `remove()` took) falls back to an
 * empty-removal read — "no removal applies" — so the ghost still draws
 * something rather than nothing, the blind spot {@link profileEdges} works
 * around for the swept features. The Set dedupes a container target, which
 * reports its children's solids as its own.
 */
function copyTargetSolids(
  scene: Scene,
  targets: SceneObject[],
  exclude: { filePath: string; line: number } | undefined,
): Shape[] {
  const live = liveSolidsIn(targets, readBefore(builtFrom(scene, exclude)));
  if (live.length > 0) {
    return [...new Set(live.map(held => held.solid))];
  }
  const solids: Shape[] = [];
  for (const target of targets) {
    solids.push(...target.getShapes(undefined, 'solid', new Set<SceneObject>()));
  }
  return [...new Set(solids)];
}

/**
 * How a ghost follows its operands' bodies: through every removal, or —
 * re-authoring a statement, with `blocked` that statement and everything
 * built after it ({@link builtFrom}) — through none of theirs, so the
 * operands read as of just before it.
 */
function readBefore(blocked: Set<SceneObject> | null): LiveSolidOptions {
  return blocked ? { through: remover => !blocked.has(remover) } : {};
}

/**
 * The statement at `ref` and everything built after it, in the kernel's
 * build order — the features a statement re-authored at `ref` has not seen
 * yet. Null without a `ref`, or when the scene holds nothing at it.
 */
function builtFrom(scene: Scene, ref: { filePath: string; line: number } | undefined): Set<SceneObject> | null {
  if (!ref) {
    return null;
  }
  const objects = scene.getAllSceneObjects();
  const at = objectsAt(scene, ref);
  const first = Math.min(...at.map(obj => objects.indexOf(obj)).filter(index => index >= 0));
  if (!Number.isFinite(first)) {
    return null;
  }
  return new Set(objects.slice(first));
}

/**
 * The mirror branch: the copy's stamping under a single reflection matrix.
 * `mirror()` clones the bodies its targets hold and reflects them
 * (mirror-shape.ts:78-86), so the stamp is the targets' own meshes through
 * `transformMeshes` — which flips the winding a negative-determinant matrix
 * inverts, exactly as the applied mirror's mesh path does. The targets read
 * through {@link copyTargetShapes}: a body a later feature took is read as
 * that feature left it, and in the edit dialog `exclude` keeps the applied
 * mirror — whose default op FUSES the very bodies its ghost draws — from
 * handing the ghost its own result.
 *
 * Only the plane's face pick opens shapes; the target meshes are read off the
 * scene.
 */
function buildMirrorGhost(
  scene: Scene,
  request: MirrorGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const scratch: Shape[] = [];
  try {
    const plane = resolveGhostPlane(scene, request.plane, scratch);
    if (!plane) {
      return { ok: false, reason: 'That mirror plane is not in the rendered scene.' };
    }
    const targets = targetObjectsAt(scene, request.targets);
    if (targets.length === 0) {
      return { ok: false, reason: 'That solid is not in the rendered scene.' };
    }
    const stamp = targetStamp(copyTargetShapes(scene, targets, request.exclude), new MeshBuilder(meshConfig));
    if (isEmptyStamp(stamp)) {
      return { ok: false, reason: 'That statement has nothing to mirror.' };
    }
    const [matrix] = buildMirrorGhostMatrices(plane);
    // A removing mirror carves its reflection out of the scene — the ghost
    // wears the cut's red. Fused and standalone bodies both arrive.
    return { ok: true, solids: placeStamp(stamp, matrix, request.op === 'remove' ? 'remove' : 'add') };
  } finally {
    for (const shape of scratch) {
      shape.dispose();
    }
  }
}

/**
 * The sketched edge a split ghost cuts with, read off the rendered scene the
 * way the split itself reads it; null when the scene holds no such edge or
 * the edge seeds nothing (a line along its sketch normal).
 */
function resolveSketchEdgeCutter(
  scene: Scene,
  ref: Extract<GhostPlaneRef, { kind: 'sketchEdge' }>,
): ReturnType<typeof sketchEdgeCutter> | null {
  const column = ref.column;
  const geometry = findByLocation(scene, ref, o => o instanceof GeometrySceneObject
    && (column === undefined || o.getSourceLocation()?.column === column));
  if (!(geometry instanceof GeometrySceneObject)) {
    return null;
  }
  try {
    return sketchEdgeCutter(geometry);
  } catch {
    return null;
  }
}

/**
 * What a split ghost cuts with: the cut row's picks read as the build reads
 * its cut argument ({@link resolveSplitCutPicks}); else a sketched edge's
 * plane or sheet, or the plane the slot names, resolved as a mirror's is.
 * Null when the scene no longer holds what the request names.
 */
function resolveSplitCutter(scene: Scene, request: SplitGhostRequest, scratch: Shape[]): ResolvedCut | null {
  if (request.cut) {
    return resolveSplitCutPicks(scene, request.cut, request.exclude, scratch);
  }
  const ref = request.plane;
  if (!ref) {
    return null;
  }
  if (ref.kind === 'sketchEdge') {
    const cutter = resolveSketchEdgeCutter(scene, ref);
    return cutter ? SplitCutSource.ofSketchEdge(cutter) : null;
  }
  const plane = resolveGhostPlane(scene, ref, scratch);
  return plane ? { kind: 'plane', plane } : null;
}

/**
 * The cut row's picks as the build reads its cut argument
 * (`SplitCutSource.ofOperands`): each statement as the object at its call
 * site that holds a curve, faces or a body — read as of just before the
 * statement `exclude` names — and the faces and edges picked one by one.
 * Null when a pick names nothing the scene holds.
 */
function resolveSplitCutPicks(
  scene: Scene,
  refs: GhostOperandRef[],
  exclude: { filePath: string; line: number } | undefined,
  scratch: Shape[],
): ResolvedCut | null {
  if (refs.length === 0) {
    return null;
  }
  const objects: SceneObject[] = [];
  const picked: Shape[] = [];
  for (const ref of refs) {
    const pick = ref.kind === 'statement'
      ? curveRowHolder(scene, ref) ?? findByLocation(scene, ref, obj => !obj.isContainer() && !(obj instanceof PlaneObjectBase)
        && obj.getShapes(undefined, undefined, new Set<SceneObject>()).some(shape => shape.isBody() || shape.isFace()))
      : ref.kind === 'face'
        ? resolvePickedFace(scene, ref, scratch)
        : resolvePickedEdge(scene, ref, scratch);
    if (!pick) {
      return null;
    }
    if (pick instanceof SceneObject) {
      objects.push(pick);
    } else {
      picked.push(pick);
    }
  }
  return SplitCutSource.ofOperands(objects, picked, allObjects(scene), readBefore(builtFrom(scene, exclude)));
}

/**
 * The split branch. The cut resolves the way the build reads its argument
 * ({@link resolveSplitCutter}); the targets read as the build reads them
 * (`SplitStock`, through {@link splitGhostStock}) — their solids, or the
 * bodies owning the faces they name, or every solid of the scene when the
 * statement names none — so the body a later feature took is read as that
 * feature left it, and in the edit dialog `exclude` keeps the applied split
 * — which CONSUMES its targets' bodies — from handing the ghost its own
 * result. The build's refusals come first (`SplitCutSource.refuse`). Each
 * body runs the real kernel call, so what the ghost paints is exactly what
 * the apply makes. The cut is drawn over the bodies it divides (all the
 * targets, when it divides none, so the user sees where it is).
 */
function buildSplitGhost(
  scene: Scene,
  request: SplitGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const scratch: Shape[] = [];
  try {
    const cutter = resolveSplitCutter(scene, request, scratch);
    if (!cutter) {
      return { ok: false, reason: 'That cut is not in the rendered scene.' };
    }
    const stock = splitGhostStock(scene, request, scratch);
    if (!stock) {
      return { ok: false, reason: 'That target is not in the rendered scene.' };
    }
    const { mode, bodies } = stock;
    SplitCutSource.refuse(cutter, { mode, bodies, named: request.targets.length > 0, keep: request.keep });
    if (bodies.length === 0) {
      return { ok: false, reason: 'That statement has no solid to split.' };
    }

    const builder = new MeshBuilder(meshConfig);
    const out: GhostSolid[] = [];
    const divided: Shape[] = [];
    for (const body of bodies) {
      const pieces = mode === 'solid'
        ? splitGhostSolid(body, cutter, request.keep, scratch)
        : splitGhostFaces(body, cutter, request.keep, scratch);
      if (!pieces) {
        continue;
      }
      divided.push(body.shape);
      for (const { shapes, kind } of pieces) {
        const meshes = shapes.flatMap(shape => builder.build(shape) ?? []);
        if (meshes.length > 0) {
          out.push({ meshes, kind });
        }
      }
    }

    const tool = splitGhostTool(cutter, divided.length > 0 ? divided : bodies.map(body => body.shape), scratch);
    const meshes = tool.shapes.flatMap(shape => builder.build(shape) ?? []);
    if (meshes.length > 0) {
      out.unshift({
        meshes,
        ...(tool.kind ? { kind: tool.kind } : {}),
        plane: { normal: toVector3Wire(tool.normal), center: toVector3Wire(tool.center) },
      });
    }
    const undivided = divided.length === 0 && mode === 'face';
    return { ok: true, solids: out, ...(undivided ? { warnings: [Split.NOT_DIVIDED] } : {}) };
  } catch (error) {
    return error instanceof BuildError
      ? { ok: false, reason: error.diagnostic, surface: true }
      : { ok: false, reason: error instanceof Error ? error.message : String(error) };
  } finally {
    for (const shape of scratch) {
      shape.dispose();
    }
  }
}

/** One thing a split ghost draws of a body — a piece, or a division's edges — meshed as one ghost solid of `kind`. */
type SplitGhostPiece = { shapes: Shape[]; kind: 'remove' | 'surface' | 'wire' };

/**
 * A solid cut in the ghost: when one side is dropped, the pieces that go
 * (the kept ones are on screen already). Null when the cut does not divide
 * it. Every shape made joins the scratch; the history and the colours the
 * kernel call carried are freed here.
 */
function splitGhostSolid(body: StockBody, cutter: ResolvedCut, keep: SplitGhostRequest['keep'], scratch: Shape[]): SplitGhostPiece[] | null {
  const { pieces, history, colors } = SplitOps.splitSolid(ColorTransfer.plain(body.shape), cutter);
  scratch.push(...pieces.map(piece => piece.body));
  releaseSplitRecords(history, colors);
  if (pieces.length === 0) {
    return null;
  }
  return pieces
    .filter(piece => keep !== 'both' && piece.side !== keep)
    .map(piece => ({ shapes: [piece.body], kind: 'remove' as const }));
}

/**
 * A body's faces divided in the ghost: for a solid, the edges the cut drew
 * on them (`wire`); for a surface, the surfaces it fell into (`surface`)
 * and the faces a kept side dropped (`remove`). Null when the cut divides
 * none of them. Every shape made joins the scratch; the history and the
 * colours are freed here, the drawn edges copied out first.
 */
function splitGhostFaces(body: StockBody, cutter: ResolvedCut, keep: SplitGhostRequest['keep'], scratch: Shape[]): SplitGhostPiece[] | null {
  const { shape, faces, whole, name } = body;
  const targets = shape.isSheet() && whole ? null : faces!.map(face => face.getShape() as TopoDS_Face);
  const result = SplitOps.splitFaces(ColorTransfer.plain(shape), targets, cutter, { keep, name });
  const made = result.bodies.map(divided => divided.body);
  scratch.push(...made, ...result.dropped);
  try {
    if (!result.history) {
      return null;
    }
    if (shape.isSolid()) {
      const division = result.history.addedEdges.map(edge => Edge.fromTopoDSEdge(Explorer.toEdge(edge.getShape())));
      scratch.push(...division);
      return [{ shapes: division, kind: 'wire' }];
    }
    // What the apply holds: each surface merged back where the cut left a periodic face in fragments.
    const surfaces = result.bodies.map(divided => {
      const merge = SplitOps.mergeFragments(divided);
      if (!merge) {
        return divided.body;
      }
      merge.cleanup.dispose();
      scratch.push(merge.divided.body);
      return merge.divided.body;
    });
    return [
      ...surfaces.map(sheet => ({ shapes: [sheet], kind: 'surface' as const })),
      ...result.dropped.map(sheet => ({ shapes: [sheet], kind: 'remove' as const })),
    ];
  } finally {
    releaseSplitRecords(result.history, result.colors);
  }
}

/** Frees what a split's kernel call recorded that a preview has no use for: its history's wrappers and the colours it carried. */
function releaseSplitRecords(history: ShapeHistory | null, colors: Parameters<typeof ColorTransfer.disposeCarried>[0]): void {
  if (history) {
    for (const wrapper of ShapeHistoryTracker.shapesOf(history)) {
      wrapper.dispose();
    }
  }
  ColorTransfer.disposeCarried(colors);
}

/**
 * The mode and the bodies a split ghost works on, read as the build reads
 * its targets (`SplitStock`), as of just before the statement `exclude`
 * names: each target statement — of the objects at its call site, those
 * holding bodies or faces — or picked face; without targets, every solid of
 * the scene. Null when a target names nothing the scene holds.
 */
function splitGhostStock(scene: Scene, request: SplitGhostRequest, scratch: Shape[]): { mode: SplitMode; bodies: StockBody[] } | null {
  const options = readBefore(builtFrom(scene, request.exclude));
  if (request.targets.length === 0) {
    const objects = allObjects(scene).filter(obj => !obj.isContainer());
    const seen = new Set<Shape>();
    const solids = liveSolidsIn(objects, options).filter(({ solid }) => !seen.has(solid) && !!seen.add(solid));
    return { mode: 'solid', bodies: SplitStock.inScope(solids) };
  }
  const targets: SplitTarget[] = [];
  for (const ref of request.targets) {
    if ('kind' in ref && ref.kind !== 'statement') {
      const face = ref.kind === 'face' ? resolvePickedFace(scene, ref, scratch) : null;
      if (!face) {
        return null;
      }
      targets.push(face);
      continue;
    }
    const objects = targetObjectsAt(scene, [ref]);
    if (objects.length === 0) {
      return null;
    }
    const holding = objects.filter(obj => liveOperandShapes(obj, undefined, undefined, options).some(({ shape }) => shape.isBody() || shape.isFace()));
    targets.push(...(holding.length > 0 ? holding : objects));
  }
  return SplitStock.read(targets, allObjects(scene), options);
}

/**
 * The cut a split ghost draws — the shapes, which join `scratch`, and the
 * frame its front arrow stands on (the arrow points at the front side). A
 * plane draws as a square centred on the projection of the bodies' joint
 * bounds centre, reaching a little past their farthest corner so the cut
 * reads as going all the way through; a sheet draws as the very sheet the
 * split cuts with, sized to the same bounds, its arrow on the curve nearest
 * that centre. A cutting surface draws as its faces, its arrow along the
 * normal of the face nearest that centre; a curve as its edges (`wire`),
 * its arrow across the curve on the surface it cuts.
 */
function splitGhostTool(
  cutter: ResolvedCut,
  bodies: Shape[],
  scratch: Shape[],
): { shapes: Shape[]; normal: Vector3d; center: Point; kind?: 'wire' } {
  const bbox = ShapeOps.unionBoundingBoxes(bodies.map(body => ShapeOps.getBoundingBox(body)));
  const middle = new Point(
    (bbox.minX + bbox.maxX) / 2,
    (bbox.minY + bbox.maxY) / 2,
    (bbox.minZ + bbox.maxZ) / 2,
  );
  const drawn = <S extends Shape>(shapes: S[]): S[] => {
    scratch.push(...shapes);
    return shapes;
  };
  if (cutter.kind === 'sheet') {
    const [shape] = drawn([ShapeFactory.adopt(SplitOps.makeSheetTool(cutter, bbox))]);
    const { foot, front } = SplitOps.sheetFrontAt(middle, cutter);
    // The arrow sits on the sheet at the height of the bounds' centre.
    const lift = middle.subtract(foot).toVector3d().dot(cutter.normal);
    return { shapes: [shape], normal: front, center: foot.add(cutter.normal.multiply(lift)) };
  }
  if (cutter.kind === 'surface') {
    const faces = drawn(cutter.faces.map(face => Face.fromTopoDSFace(Explorer.toFace(face))));
    const near = FaceOps.nearestOnSurfaceRaw(FaceOps.nearest(middle, cutter.faces)!, middle);
    return { shapes: drawn(SheetOps.fromFaces(faces)), normal: near?.normal ?? new Vector3d(0, 0, 1), center: near?.point ?? middle };
  }
  if (cutter.kind === 'curve') {
    const edges = drawn(cutter.edges.map(edge => Edge.fromTopoDSEdge(Explorer.toEdge(edge))));
    const surfaceFaces = bodies.flatMap(body => body.isBody() ? (body as BodyShape).getFaces() : []);
    const { foot } = SplitOps.nearestOnCurve(middle, cutter.edges);
    const face = FaceOps.nearest(foot, surfaceFaces);
    const normal = (face ? FaceOps.nearestOnSurfaceRaw(face.getShape() as TopoDS_Face, foot)?.normal : null) ?? new Vector3d(0, 0, 1);
    const { front } = SplitOps.curveFrontAt(middle, cutter.edges, SplitOps.seenFrom(cutter, normal));
    return { shapes: edges, normal: front, center: foot, kind: 'wire' };
  }
  const plane = cutter.plane;
  const center = plane.projectPoint(middle);
  const reach = Math.max(...ShapeOps.boundingBoxCorners(bbox).map(corner => corner.distanceTo(center)));
  const halfSize = (Number.isFinite(reach) && reach > 0 ? reach : mmTol(50)) * 1.1;
  const quadPlane = new Plane(center, plane.xDirection, plane.normal);
  const [face] = drawn([Face.fromTopoDSFace(FaceOps.makeSquareFace(quadPlane, halfSize))]);
  return { shapes: [face], normal: plane.normal, center };
}

/**
 * The rotate branch: the copy's stamping under a single rotation matrix.
 * `rotate()` transforms the bodies its targets hold around the axis
 * (rotate.ts:63-78), so the stamp is the targets' own meshes through
 * `transformMeshes` — the exact `ghostRotation` matrix the repeat's rotate
 * kind stamps with, which is itself the apply's `Matrix4.fromRotationAroundAxis`.
 * The targets read through {@link copyTargetShapes}: a body a later feature
 * took is read as that feature left it, and in the edit dialog `exclude`
 * keeps the applied rotate — a move CONSUMES its targets' bodies — from
 * handing the ghost its own turned body. A full-turn angle stamps nothing — the bodies land exactly where they
 * already are, and the ghost would only z-fight the scene.
 *
 * Nothing here opens a shape: the axis resolves to plain values (a picked
 * edge's wrappers are the resolver's own and go back before it returns) and
 * the meshes are read off the scene, so there is no scratch to free.
 */
function buildRotateGhost(
  scene: Scene,
  request: RotateGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const axis = resolveGhostAxis(scene, request.axis);
  if (!axis) {
    return { ok: false, reason: 'That axis is not in the rendered scene.' };
  }
  const [matrix] = buildRotateGhostMatrices(axis, request.angle);
  if (!matrix) {
    // Angle 0 (or a full turn) — a state the dialog passes through while the
    // user types. Nothing to draw, nothing wrong.
    return { ok: true, solids: [] };
  }
  const targets = targetObjectsAt(scene, request.targets);
  if (targets.length === 0) {
    return { ok: false, reason: 'That solid is not in the rendered scene.' };
  }
  const stamp = targetStamp(copyTargetShapes(scene, targets, request.exclude), new MeshBuilder(meshConfig));
  if (isEmptyStamp(stamp)) {
    return { ok: false, reason: 'That statement has nothing to rotate.' };
  }
  return { ok: true, solids: placeStamp(stamp, matrix, 'add') };
}

/**
 * The translate: the targets' own bodies and curves, every target stamped into one
 * instance under the single translation the apply itself uses. Targets are
 * read where the features since left them, and in the edit dialog `exclude`
 * keeps the applied translate — a move CONSUMES its targets' bodies — from
 * handing the ghost its own moved body.
 *
 * Like the rotate, nothing here opens a shape: the meshes are read off the
 * scene, so there is no scratch to free.
 */
function buildTranslateGhost(
  scene: Scene,
  request: TranslateGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  if (!request.translation.every(Number.isFinite)) {
    return { ok: false, reason: 'The translation is not a finite distance.' };
  }
  const targets = targetObjectsAt(scene, request.targets);
  if (targets.length === 0) {
    return { ok: false, reason: 'That solid is not in the rendered scene.' };
  }
  const stamp = targetStamp(copyTargetShapes(scene, targets, request.exclude), new MeshBuilder(meshConfig));
  if (isEmptyStamp(stamp)) {
    return { ok: false, reason: 'That statement has nothing to translate.' };
  }
  const [x, y, z] = request.translation;
  return { ok: true, solids: placeStamp(stamp, Matrix4.fromTranslation(x, y, z), 'add') };
}

/** The bodies to mesh, or why the request names something the scene lost. */
type GhostBuild =
  | {
    solids: Shape[];
    scratch: Shape[];
    /** What every body is drawn as, when the dialog's own add/remove color is not it. */
    kind?: GhostSolid['kind'];
    matchLines?: (solid: Shape) => number[][];
    /** What the build settled from the picks, for the dialog to follow (`FeatureGhostResult.derived`). */
    derived?: Record<string, FeatureScalar>;
  }
  | { reason: string; surface?: boolean };

/** The single-profile features: one sketch in, its swept body out. */
function buildProfileGhost(
  scene: Scene,
  request: ExtrudeGhostRequest | RevolveGhostRequest,
): GhostBuild {
  if ('kind' in request.profile) {
    if (request.feature === 'extrude' && request.profile.kind === 'face') {
      return buildFaceExtrudeGhost(scene, request, request.profile);
    }
    // Edges are a surface's profile: a solid has no face to sweep from them.
    const refusal = request.feature === 'revolve'
      ? UnfillableProfile.noFace('revolve', false)
      : UnfillableProfile.noFace(request.op === 'remove' ? 'cut' : 'extrude');
    return { reason: refusal.diagnostic, surface: true };
  }
  const profile = findProfile(scene, request.profile);
  if (!profile) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = profile.getPlane();
  if (!plane) {
    return { reason: 'The profile has no plane.' };
  }

  const geometries = profileEdges(profile);
  const source = { getGeometries: () => geometries, getPlane: () => plane };
  const picked = pickedRegionFaces(profile, plane, request.regions);
  // The up-to-face target's wrappers, until the build takes them over.
  const targetScratch: Shape[] = [];

  try {
    if (request.feature === 'revolve') {
      const axis = resolveGhostAxis(scene, request.axis);
      if (!axis) {
        return { reason: 'That axis is not in the rendered scene.' };
      }
      return refusedOrBuilt(withPickedScratch(buildRevolveGhostSolids(source, {
        op: request.op,
        angle: request.angle,
        symmetric: request.symmetric,
        thin: request.thin,
        axis,
        faces: picked?.faces,
      }), picked));
    }
    const target = request.toFace ? resolveExtrudeTarget(scene, request.toFace, profile, targetScratch) : undefined;
    if (request.toFace && !target) {
      return { reason: 'That face is not in the rendered scene.' };
    }
    const built = withPickedScratch(buildExtrudeGhostSolids(source, {
      op: request.op,
      distance: request.distance,
      distance2: request.distance2,
      symmetric: request.symmetric,
      draft: request.draft,
      endOffset: request.endOffset,
      drill: request.drill,
      thin: request.thin,
      throughAllLength: throughAllGhostLength(scene, geometries, plane),
      faces: picked?.faces,
      toFace: target ?? undefined,
    }), picked);
    built.scratch.push(...targetScratch);
    targetScratch.length = 0;
    return refusedOrBuilt(built);
  } catch (err) {
    disposePicked(picked);
    throw err;
  } finally {
    // Still holding the target's faces: the build never took them over (a
    // refusal before it ran, or a throw).
    for (const shape of targetScratch) {
      shape.dispose();
    }
  }
}

/**
 * A solid preview's bodies, or the refusal the build would give in their
 * place, marked for the dialog to show. A refused build's shapes are freed.
 */
function refusedOrBuilt(built: { solids: Shape[]; scratch: Shape[]; refusal?: string }): GhostBuild {
  if (built.refusal) {
    disposeBuilt(built);
    return { reason: built.refusal, surface: true };
  }
  return built;
}

/**
 * What a feature's surface build makes of a profile read either way — a
 * scene object, or edges — by the call the build makes: the one thing the
 * previews of the features that sweep a profile into a surface hand
 * {@link surfaceProfileSheets}.
 */
type ProfileSurfaces = (profile: SurfaceProfile) => SweptSurfaceParts;

/**
 * The surfaces a feature in surface mode makes of the dialog's profile,
 * read as the build reads it: a statement's curves, the picked edges
 * (whose wrappers join `scratch`), or several statements and the picked
 * edges together. Null when the profile names what the
 * scene no longer holds. What the build refuses is thrown, in its words.
 */
function surfaceProfileSheets(
  scene: Scene,
  profile: GhostCurveProfileRef,
  scratch: Shape[],
  surfaces: ProfileSurfaces,
): Sheet[] | null {
  const statements = 'kind' in profile ? (profile.kind === 'curves' ? profile.statements : []) : [profile];
  const sources = statements.map(ref => curveRowHolder(scene, ref));
  if (sources.some(source => source === null)) {
    return null;
  }
  const refs = 'kind' in profile ? profile.edges : [];
  const picked = refs.length > 0 ? resolvePickedEdges(scene, refs, scratch) : [];
  return picked ? surfaces({ sources: sources as SceneObject[], picked }).sheets : null;
}

/**
 * The extrude's preview in surface mode: the profile read as the build
 * reads it — a statement's curves, or the picked edges — and swept across
 * the statement's extent by the call the build makes (`ExtrudeSurface`). A
 * profile naming what the scene no longer holds shows nothing, and so do
 * distances that describe no extent yet; what the build refuses — an option
 * a surface cannot carry, a face as the profile, a profile with no curve,
 * one that forks or lies in no plane — is said, since changing a pick or an
 * option is what the user can do about it.
 */
function buildExtrudeSurfaceGhost(
  scene: Scene,
  request: ExtrudeGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedSheets(meshConfig, scratch => {
    const profile = request.profile;
    ExtrudeSurface.refuseSolidValues({
      thin: request.thin !== null,
      draft: !!request.draft,
      region: request.regions !== undefined,
      upToFace: request.toFace !== undefined,
      faceProfile: 'kind' in profile && profile.kind === 'face',
    });
    const extent = ghostExtent({ ...request, op: 'new', throughAllLength: 0 });
    if (!extent?.span()) {
      return [];
    }
    // A face was refused above.
    return surfaceProfileSheets(scene, profile as GhostCurveProfileRef, scratch, read => ExtrudeSurface.of(read, extent));
  });
}

/**
 * The revolve's preview in surface mode: the profile read as the build
 * reads it — a statement's curves, or the picked edges — and turned about
 * the axis by the call the build makes (`RevolveSurface`). A profile or an
 * axis naming what the scene no longer holds shows nothing, and so does an
 * angle still at zero; what the build refuses — an option a surface cannot
 * carry, a profile with no curve, one that forks, lies on the axis or
 * crosses it — is said, since changing a pick or an option is what the
 * user can do about it.
 */
function buildRevolveSurfaceGhost(
  scene: Scene,
  request: RevolveGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedSheets(meshConfig, scratch => {
    RevolveSurface.refuseSolidValues({
      thin: request.thin !== null,
      region: request.regions !== undefined,
    });
    if (!request.angle) {
      return [];
    }
    const axis = resolveGhostAxis(scene, request.axis);
    if (!axis) {
      return null;
    }
    const turn = RevolveTurn.of(axis, request.angle, request.symmetric);
    return surfaceProfileSheets(scene, request.profile, scratch, read => RevolveSurface.of(read, turn));
  });
}

/**
 * The face-sourced extrude — `extrude(d, <face>)`: the picked face is swept
 * as it stands, off its own plane, the way `ExtrudeBase.getSourceFaces`
 * hands it to the build. There are no regions to resolve and nothing to
 * offset, so a thin request has no body (the apply refuses it); a through-all
 * cut has none either, for the same reason.
 */
function buildFaceExtrudeGhost(
  scene: Scene,
  request: ExtrudeGhostRequest,
  ref: { shapeId: string; index: number },
): GhostBuild {
  // The picked solid's face wrappers and the target's, until the build takes them over.
  const scratch: Shape[] = [];
  try {
    const face = resolvePickedFace(scene, ref, scratch);
    if (!face) {
      return { reason: 'That face is not in the rendered scene.' };
    }
    const plane = FaceOps.tryGetPlane(face);
    if (!plane) {
      return { reason: 'Only a planar face can be extruded.', surface: true };
    }
    if (request.thin) {
      return { reason: 'A face cannot be extruded thin.' };
    }
    const target = request.toFace ? resolveExtrudeTarget(scene, request.toFace, null, scratch) : undefined;
    if (request.toFace && !target) {
      return { reason: 'That face is not in the rendered scene.' };
    }
    const built = buildExtrudeGhostSolids({ getGeometries: () => [], getPlane: () => plane }, {
      op: request.op,
      distance: request.distance,
      distance2: request.distance2,
      symmetric: request.symmetric,
      draft: request.draft,
      endOffset: request.endOffset,
      drill: request.drill,
      thin: null,
      throughAllLength: 0,
      faces: [face],
      toFace: target ?? undefined,
    });
    built.scratch.push(...scratch);
    scratch.length = 0;
    if (built.refusal) {
      disposeBuilt(built);
      return { reason: built.refusal, surface: true };
    }
    return built;
  } finally {
    // Still holding the wrappers: the build never took them over.
    for (const shape of scratch) {
      shape.dispose();
    }
  }
}

/** Free a finished build whole — its bodies and everything behind them. */
function disposeBuilt(built: { solids: Shape[]; scratch: Shape[] }): void {
  for (const shape of [...built.solids, ...built.scratch]) {
    shape.dispose();
  }
}

/**
 * The up-to-face target as the ghost builder takes it. A picked face is the
 * scene solid's indexed face; a first/last-face literal brings every face
 * the extrusion could run into — the faces of every non-container object in
 * the scene except the profile's own, the kernel's candidate set
 * (`ExtrudeToFace.getFirstOrLastFace`) — and the builder picks the one the
 * sweep reaches. Every wrapper opened here lands in `scratch`. Null when a
 * picked face is not in the rendered scene any more.
 */
function resolveExtrudeTarget(
  scene: Scene,
  ref: GhostExtrudeTargetRef,
  profile: Extrudable | null,
  scratch: Shape[],
): ExtrudeGhostTarget | null {
  if (ref.kind === 'face') {
    const face = resolvePickedFace(scene, ref, scratch);
    return face ? { kind: 'face', face } : null;
  }
  const candidates: Face[] = [];
  for (const obj of scene.getSceneObjects()) {
    if (obj.isContainer() || obj === profile) {
      continue;
    }
    for (const shape of obj.getShapes()) {
      candidates.push(...Explorer.findFacesWrapped(shape));
    }
  }
  scratch.push(...candidates);
  return { kind: ref.kind, candidates };
}

/** The region faces a `.region()` pick resolved to, plus every other region face to free. */
type PickedRegions = { faces: Face[]; scratch: Shape[] };

/**
 * Resolve the dialog's region picks against the profile's regions, the way
 * `ExtrudeBase.resolveRegionFaces` does for the applied statement: the
 * picks that match are the faces to build, the rest of the arrangement is
 * scratch. Picks that do not resolve are dropped — the apply reports them,
 * the ghost just shows what resolved. Null when the dialog picked nothing
 * (every region builds, the kernel's default).
 */
function pickedRegionFaces(
  profile: Extrudable,
  plane: Plane,
  picks: RegionPick[] | undefined,
): PickedRegions | null {
  if (picks === undefined) {
    return null;
  }
  const context = sourceRegionContext(profile, plane, profileEdgesWithOwner(profile));
  const regions = context.regions;
  const { selected } = resolveRegionPicks(context, picks);
  const faces = selected.map(region => region.face);
  const scratch = regions.map(region => region.face).filter(face => !faces.includes(face));
  return { faces, scratch };
}

/** Hand the picked regions' shapes to the build's scratch, so one disposal frees them all. */
function withPickedScratch<T extends { solids: Shape[]; scratch: Shape[] }>(
  built: T,
  picked: PickedRegions | null,
): T {
  if (picked) {
    built.scratch.push(...picked.faces, ...picked.scratch);
  }
  return built;
}

function disposePicked(picked: PickedRegions | null): void {
  for (const shape of picked ? [...picked.faces, ...picked.scratch] : []) {
    shape.dispose();
  }
}

/**
 * The rib branch: the spine sketch, plus the scope solids the wall conforms
 * to — named statements when the dialog holds scope chips, every scene solid
 * otherwise (the kernel's own default). The scope solids are read through the
 * {@link copyTargetSolids} blind-spot fallback: in an edit dialog the rib
 * being edited has already fused with (and consumed) the very solids its
 * scope names.
 */
/**
 * The hole tools — one revolved profile per placement — as a remove ghost.
 * No boolean runs: the tools alone show where the holes go and how deep.
 * A through hole is sized to the scope stock the way the feature sizes it.
 */
function buildHoleGhost(scene: Scene, request: HoleGhostRequest): GhostBuild {
  if (request.frames.length === 0) {
    return { reason: 'Pick where the holes go.' };
  }
  let dims: HoleDimensions;
  try {
    dims = resolveHoleDimensions({
      size: request.diameter,
      fastener: null,
      style: request.counterbore
        ? { kind: 'counterbore', diameter: request.counterbore.diameter, depth: request.counterbore.depth }
        : request.countersink
          ? { kind: 'countersink', diameter: request.countersink.diameter, angle: request.countersink.angle }
          : null,
      depth: request.depth,
      tipAngle: request.tipAngle,
    }, getActiveUnit());
  } catch (error) {
    return { reason: error instanceof Error ? error.message : String(error), surface: true };
  }

  const stock = request.depth === null ? ghostStockSolids(scene, request.scope, request.exclude) : [];
  if ('reason' in stock) {
    return stock;
  }

  // A fastened hole reads each axis against every solid it may meet: the
  // next one past the clearance takes its own tap-drill bore.
  let fastenDims: HoleDimensions | null = null;
  let axisSolids: Shape[] = [];
  let scoped: Shape[] | null = null;
  if (request.fasten) {
    const every = ghostStockSolids(scene, [], request.exclude);
    if ('reason' in every) {
      return every;
    }
    if (request.scope.length > 0) {
      const named = ghostScopedSolids(scene, request.scope, request.exclude);
      if ('reason' in named) {
        return named;
      }
      scoped = named;
    }
    axisSolids = [...new Set([...(scoped ?? []), ...every])];
    try {
      fastenDims = resolveHoleDimensions({
        size: request.fasten.diameter, fastener: null, style: null,
        depth: request.fasten.depth ?? null,
        tipAngle: (request.fasten.depth ?? null) === null ? null : request.fasten.tipAngle ?? null,
      }, getActiveUnit());
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error), surface: true };
    }
  }

  const solids: Shape[] = [];
  try {
    for (const frame of request.frames) {
      const origin = Point.fromArray(frame.origin);
      const direction = Vector3d.fromArray(frame.normal).normalize().negate();
      const plane = Plane.fromPointAndNormal(origin, direction);
      // Where the axis enters the solid it taps: a through clearance tool is
      // drawn up to that face — never into the solid it leaves alone — and the
      // tapped bore from it. An axis with nothing to tap draws the clearance alone.
      const axis = fastenDims ? fastenedAxis(axisSolids, scoped, origin, direction) : null;
      const entry = axis?.tapped ? axis.entry : null;
      const through = entry !== null && entry > mmTol(1e-6)
        ? entry
        : throughAllLength(axis ? axis.clearance : stock, [], plane);
      solids.push(buildHoleTool(origin, direction, dims, dims.depth ?? through));
      if (fastenDims && axis?.tapped && entry !== null) {
        const length = fastenDims.depth ?? throughAllLength([axis.tapped], [], plane) - entry;
        solids.push(buildHoleTool(origin.add(direction.multiply(entry)), direction, fastenDims, length));
      }
    }
  } catch (error) {
    for (const solid of solids) {
      solid.dispose();
    }
    return { reason: error instanceof Error ? error.message : String(error) };
  }
  return { solids, scratch: [] };
}

/**
 * A fastened hole's `.scope(…)` solids, as the very solids the every-solid
 * read lists so the axis can tell them apart: each statement's solids
 * followed to wherever the scene holds them now (see liveSolidsOf), read as
 * of the edited statement in edit mode ({@link ghostStockSolids}).
 */
function ghostScopedSolids(
  scene: Scene,
  scope: { filePath: string; line: number }[],
  exclude: { filePath: string; line: number } | undefined,
): Shape[] | { reason: string } {
  if (exclude) {
    return ghostStockSolids(scene, scope, exclude);
  }
  const targets: SceneObject[] = [];
  for (const ref of scope) {
    const objects = objectsAt(scene, ref).filter(obj => !obj.isContainer());
    if (objects.length === 0) {
      return { reason: 'That scope solid is not in the rendered scene.' };
    }
    targets.push(...objects);
  }
  return liveSolidsIn(targets).map(held => held.solid);
}

/**
 * The solids a feature's boolean runs against, as the build resolves them
 * (`resolveFusionStock`): the `.scope(…)` statements' bodies followed to
 * wherever the features left them ({@link copyTargetSolids}), or every solid
 * the scene holds. In edit mode `exclude` names the applied statement, and
 * the stock reads as of just before it: a scoped body stops where the
 * features before the statement left it, and the scene-wide read lists only
 * the bodies built before it, with only those features' removals applied —
 * the edited statement's own cut or fusion is unwound, and nothing after it
 * is seen.
 */
function ghostStockSolids(
  scene: Scene,
  scope: { filePath: string; line: number }[],
  exclude: { filePath: string; line: number } | undefined,
): Shape[] | { reason: string } {
  if (scope.length > 0) {
    const targets: SceneObject[] = [];
    for (const ref of scope) {
      const objects = objectsAt(scene, ref).filter(obj => !obj.isContainer());
      if (objects.length === 0) {
        return { reason: 'That scope solid is not in the rendered scene.' };
      }
      targets.push(...objects);
    }
    return copyTargetSolids(scene, targets, exclude);
  }
  const blocked = builtFrom(scene, exclude);
  if (blocked) {
    const asOf = new Set(allObjects(scene).filter(obj => !blocked.has(obj)));
    return scene.getSceneObjects()
      .filter(obj => !obj.isContainer() && !blocked.has(obj))
      .flatMap(obj => obj.getShapes(undefined, 'solid', asOf));
  }
  return sceneSolids(scene);
}

/**
 * A tab's preview: the profile swept by the thickness of the rules the part
 * states (or the one the dialog asks for while it states none), to the side
 * the statement's build would take — into the wall for a sketch drawn on
 * one. What the build refuses is refused here in its words.
 */
function buildTabGhost(scene: Scene, request: TabGhostRequest): GhostBuild {
  const profile = findProfile(scene, request.profile);
  const sketch = Tab.sketchOf(profile as unknown as SceneObject | null);
  if (!profile || !sketch) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = profile.getPlane();
  if (!plane) {
    return { reason: 'The profile has no plane.' };
  }
  const objects = allObjects(scene);
  const part = SheetMetalPart.partOf(sketch);
  const stated = objects.filter((object): object is SheetMetalRules =>
    object instanceof SheetMetalRules && SheetMetalPart.partOf(object) === part && object.getResolved() !== null);
  const thickness = stated.length > 0 ? stated[stated.length - 1].getResolved()!.thickness : request.thickness;
  if (thickness === null || !(thickness > 0)) {
    return { reason: 'tab() needs sheet metal rules.', surface: true };
  }

  let wall: WallUnder | null;
  try {
    const edited = request.exclude
      ? objectsAt(scene, request.exclude).find((object): object is Tab => object instanceof Tab && object.getSource() === profile)
      : undefined;
    const built = edited?.builtWallUnder();
    wall = built !== undefined ? built : Tab.wallUnderSketch(sketch, plane, thickness, objects);
  } catch (err) {
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }

  const geometries = profileEdges(profile);
  const picked = pickedRegionFaces(profile, plane, request.regions);
  const sweep = Tab.sweep(thickness, wall, request.flip, request.symmetric);
  try {
    const built = withPickedScratch(buildExtrudeGhostSolids({ getGeometries: () => geometries, getPlane: () => plane }, {
      op: request.op,
      distance: sweep.distance,
      distance2: null,
      symmetric: sweep.symmetric,
      draft: null,
      endOffset: null,
      drill: true,
      thin: null,
      throughAllLength: 0,
      faces: picked?.faces,
    }), picked);
    if (built.refusal) {
      disposeBuilt(built);
      return { reason: 'tab() needs a closed profile.', surface: true };
    }
    // On a wall the side is the wall's: the dialog takes its Side row away.
    return wall ? { ...built, derived: { onWall: true } } : built;
  } catch (err) {
    disposePicked(picked);
    throw err;
  }
}

/**
 * The edges a preview grows sheet from, read as the build reads them: the
 * solid they are on, its sheet model, and each edge's wall and frame —
 * folded to the other side where `flip` says. `readOf` gives, per requested
 * edge, the read standing for it (an edge asked for twice is read once).
 * The wrappers read on the way are pushed onto `scratch`. Refusals are the
 * build's, thrown; a pick the scene no longer holds is a reason.
 */
function ghostEdgeReads(
  scene: Scene,
  refs: GhostEntityRef[],
  flip: boolean,
  names: EdgeToolNames,
  scratch: Shape[],
): { solid: Solid; model: SheetModel; reads: FlangeEdgeRead[]; readOf: number[] } | { reason: string; surface?: boolean } {
  const solid = findShapeById(scene, refs[0].shapeId);
  if (!(solid instanceof Solid)) {
    return solid
      ? { reason: 'This edge is not an edge of a sheet metal part.', surface: true }
      : { reason: 'That edge is not in the rendered scene.' };
  }
  if (refs.some(ref => ref.shapeId !== refs[0].shapeId)) {
    return { reason: `All edges of one ${names.noun} must be on the same part.`, surface: true };
  }
  const model = SheetModel.of(solid, scene);
  if (SheetModel.isFailure(model)) {
    throw new BuildError(model.message, model.hint);
  }
  const faces = refs.some(ref => ref.kind === 'face') ? Explorer.findFacesWrapped(solid) : [];
  const edges = refs.some(ref => ref.kind !== 'face') ? Explorer.findEdgesWrapped(solid) : [];
  scratch.push(...faces, ...edges);
  const reads: FlangeEdgeRead[] = [];
  const readOf: number[] = [];
  for (const ref of refs) {
    let edge: Edge;
    if (ref.kind === 'face') {
      const face = faces[ref.index];
      if (!face) {
        return { reason: 'That face is not in the rendered scene.' };
      }
      edge = Flange.edgeOfRim(model, face);
    } else {
      const picked = edges[ref.index];
      if (!picked) {
        return { reason: 'That edge is not in the rendered scene.' };
      }
      edge = solid.getEdges().find(own => own.isSame(picked)) ?? picked;
    }
    const already = reads.findIndex(read => read.edge.isSame(edge));
    if (already >= 0) {
      readOf.push(already);
      continue;
    }
    readOf.push(reads.length);
    if (!EdgeQuery.isLineEdge(edge)) {
      throw new BuildError(`A ${names.noun} needs a straight edge.`, names.curvedHint);
    }
    const found = SheetModel.wallAtEdge(model, edge);
    if (SheetModel.isFailure(found)) {
      throw new BuildError('This edge is not on the outline of a flat wall.', [found.message, found.hint].filter(Boolean).join(' '));
    }
    const site = FlangeGeometry.siteAt(found, edge, model.thickness, flip);
    reads.push({ edge, found, site });
  }
  return { solid, model, reads, readOf };
}

/**
 * Each requested edge's frame and span as `plan` lays it out, for the
 * dialog's dimensions on the model: `edgeCount`, then per edge `frame<i>.…`,
 * the first edge's also without the prefix.
 */
function edgeFramesDerived(plan: FlangePlan, readOf: number[]): Record<string, FeatureScalar> {
  const derived: Record<string, FeatureScalar> = { edgeCount: readOf.length };
  readOf.forEach((read, at) => {
    const layout = plan.layouts[read];
    const { frame } = layout.site;
    const values: Record<string, number> = {
      originX: frame.origin.x, originY: frame.origin.y, originZ: frame.origin.z,
      alongX: frame.along.x, alongY: frame.along.y, alongZ: frame.along.z,
      outwardX: frame.outward.x, outwardY: frame.outward.y, outwardZ: frame.outward.z,
      upX: frame.up.x, upY: frame.up.y, upZ: frame.up.z,
      edgeLength: frame.length,
      spanStart: layout.range.start,
      spanLength: layout.range.length,
    };
    for (const [name, value] of Object.entries(values)) {
      derived[`frame${at}.${name}`] = value;
      if (at === 0) {
        derived[name] = value;
      }
    }
  });
  return derived;
}

/**
 * A flange's preview: the walls the statement would sweep, laid out as the
 * build lays them out from the walls the picked edges are on, with their
 * corners cut as the build cuts them.
 */
function buildFlangeGhost(scene: Scene, request: FlangeGhostRequest): GhostBuild {
  if (request.edges.length === 0) {
    return { reason: 'Pick the edge of a wall the flange grows from.' };
  }
  const scratch: Shape[] = [];
  try {
    const read = ghostEdgeReads(scene, request.edges, request.flip, Flange.NAMES, scratch);
    if ('reason' in read) {
      for (const shape of scratch) shape.dispose();
      return read;
    }
    const { solid, model, reads, readOf } = read;
    let target: Plane | null = null;
    if (request.length === null) {
      target = request.upTo ? resolveGhostPlane(scene, request.upTo, scratch) : null;
      if (!target) {
        for (const shape of scratch) shape.dispose();
        return { reason: 'The flange has no target to end on.' };
      }
    }
    const options = FlangeGeometry.options(model.rules, {
      length: request.length,
      angle: request.angle,
      position: request.position,
      measure: request.from,
      radius: request.radius ?? undefined,
      kFactor: request.kFactor ?? undefined,
      placement: request.inset
        ? { inset: request.inset }
        : {
          width: request.width ?? undefined,
          offset: request.width !== null && request.offset !== null ? request.offset : undefined,
          from: request.offsetFrom,
        },
      relief: request.relief ?? undefined,
      reliefSize: { depth: request.reliefDepth ?? undefined, width: request.reliefWidth ?? undefined },
      gap: request.gap ?? undefined,
    });
    const layouts = reads.map(edgeRead => FlangeGeometry.layout(edgeRead.site, model.thickness, options, scene.unit,
      bendEnd => FlangeGeometry.reachToPlane(bendEnd, target!)));
    const plan = FlangeCorners.plan(model, reads, layouts, {
      ...options,
      miter: request.miter,
      cornerRelief: request.cornerRelief ?? model.rules.cornerRelief,
    }, scene.unit);
    const walls = Flange.previewWalls(plan, solid, model.thickness, Flange.NAMES);
    for (const wall of walls) {
      scratch.push(wall.farEnd, ...wall.nearEnd, ...wall.rim, ...wall.runs.flatMap(run => [run.upper, run.lower]));
    }
    return { solids: walls.map(wall => wall.solid), scratch, derived: edgeFramesDerived(plan, readOf) };
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

/**
 * A hem's preview: the folds the statement would sweep, laid out as the
 * build lays them out from the walls the picked edges are on, with their
 * corners cut as the build cuts them.
 */
function buildHemGhost(scene: Scene, request: HemGhostRequest): GhostBuild {
  if (request.edges.length === 0) {
    return { reason: 'Pick the edge of a wall to fold back.' };
  }
  const scratch: Shape[] = [];
  try {
    const read = ghostEdgeReads(scene, request.edges, request.flip, Hem.NAMES, scratch);
    if ('reason' in read) {
      for (const shape of scratch) shape.dispose();
      return read;
    }
    const { solid, model, reads, readOf } = read;
    const options = Hem.resolveOptions(model.rules, {
      type: request.type,
      length: request.type === 'rolled' ? null : request.length,
      gap: request.type === 'rolled' ? undefined : request.gap ?? undefined,
      radius: request.type === 'teardrop' || request.type === 'rolled' ? request.radius ?? undefined : undefined,
      angle: request.type === 'rolled' ? request.angle ?? undefined : undefined,
      position: request.position,
      kFactor: request.kFactor ?? undefined,
      placement: request.inset
        ? { inset: request.inset }
        : {
          width: request.width ?? undefined,
          offset: request.width !== null && request.offset !== null ? request.offset : undefined,
          from: request.offsetFrom,
        },
      relief: request.relief ?? undefined,
      reliefSize: { depth: request.reliefDepth ?? undefined, width: request.reliefWidth ?? undefined },
      miter: request.miter,
    });
    const plan = Hem.planAlong(model, reads, options, model.rules, scene.unit);
    const walls = Flange.previewWalls(plan, solid, model.thickness, Hem.NAMES);
    for (const wall of walls) {
      scratch.push(wall.farEnd, ...wall.nearEnd, ...wall.rim, ...wall.runs.flatMap(run => [run.upper, run.lower]));
    }
    return { solids: walls.map(wall => wall.solid), scratch, derived: edgeFramesDerived(plan, readOf) };
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

/**
 * A bend's preview: the folds the build makes, on the solid the lines are
 * on, read as the build reads them — the faces it makes or moves shown as
 * one body, the rest of the part being the scene's. In edit mode
 * (`exclude`) the lines and the solids read as of just before the edited
 * bend: only the removals of the features before it apply, so the lines it
 * took and the wall it folded are read back.
 */
function buildBendGhost(scene: Scene, request: BendGhostRequest): GhostBuild {
  if (request.lines.length === 0) {
    return { reason: 'Pick a line drawn on a wall, or a straight edge of one.' };
  }
  const scratch: Shape[] = [];
  try {
    const found = ghostLines(scene, request.lines, request.exclude, scratch, Bend.WORDS);
    if (!found) {
      for (const shape of scratch) shape.dispose();
      return { reason: 'That line is not in the rendered scene.' };
    }
    const solid = found[0].solid;
    if (found.some(entry => entry.solid !== solid)) {
      throw new BuildError("All lines of one bend must be on the same part.", "Give the lines of each part a bend statement of their own.");
    }
    const model = SheetModel.of(solid, scene);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    Bend.checkNumbers(request.angle, request.radius ?? undefined, request.kFactor ?? undefined);
    const run = Bend.run(solid, model, found.map(entry => entry.line), {
      angle: request.angle,
      flip: request.flip,
      keep: request.keep,
      align: request.align,
      radius: request.radius ?? model.rules.radius,
      kFactor: request.kFactor ?? model.rules.kFactor,
      thickness: model.thickness,
      unit: scene.unit,
    });
    try {
      const preview = Bend.previewOf(run);
      scratch.push(run.solid);
      const derived: Record<string, FeatureScalar> = { lineCount: run.placements.length };
      run.placements.forEach((placement, at) => lineDerived(derived, at, placement));
      return { solids: [preview], scratch, derived };
    } finally {
      run.dispose();
    }
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      // A strip that does not fit names the alignment that would as the dialog's tab reads.
      return { reason: err instanceof StripRefusal ? err.forDialog : err.diagnostic, surface: true };
    }
    throw err;
  }
}

/** One line of a fold's preview in `derived`, for the dialog's glyph: `line<at>.` keys, the first line's also bare. */
function lineDerived(
  derived: Record<string, FeatureScalar>,
  at: number,
  placement: { middle: Point; towardsMoving: Vector3d; normal: Vector3d; length: number },
): void {
  const fixed = placement.towardsMoving.negate();
  const values: Record<string, number> = {
    middleX: placement.middle.x, middleY: placement.middle.y, middleZ: placement.middle.z,
    fixedX: fixed.x, fixedY: fixed.y, fixedZ: fixed.z,
    normalX: placement.normal.x, normalY: placement.normal.y, normalZ: placement.normal.z,
    length: placement.length,
  };
  for (const [name, value] of Object.entries(values)) {
    derived[`line${at}.${name}`] = value;
    if (at === 0) {
      derived[name] = value;
    }
  }
}

/**
 * The lines a fold's preview names, read as the build reads them: each
 * sketch line or statement edge by its statement, each picked edge by its
 * viewport address, on the wall it lies on. In edit mode (`exclude`) the
 * lines and the solids read as of just before the edited statement. Null
 * when a pick is not in the rendered scene; the build's refusals throw.
 */
function ghostLines(
  scene: Scene,
  refs: GhostOperandRef[],
  exclude: { filePath: string; line: number } | undefined,
  scratch: Shape[],
  words: LineWords,
): { solid: Solid; line: BendLineRead }[] | null {
  const objects = GhostScene.allObjects(scene);
  const blocked = builtFrom(scene, exclude);
  const asOf = blocked ? new Set(objects.filter(obj => !blocked.has(obj))) : undefined;
  // An object's shapes as the fold sees them: now, or as of just before the edited statement (its hard removals only).
  const shapesOf = (obj: SceneObject): Shape[] => asOf
    ? obj.getShapes({ includeDisplayHidden: true }, undefined, asOf)
    : obj.getShapes();
  const bodies = blocked
    ? objects.filter(obj => !obj.isContainer() && !blocked.has(obj))
      .flatMap(holder => shapesOf(holder).filter(body => body.isSolid()).map(body => ({ holder, body })))
    : heldBodiesOf(objects).filter(({ body }) => body.isSolid());
  const found: { solid: Solid; line: BendLineRead }[] = [];
  for (const ref of refs) {
    if (ref.kind === 'statement') {
      // A sketch line, or any statement holding edges: each of its edges is a line, as the build reads it.
      // Read as of before the edited statement, the line it took still holds its edge; a sketch taken whole holds its lines'.
      const holder = asOf
        ? objectsAt(scene, ref).find(obj => shapesOf(obj).some(shape => shape.isEdge() || shape.isWire())) ?? null
        : curveRowHolder(scene, ref);
      const edges = holder ? Bend.edgesOf(shapesOf(holder)).filter(shape => shape.isEdge()) : [];
      if (!holder || edges.length === 0) {
        return null;
      }
      for (const edge of edges) {
        found.push(Bend.locateDrawn(holder, edge, bodies, words));
      }
    } else if (ref.kind === 'edge') {
      const edge = resolvePickedEdge(scene, ref, scratch);
      const owner = objects.find(obj => shapesOf(obj).some(shape => shape.id === ref.shapeId));
      if (!edge || !owner) {
        return null;
      }
      found.push(Bend.locateDrawn(owner, edge, bodies, words));
    } else {
      return null;
    }
  }
  return found;
}

/**
 * A jog's preview: the jog the build makes, on the solid its line is on,
 * read as the build reads it — the faces it makes or moves shown as one
 * body. In edit mode (`exclude`) the line and the solids read as of just
 * before the edited jog.
 */
function buildJogGhost(scene: Scene, request: JogGhostRequest): GhostBuild {
  if (request.line.length === 0) {
    return { reason: 'Pick a line drawn on a wall, or a straight edge of one.' };
  }
  const scratch: Shape[] = [];
  try {
    const found = ghostLines(scene, request.line, request.exclude, scratch, Jog.WORDS);
    if (!found) {
      for (const shape of scratch) shape.dispose();
      return { reason: 'That line is not in the rendered scene.' };
    }
    if (found.length !== 1) {
      throw new BuildError(`jog() takes one line; got ${found.length}.`, "Pick one line of the sketch.");
    }
    const [{ solid, line }] = found;
    const model = SheetModel.of(solid, scene);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    Jog.checkOptions(request.offset, request.angle, request.measure, request.keep, request.radius ?? undefined, request.kFactor ?? undefined);
    const run = Jog.run(solid, model, line, {
      offset: request.offset,
      measure: request.measure,
      angle: request.angle,
      flip: request.flip,
      keep: request.keep,
      fixedLength: request.fixedLength,
      radius: request.radius ?? model.rules.radius,
      kFactor: request.kFactor ?? model.rules.kFactor,
      thickness: model.thickness,
      unit: scene.unit,
    });
    try {
      const preview = Jog.previewOf(run);
      scratch.push(run.solid);
      const derived: Record<string, FeatureScalar> = {
        lineCount: 1,
        minimum: run.placement.layout.minimum,
        added: request.fixedLength ? run.placement.layout.added : 0,
      };
      lineDerived(derived, 0, run.placement);
      return { solids: [preview], scratch, derived };
    } finally {
      run.dispose();
    }
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      // A jog that does not fit names the side that would as the dialog's tab reads.
      return { reason: err instanceof JogRefusal ? err.forDialog : err.diagnostic, surface: true };
    }
    throw err;
  }
}

/** The solid bodies a sheet metal preview reads: as held now, or as of just before the edited statement at `exclude`. */
function sheetBodies(scene: Scene, exclude: { filePath: string; line: number } | undefined): { holder: SceneObject; body: Shape }[] {
  const objects = GhostScene.allObjects(scene);
  const blocked = builtFrom(scene, exclude);
  if (!blocked) {
    return heldBodiesOf(objects).filter(({ body }) => body.isSolid());
  }
  const asOf = new Set(objects.filter(obj => !blocked.has(obj)));
  return objects.filter(obj => !obj.isContainer() && !blocked.has(obj))
    .flatMap(holder => holder.getShapes({ includeDisplayHidden: true }, undefined, asOf).filter(body => body.isSolid()).map(body => ({ holder, body })));
}

/** An unbend's preview: the part with the bends laid flat, as the build lays them. */
function buildUnbendGhost(scene: Scene, request: UnbendGhostRequest): GhostBuild {
  if (!request.all && request.bends.length === 0) {
    return { reason: 'Pick the curved face of a bend, or choose All bends.' };
  }
  const scratch: Shape[] = [];
  try {
    const objects = GhostScene.allObjects(scene);
    const sheets = sheetBodies(scene, request.exclude).flatMap(({ holder, body }) => {
      const model = SheetModel.of(body as Solid, scene);
      return SheetModel.isFailure(model) ? [] : [{ holder, solid: body as Solid, model }];
    });
    let found: { solid: Solid; model: SheetModel; bends: number[] };
    if (request.all) {
      found = Unbend.allBendsOf(sheets);
    } else {
      const faces: Face[] = [];
      for (const ref of request.bends) {
        const picked = resolvePickedFace(scene, ref, scratch);
        if (!picked) {
          for (const shape of scratch) shape.dispose();
          return { reason: 'That face is not in the rendered scene.' };
        }
        faces.push(picked);
      }
      found = Unbend.onePart(Unbend.bendsAt(faces, sheets));
    }
    const fixedFace = request.fixed ? resolvePickedFace(scene, request.fixed, scratch) : null;
    const fixed = request.fixed ? Unbend.fixedOn(fixedFace ?? undefined, found.solid, found.model) : undefined;
    const { run } = Unbend.run(found.solid, found.model, found.bends, fixed, objects);
    const solid = run.solid;
    run.dispose();
    return { solids: [solid], scratch, derived: { bendCount: found.bends.length } };
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

/** A rebend's preview: the part with the unbend's bends folded back, as the build folds them. */
function buildRebendGhost(scene: Scene, request: RebendGhostRequest): GhostBuild {
  if (!request.unbend) {
    return { reason: Rebend.nothingToFold().diagnostic };
  }
  const unbend = objectsAt(scene, request.unbend).find((obj): obj is Unbend => obj instanceof Unbend);
  if (!unbend) {
    return { reason: 'That unbend is not in the rendered scene.' };
  }
  try {
    const objects = GhostScene.allObjects(scene);
    const { solid } = Rebend.partOf(unbend, readBefore(builtFrom(scene, request.exclude)));
    const model = SheetModel.of(solid, scene);
    if (SheetModel.isFailure(model)) {
      throw new BuildError(model.message, model.hint);
    }
    const { run } = Rebend.run(unbend, solid, model, objects);
    const folded = run.solid;
    run.dispose();
    return { solids: [folded], scratch: [] };
  } catch (err) {
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

/**
 * A cut-out's preview: what the build would cut from each part it meets,
 * as the removed volume. The walls are read as of just before an edited
 * cut-out.
 */
function buildCutoutGhost(scene: Scene, request: CutoutGhostRequest): GhostBuild {
  const profile = findProfile(scene, request.profile);
  if (!profile || !Tab.sketchOf(profile as unknown as SceneObject)) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = profile.getPlane();
  if (!plane) {
    return { reason: 'The profile has no plane.' };
  }
  const stock = ghostStockSolids(scene, request.scope, request.exclude);
  if ('reason' in stock) {
    return stock;
  }
  let regions: Face[] = [];
  let made: CutoutTools | null = null;
  const solids: Shape[] = [];
  try {
    regions = Cutout.closedRegions(profileEdges(profile), plane);
    if (regions.length === 0) {
      return { reason: 'Draw the profile in the sketch first.' };
    }
    made = Cutout.tools(regions, plane.normal, Cutout.sheetsOf(stock, scene), request.extent, request.through);
    for (const cut of made.cuts) {
      solids.push(...CutoutOps.removed(cut.solid, cut.tools));
    }
    return { solids, scratch: [], kind: 'remove', derived: { tilted: made.tilted } };
  } catch (err) {
    for (const solid of solids) solid.dispose();
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  } finally {
    for (const tool of made?.cuts.flatMap(cut => cut.tools) ?? []) tool.dispose();
    for (const region of regions) region.dispose();
  }
}

/**
 * A contour flange's preview: the section folded from the profile, swept
 * along the sketch plane's normal by the rules of the part (or the
 * thickness the dialog asks for while it states none), or along the picked
 * edges with their corners as the build cuts them. The trims and relief
 * holes cut from the wall are the build's alone.
 */
function buildContourFlangeGhost(scene: Scene, request: ContourFlangeGhostRequest): GhostBuild {
  const profile = findProfile(scene, request.profile);
  const sketch = Tab.sketchOf(profile as unknown as SceneObject | null);
  if (!profile || !sketch) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = profile.getPlane();
  if (!plane) {
    return { reason: 'The profile has no plane.' };
  }
  const geometries = profileEdges(profile);
  const scratch: Shape[] = [];
  try {
    if (request.edges.length === 0) {
      const part = SheetMetalPart.partOf(sketch);
      const stated = allObjects(scene).filter((object): object is SheetMetalRules =>
        object instanceof SheetMetalRules && SheetMetalPart.partOf(object) === part && object.getResolved() !== null);
      const rules = stated.length > 0 ? stated[stated.length - 1].getResolved()! : null;
      const thickness = rules ? rules.thickness : request.thickness;
      if (thickness === null || !(thickness > 0)) {
        return { reason: 'contourFlange() needs sheet metal rules.', surface: true };
      }
      const distance = request.distance;
      if (distance === null) {
        return { reason: 'contourFlange() needs a distance.', surface: true };
      }
      let distances: [number, number];
      if (request.distance2 !== null) {
        distances = [distance, request.distance2];
      } else {
        distances = request.symmetric ? [distance / 2, distance / 2] : [distance, 0];
      }
      if (!(distances[0] >= 0) || !(distances[1] >= 0) || !(distances[0] + distances[1] > 0)) {
        return { reason: 'contourFlange: the distance must be greater than 0.', surface: true };
      }
      const pieces = ContourProfile.read(geometries);
      // A part with no rules yet gets the rules' default radius: the thickness.
      const section = ContourFlange.baseSection(pieces, plane, request.side ?? 'left', distances, {
        thickness,
        radius: request.radius ?? rules?.radius ?? thickness,
        unit: scene.unit,
      });
      const built = EdgeWallOps.build({ frame: section.frame, thickness, start: 0, runs: section.runs, range: section.range });
      scratch.push(built.nearEnd, built.farEnd, ...built.sides, ...built.runs.flatMap(run => [run.upper, run.lower]));
      return { solids: [built.solid], scratch };
    }
    const read = ghostEdgeReads(scene, request.edges, false, ContourFlange.NAMES, scratch);
    if ('reason' in read) {
      for (const shape of scratch) shape.dispose();
      return read;
    }
    const { solid, model, reads, readOf } = read;
    const plan = ContourFlange.planAlong(model, reads, { edges: geometries, plane }, {
      radius: request.radius ?? model.rules.radius,
      placement: request.inset
        ? { inset: request.inset }
        : {
          width: request.width ?? undefined,
          offset: request.width !== null && request.offset !== null ? request.offset : undefined,
          from: request.offsetFrom,
        },
      gap: request.gap ?? model.rules.gap,
      miter: request.miter,
      cornerRelief: request.cornerRelief ?? model.rules.cornerRelief,
    }, scene.unit);
    const walls = Flange.previewWalls(plan, solid, model.thickness, ContourFlange.NAMES);
    for (const wall of walls) {
      scratch.push(wall.farEnd, ...wall.nearEnd, ...wall.rim, ...wall.runs.flatMap(run => [run.upper, run.lower]));
    }
    return { solids: walls.map(wall => wall.solid), scratch, derived: edgeFramesDerived(plan, readOf) };
  } catch (err) {
    for (const shape of scratch) shape.dispose();
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

/**
 * A lofted flange's preview: the build's own layout and solid, by the rules
 * of the part the first sketch is in (or the thickness the dialog asks for
 * while it states none, with the rules' defaults).
 */
function buildLoftedFlangeGhost(scene: Scene, request: LoftedFlangeGhostRequest): GhostBuild {
  const first = findProfile(scene, request.profile);
  const second = findProfile(scene, request.second);
  const sketch = Tab.sketchOf(first as unknown as SceneObject | null);
  if (!first || !second || !sketch || !Tab.sketchOf(second as unknown as SceneObject | null)) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const planes = [first.getPlane(), second.getPlane()];
  if (!planes[0] || !planes[1]) {
    return { reason: 'A profile has no plane.' };
  }
  const part = SheetMetalPart.partOf(sketch);
  const stated = allObjects(scene).filter((object): object is SheetMetalRules =>
    object instanceof SheetMetalRules && SheetMetalPart.partOf(object) === part && object.getResolved() !== null);
  const rules = stated.length > 0 ? stated[stated.length - 1].getResolved()! : null;
  const thickness = rules ? rules.thickness : request.thickness;
  if (thickness === null || !(thickness > 0)) {
    return { reason: 'loftedFlange() needs sheet metal rules.', surface: true };
  }
  try {
    // A part with no rules yet gets the rules' defaults: a radius of the thickness, the default gap.
    const laid = LoftedFlange.layoutOf(
      { edges: profileEdges(first), plane: planes[0] },
      { edges: profileEdges(second), plane: planes[1] },
      {
        facets: request.facets,
        tolerance: request.tolerance ?? LoftedFlange.defaultTolerance(scene.unit),
        rolled: request.rolled,
        side: request.side ?? 'outside',
        rip: request.rip ? new Point(request.rip[0], request.rip[1], request.rip[2]) : null,
      },
      { thickness, radius: rules?.radius ?? thickness, gap: rules?.gap ?? convertLength(SheetMetalRules.DEFAULT_GAP_MM, 'mm', scene.unit) },
      scene.unit,
    );
    const built = LoftSkin.build(laid, laid.shapes ?? undefined);
    const rip = laid.layout.rip;
    const at = rip ? laid.frame.origin.add(laid.frame.x.multiply(rip.x)).add(laid.frame.y.multiply(rip.y)) : null;
    return {
      solids: [built.solid],
      scratch: [],
      derived: {
        ...(at ? { ripX: at.x, ripY: at.y, ripZ: at.z } : {}),
        ...(laid.layout.warnings.length > 0 ? { warning: laid.layout.warnings[0] } : {}),
      },
    };
  } catch (err) {
    if (err instanceof BuildError) {
      return { reason: err.diagnostic, surface: true };
    }
    throw err;
  }
}

function buildRibGhost(scene: Scene, request: RibGhostRequest): GhostBuild {
  const spine = findProfile(scene, request.spine);
  if (!spine) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = spine.getPlane();
  if (!plane) {
    return { reason: 'The spine has no plane.' };
  }

  // The solids the rib conforms to, as the build will see them — and in edit
  // mode, where the scene holds the applied rib fused into the very solids
  // the scope names, as of just before it (see ghostStockSolids).
  const scopeShapes = ghostStockSolids(scene, request.scope, request.exclude);
  if ('reason' in scopeShapes) {
    return scopeShapes;
  }
  if (scopeShapes.length === 0) {
    return { reason: 'The rib has no solids to conform to.' };
  }

  const geometries = profileEdges(spine);
  // A spine that forks is the build's refusal, said in the dialog.
  const built = sayingRefusal(() => buildRibGhostSolids(
    { getGeometries: () => geometries, getPlane: () => plane },
    scopeShapes,
    {
      thickness: request.thickness,
      parallel: request.parallel,
      extend: request.extend,
      draft: request.draft,
    },
  ));
  return 'reason' in built ? built : built.answer;
}

/**
 * The sweep branch: one profile, plus a spine the path slot names. Resolving
 * that spine builds shapes — the wire itself, and edge wrappers off the picked
 * solids — so, as with the loft, the scratch is opened here and handed on to
 * the caller, or freed on the spot when the answer is a refusal.
 */
function buildSweepGhost(scene: Scene, request: SweepGhostRequest): GhostBuild {
  if ('kind' in request.profile) {
    // Edges are a surface's profile: a solid has no face to sweep from them.
    return { reason: UnfillableProfile.noFace('sweep', false).diagnostic, surface: true };
  }
  const profile = findProfile(scene, request.profile);
  if (!profile) {
    return { reason: 'That sketch is not in the rendered scene.' };
  }
  const plane = profile.getPlane();
  if (!plane) {
    return { reason: 'The profile has no plane.' };
  }

  const scratch: Shape[] = [];
  let solids: Shape[] | null = null;
  try {
    const resolved = sayingRefusal(() => resolveGhostPath(scene, request.path, scratch));
    if ('reason' in resolved) {
      return resolved;
    }
    const path = resolved.answer;
    if (!path) {
      return { reason: 'That path is not in the rendered scene.' };
    }
    const geometries = profileEdges(profile);
    const picked = pickedRegionFaces(profile, plane, request.regions);
    if (picked) {
      scratch.push(...picked.faces, ...picked.scratch);
    }
    const built = buildSweepGhostSolids(
      { getGeometries: () => geometries, getPlane: () => plane },
      {
        op: request.op,
        thin: request.thin,
        path,
        extendStart: request.extendStart ?? null,
        extendEnd: request.extendEnd ?? null,
        faces: picked?.faces,
      },
    );
    scratch.push(...built.scratch);
    if (built.refusal) {
      return { reason: built.refusal, surface: true };
    }
    solids = built.solids;
    return { solids, scratch };
  } finally {
    // Set only on the one path that hands the scratch on; a refusal or a
    // throw leaves it null and frees everything resolved so far.
    if (!solids) {
      for (const shape of scratch) {
        shape.dispose();
      }
    }
  }
}

/**
 * The sweep's preview in surface mode: the profile read as the build reads
 * it — a statement's curves, or the picked edges — and carried along the
 * path, extended as the dialog says, by the call the build makes
 * (`SweepSurface`). A profile or a path naming what the scene no longer
 * holds shows nothing, and so do path picks that do not join into one chain
 * yet; what the build refuses — an option a surface cannot carry, a profile
 * with no curve or one that forks, a path that forks or has a sharp corner —
 * is said, since changing a pick or an option is what the user can do about
 * it.
 */
function buildSweepSurfaceGhost(
  scene: Scene,
  request: SweepGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedSheets(meshConfig, scratch => {
    SweepSurface.refuseSolidValues({
      thin: request.thin !== null,
      region: request.regions !== undefined,
    });
    const path = resolveGhostPath(scene, request.path, scratch);
    if (!path) {
      return null;
    }
    const spine = extendedSpine({ path, extendStart: request.extendStart, extendEnd: request.extendEnd }, scratch);
    return surfaceProfileSheets(scene, request.profile, scratch, read => SweepSurface.of(read, spine));
  });
}

/**
 * The spine a ghost sweep runs along, chained as `Sweep.spineWire` chains
 * it (`CurveOperand`): every edge the slot names, joined into one wire. A named source reads back the edges the edited sweep
 * has already consumed, for the same reason {@link profileEdges} does; picked
 * edges are wrapped fresh off the shapes they were picked on. Null means the
 * scene no longer holds what the slot names, or that the picks don't join
 * into one chain, which mid-composition is ordinary: the apply would refuse
 * it too, so the dialog just shows no ghost. Picks that fork are thrown as
 * the build's own refusal (`CurveOperand.chain`), for the dialog to say.
 */
function resolveGhostPath(scene: Scene, ref: GhostPathRef, scratch: Shape[]): Wire | null {
  const edges: Edge[] = [];
  if (ref.kind === 'wire') {
    const source = findWireSource(scene, ref);
    if (!source) {
      return null;
    }
    edges.push(...wireSourceEdges(source));
  } else {
    const picked = resolvePickedEdges(scene, ref.entities, scratch);
    if (!picked) {
      return null;
    }
    edges.push(...picked);
  }
  if (edges.length === 0) {
    return null;
  }
  const wires = CurveOperand.chain(edges, 'sweep path');
  scratch.push(...wires);
  return wires.length === 1 ? wires[0] : null;
}

/**
 * What `resolve` answers, or — when it refuses as the build would (a
 * `BuildError`: a path, a guide or a spine that forks) — the refusal for
 * the dialog to say, since changing the pick is what the user can do about
 * it.
 */
function sayingRefusal<T>(resolve: () => T): { answer: T } | { reason: string; surface: true } {
  try {
    return { answer: resolve() };
  } catch (error) {
    if (error instanceof BuildError) {
      return { reason: error.diagnostic, surface: true };
    }
    throw error;
  }
}

/**
 * The loft branch: resolve every section and rail the dialog's chips name,
 * then skin through them. Unlike the single-profile features, resolution
 * itself builds shapes — face wrappers off the picked solids, wires off the
 * guides — so the scratch is opened here and handed on to the caller, or
 * freed on the spot when the answer is a refusal.
 */
function buildLoftGhost(scene: Scene, request: LoftGhostRequest): GhostBuild {
  if (request.profiles.some(ref => ref.kind === 'edges')) {
    // Edges are a surface's profile: a solid has no face to loft from them.
    return { reason: UnfillableProfile.noFace(LoftSurface.NAME).diagnostic, surface: true };
  }
  const scratch: Shape[] = [];
  let solids: Shape[] | null = null;
  try {
    const profiles = resolveSections(scene, request.profiles, scratch);
    if (!profiles) {
      return { reason: 'That profile is not in the rendered scene.', surface: !!request.connections?.length };
    }
    const resolved = sayingRefusal(() => resolveGuideWires(scene, request.guides, scratch));
    if ('reason' in resolved) {
      return resolved;
    }
    const guides = resolved.answer;
    if (!guides) {
      return { reason: 'That guide is not in the rendered scene.' };
    }
    const built = buildLoftGhostSolids(profiles, loftGhostOptions(request, guides));
    scratch.push(...built.scratch);
    if (built.refusal) {
      return { reason: built.refusal, surface: true };
    }
    solids = built.solids;
    return { solids, scratch, matchLines: solid => solid instanceof Solid
      ? loftMatchLines(solid, profiles[0], profiles[profiles.length - 1]) : [] };
  } catch (error) {
    if (request.connections?.length) {
      return { reason: error instanceof Error ? error.message : String(error), surface: true };
    }
    throw error;
  } finally {
    // Set only on the one path that hands the scratch on; a refusal or a
    // throw leaves it null and frees everything resolved so far.
    if (!solids) {
      for (const shape of scratch) {
        shape.dispose();
      }
    }
  }
}

/**
 * The loft's preview in surface mode: each section read as the build reads
 * a profile — a statement's curves, or the picked edges — and skinned with
 * the dialog's guides, connections and conditions by the call the build
 * makes (`LoftSurface`). A section or a guide naming what the scene no
 * longer holds shows nothing, and so does a dialog still short of two
 * profiles; what the build refuses — an option a surface cannot carry, a
 * face as a profile, a profile that is no one curve, open and closed
 * profiles mixed, a guide or a connection with open profiles — is said,
 * since changing a pick or an option is what the user can do about it.
 */
function buildLoftSurfaceGhost(
  scene: Scene,
  request: LoftGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedSheets(meshConfig, scratch => {
    LoftSurface.refuseSolidValues({ thin: request.thin !== null });
    const profiles = resolveSurfaceSections(scene, request.profiles, scratch);
    if (!profiles) {
      return null;
    }
    const guides = resolveGuideWires(scene, request.guides, scratch);
    return guides ? buildLoftGhostSurfaces(profiles, loftGhostOptions(request, guides)) : null;
  });
}

/** The dialog's loft values with its rails resolved, as the ghost builders take them. */
function loftGhostOptions(request: LoftGhostRequest, guides: Wire[]): LoftGhostOptions {
  return {
    op: request.op,
    thin: request.thin,
    guides,
    connections: request.connections?.map(connection => connection.map(point => new Point(...point))),
    startCondition: toEndCondition(request.startCondition),
    endCondition: toEndCondition(request.endCondition),
  };
}

/**
 * The loft's sections in surface mode, in argument order, each one profile
 * read as curves: a statement's, or the picked edges (whose wrappers join
 * `scratch`). Faces are refused as the build refuses them. Null if any
 * names what the scene no longer holds.
 */
function resolveSurfaceSections(scene: Scene, refs: GhostSectionRef[], scratch: Shape[]): SurfaceProfile[] | null {
  const profiles: SurfaceProfile[] = [];
  for (const [k, ref] of refs.entries()) {
    if (ref.kind === 'faces') {
      throw SurfaceMode.faceProfileRefusal(LoftSurface.NAME, k);
    }
    if (ref.kind === 'sketch') {
      const source = curveRowHolder(scene, ref);
      if (!source) {
        return null;
      }
      profiles.push({ sources: [source] });
      continue;
    }
    const picked = resolvePickedEdges(scene, ref.entities, scratch);
    if (!picked) {
      return null;
    }
    profiles.push({ sources: [], picked });
  }
  return profiles;
}

/** The loft's sections, in argument order — null if any is no longer there. Picked edges are refused before. */
function resolveSections(
  scene: Scene,
  refs: GhostSectionRef[],
  scratch: Shape[],
): LoftGhostProfile[] | null {
  const profiles: LoftGhostProfile[] = [];
  for (const ref of refs) {
    if (ref.kind === 'edges') {
      return null;
    }
    if (ref.kind === 'sketch') {
      const profile = findProfile(scene, ref);
      const plane = profile?.getPlane();
      if (!profile || !plane) {
        return null;
      }
      profiles.push({ kind: 'sketch', geometries: profileEdges(profile), plane });
      continue;
    }
    const faces: Face[] = [];
    for (const entity of ref.entities) {
      const face = resolvePickedFace(scene, entity, scratch);
      if (!face) {
        return null;
      }
      faces.push(face);
    }
    if (faces.length === 0) {
      return null;
    }
    profiles.push({ kind: 'faces', faces });
  }
  return profiles;
}

/**
 * The face a viewport pick names, as a fresh wrapper over the scene solid's
 * geometry. Every face of that solid is wrapped to reach the indexed one — the
 * mesh-order universe picks address — so all of them join the scratch; the
 * solid itself is untouched.
 */
function resolvePickedFace(
  scene: Scene,
  ref: { shapeId: string; index: number },
  scratch: Shape[],
): Face | null {
  return GhostScene.pickedFace(scene, ref, scratch);
}

/**
 * The rails, as the wires `loft.guides()` would build from each statement's
 * edges (`CurveOperand.wires`). One guide argument can
 * carry several separate curves, and each connected chain counts as its own
 * rail — the kernel refuses more than two, and so does the ghost builder.
 * A rail that forks is thrown as the build's own refusal, naming the guide.
 */
function resolveGuideWires(
  scene: Scene,
  refs: { filePath: string; line: number }[],
  scratch: Shape[],
): Wire[] | null {
  const wires: Wire[] = [];
  for (const [i, ref] of refs.entries()) {
    const source = findWireSource(scene, ref);
    if (!source) {
      return null;
    }
    const edges = wireSourceEdges(source);
    if (edges.length === 0) {
      return null;
    }
    const connected = CurveOperand.chain(edges, `loft guide ${i + 1}`);
    scratch.push(...connected);
    wires.push(...connected);
  }
  return wires;
}

/** The dialog's condition wording, in the kernel's. */
function toEndCondition(condition: GhostLoftCondition | null): LoftEndCondition | null {
  return condition ? { kind: condition.type, magnitude: condition.magnitude } : null;
}

/**
 * The helix branch: read the source slot down to the frame the coil is built
 * in, then build the curve. Resolution wraps subshapes of the picked solid, so
 * — as with the loft — the scratch is opened here and handed on, or freed on
 * the spot when the answer is a refusal.
 */
function buildHelixGhost(scene: Scene, request: HelixGhostRequest): GhostBuild {
  const scratch: Shape[] = [];
  let wires: Shape[] | null = null;
  try {
    const source = resolveHelixGhostSource(scene, request.source, scratch);
    if (!source) {
      return { reason: 'That helix source is not in the rendered scene.' };
    }
    const built = buildHelixGhostWires(source, {
      radius: orUndefined(request.radius),
      endRadius: orUndefined(request.endRadius),
      pitch: orUndefined(request.pitch),
      turns: orUndefined(request.turns),
      height: orUndefined(request.height),
      startOffset: orUndefined(request.startOffset),
      endOffset: orUndefined(request.endOffset),
    });
    scratch.push(...built.scratch);
    wires = built.wires;
    return { solids: wires, scratch };
  } finally {
    // Set only on the path that hands the scratch on; a refusal or a throw
    // leaves it null and frees everything resolved so far.
    if (!wires) {
      for (const shape of scratch) {
        shape.dispose();
      }
    }
  }
}

/**
 * The frame a ghost helix coils in. The axis forms resolve exactly as the
 * revolve's do — including a picked edge, which the helix dialog writes as
 * `axis(<edge>)`. A picked face and a bare edge source are read the way
 * `Helix.build` reads them, through the shared resolvers, so a cylinder's own
 * radius and V-extent still stand in for the fields the dialog leaves empty.
 * Null means the scene no longer holds what the slot names.
 */
function resolveHelixGhostSource(
  scene: Scene,
  ref: GhostHelixSourceRef,
  scratch: Shape[],
): HelixSourceKind | null {
  if (ref.kind === 'standard') {
    return { kind: 'axis', axis: toAxis(ref.axis) };
  }
  if (ref.kind === 'axis' || ref.kind === 'connector') {
    const axis = resolveGhostAxis(scene, ref);
    return axis ? { kind: 'axis', axis } : null;
  }
  if (ref.kind === 'face') {
    const face = resolvePickedFace(scene, ref, scratch);
    if (!face) {
      return null;
    }
    // A face that is neither cylindrical nor conical refuses — the apply would
    // refuse too, so the dialog shows nothing rather than a curve it can't get.
    try {
      return resolveHelixFaceSource(face);
    } catch {
      return null;
    }
  }
  const edge = resolvePickedEdge(scene, ref, scratch);
  if (!edge) {
    return null;
  }
  try {
    return ref.kind === 'axis-edge'
      ? { kind: 'axis', axis: EdgeOps.edgeToAxis(edge) }
      : resolveHelixEdgeSource(edge);
  } catch {
    // Not a straight edge (the axis form), or neither line nor circle.
    return null;
  }
}

/**
 * The intersection curve's preview: both rows resolved to faces (or, alone
 * on the second row, a plane), then the curve the feature would build, as
 * lines. A row naming what the scene no longer holds shows nothing; a
 * refusal of the build — the picks do not cross, a face is in both rows —
 * is said, since changing a pick is what the user can do about it.
 */
function buildIntersectionCurveGhost(
  scene: Scene,
  request: IntersectionCurveGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedCurves(meshConfig, scratch => {
    const first = resolveIntersectionSide(scene, request.first, 'first', scratch);
    const second = resolveIntersectionSide(scene, request.second, 'second', scratch);
    return first && second ? buildIntersectionWires(first as IntersectionFaces, second) : null;
  });
}

/**
 * One row of the intersection dialog as the build reads its argument: a
 * statement as the faces `FaceOperand` reads off it, a picked face as that
 * face, in pick order. The second row may instead be one `plane()`
 * statement. Null when a pick names nothing the scene holds, or is not a
 * face (an edge, a plane where none is taken).
 */
function resolveIntersectionSide(
  scene: Scene,
  refs: GhostOperandRef[],
  side: 'first' | 'second',
  scratch: Shape[],
): IntersectionSide | null {
  if (refs.length === 0) {
    return null;
  }
  const only = refs[0];
  if (side === 'second' && refs.length === 1 && only.kind === 'statement') {
    const plane = findByLocation(scene, only, obj => obj instanceof PlaneObjectBase);
    if (plane) {
      return (plane as PlaneObjectBase).getPlane();
    }
  }
  return resolveFaceRow(scene, refs, `intersect: the ${side} selection`, scratch);
}

/**
 * A row of faces as the build reads its argument: a statement as the faces
 * `FaceOperand` reads off it, a picked face as that face, in pick order.
 * Null when a pick names nothing the scene holds, or is not a face. `label`
 * names the argument in the tool's refusals.
 */
function resolveFaceRow(
  scene: Scene,
  refs: GhostOperandRef[],
  label: string,
  scratch: Shape[],
): IntersectionFaces | null {
  if (refs.length === 0) {
    return null;
  }
  const scope = allObjects(scene);
  const held: HeldFace[] = [];
  for (const ref of refs) {
    if (ref.kind === 'statement') {
      const holder = findByLocation(scene, ref, obj => !obj.isContainer() && !(obj instanceof PlaneObjectBase)
        && obj.getShapes().some(shape => shape.isBody() || shape.isFace()));
      if (!holder) {
        return null;
      }
      held.push(...FaceOperand.faces(holder, scope, label));
    } else if (ref.kind === 'face') {
      const face = resolvePickedFace(scene, ref, scratch);
      if (!face) {
        return null;
      }
      held.push({ face, body: null, holder: null });
    } else {
      return null;
    }
  }
  return intersectionFaces(held, label);
}

/**
 * The projected curve's preview: the source row resolved to its curves, the
 * target row to its faces, the direction to the line it stands for (or, left
 * out, the normal of the plane the source lies in), then the curves the
 * feature would build, as lines. A row naming what the scene no longer holds
 * shows nothing; a refusal of the build — the projection misses, the source
 * has no natural direction, a curved edge given as the direction — is said,
 * since changing a pick or an option is what the user can do about it.
 */
function buildProjectedCurveGhost(
  scene: Scene,
  request: ProjectedCurveGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedCurves(meshConfig, scratch => {
    if (request.mode === 'normal' && request.direction) {
      throw new BuildError(`project: .direction() is for mode 'direction'.`);
    }
    const source = resolveCurveRow(scene, request.source, 'project: the source', scratch);
    const target = resolveFaceRow(scene, request.target, 'project: the target', scratch);
    const direction = request.mode === 'direction' && request.direction
      ? resolveGhostDirection(scene, request.direction, scratch)
      : null;
    if (!source || !target || (request.mode === 'direction' && request.direction && !direction)) {
      return null;
    }
    const along = request.mode === 'normal' ? null : direction ?? naturalDirection(source.planes, source.edges);
    const sources = CurveOperand.chain(source.edges, 'project: the source');
    scratch.push(...sources);
    return buildProjectedWires(sources, target, { mode: request.mode, direction: along, keep: request.keep });
  });
}

/**
 * The offset curve's preview: the edges row resolved to its curves, the on
 * row to its faces, then the curve the feature would build, as lines. A row
 * naming what the scene no longer holds shows nothing; a refusal of the
 * build — a zero distance, edges off the faces, a curve that leaves the
 * faces or folds — is said, since changing a pick or the distance is what
 * the user can do about it.
 */
function buildOffsetCurveGhost(
  scene: Scene,
  request: OffsetCurveGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedCurves(meshConfig, scratch => {
    const source = resolveCurveRow(scene, request.edges, 'offset: the source', scratch);
    const support = resolveFaceRow(scene, request.on, 'offset: { on }', scratch);
    if (!source || !support) {
      return null;
    }
    const sources = CurveOperand.chain(source.edges, 'offset: the source');
    scratch.push(...sources);
    return buildOffsetCurveWires(sources, support, request.distance);
  });
}

/**
 * The bridge's preview: each end read as the build reads it, then the curve
 * the feature would build, as lines. An end naming what the scene no longer
 * holds shows nothing; a refusal — a magnitude not above zero, two ends at
 * one point — is said, since changing a pick or a number is what the user
 * can do about it.
 */
function buildBridgeGhost(
  scene: Scene,
  request: BridgeGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedCurves(meshConfig, scratch => {
    Bridge.checkMagnitudes(request.startMagnitude, request.endMagnitude);
    const from = resolveBridgeEnd(scene, request.from, scratch);
    const to = resolveBridgeEnd(scene, request.to, scratch);
    if (!from || !to) {
      return null;
    }
    return [Bridge.wireBetween(from, to, request)];
  });
}

/**
 * The composite curve's preview: each pick read as the build reads a part,
 * in pick order, then the joined curve the feature would build, as lines.
 * A pick naming what the scene no longer holds shows nothing; a refusal of
 * the build — the pieces fork, a pick is a face or a solid — is said, since
 * changing a pick is what the user can do about it.
 */
function buildCompositeCurveGhost(
  scene: Scene,
  request: CompositeCurveGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedCurves(meshConfig, scratch => {
    const pieces = resolveCurvePieces(scene, request.parts, CompositeCurve.TOOL, scratch);
    return pieces ? CurveOperand.chainAsGiven(pieces, CompositeCurve.TOOL) : null;
  });
}

/**
 * The thicken's preview: the surfaces row read as the build reads its
 * argument, then the solids the feature would build, in the operation's
 * colour. A pick naming what the scene no longer holds shows nothing; a
 * refusal of the build is said, since changing the thickness, its side or a
 * pick is what the user can do about it. Solids an addition would refuse to
 * join — surfaces meeting at a sharp edge, thickened away from it, that
 * only touch along it — are drawn all the same, marked `approximate` with
 * that refusal. That is read from their fuse with every solid of the scene,
 * which joins them wherever the build's narrower `.scope(…)` would: what is
 * refused here, the build refuses too.
 */
function buildThickenGhost(
  scene: Scene,
  request: ThickenGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  const kind = request.op === 'remove' ? 'remove' : 'add';
  let refusal: BuildError | null = null;
  const ghost = ghostOfPicked(
    meshConfig,
    scratch => {
      const sheets = resolveFaceRowSheets(scene, request.surfaces, Thicken.TOOL, request.exclude, scratch, (groups, made) =>
        Thicken.sheetsOf(groups).map(({ sheet, holder }) => {
          if (holder === null) {
            made.push(sheet);
          }
          return sheet;
        }));
      if (!sheets) {
        return null;
      }
      const solids = Thicken.thickenAll(sheets, request.thickness, request.symmetric).map(result => result.solid);
      if (request.op === 'add') {
        const stock = ghostStockSolids(scene, [], request.exclude);
        try {
          refusal = Thicken.refusalOfAdding(Array.isArray(stock) ? stock : [], solids, request.thickness);
        } catch {
          // A fuse the preview cannot run says nothing: the build answers for it.
        }
      }
      return solids;
    },
    (solids, config, scratch) => meshGhostBodies({ solids, scratch, kind }, config),
  );
  return refusal && ghost.ok ? { ...ghost, approximate: (refusal as BuildError).diagnostic } : ghost;
}

/**
 * The offset surface's preview: the faces row read as the build reads its
 * argument, then the surfaces the feature would build. A pick naming what
 * the scene no longer holds shows nothing; a refusal of the build is said,
 * since changing the distance, its side or a pick is what the user can do
 * about it.
 */
function buildOffsetSurfaceGhost(
  scene: Scene,
  request: OffsetSurfaceGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  return ghostOfPickedSheets(meshConfig, scratch => {
    const sheets = resolveFaceRowSheets(scene, request.faces, OffsetSurface.TOOL, request.exclude, scratch, (groups, made) => {
      const wrappers = OffsetSurface.sheetsOf(groups);
      made.push(...wrappers);
      return wrappers;
    });
    return sheets ? OffsetSurface.offsetAll(sheets, request.distance) : null;
  });
}

/**
 * The fill's preview: the boundary read piece by piece as the build reads
 * it, the faces beside it found among the bodies in scope as of just
 * before the statement `exclude` names, the adjacent faces and the guides
 * read off their rows, then the surface the feature would build, with the
 * warnings its row would carry. A pick naming what the scene no longer
 * holds shows nothing; a refusal of the build is said, since changing a
 * pick or the continuity is what the user can do about it. A boundary the
 * picks leave open is closed for the preview alone
 * (`CurveOperand.loopOrStandIn`): the surface over that stand-in comes back
 * marked `approximate` with the build's refusal, and a stand-in nothing
 * fits is that refusal. A closed boundary along the rim of surfaces is
 * sewn into them as the build sews it (`Fill.refusalOfJoining`), unless the
 * request keeps it apart: the surface is drawn alone either way, marked
 * `approximate` with the refusal of a join the build would refuse.
 */
function buildFillGhost(
  scene: Scene,
  request: FillGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  let warnings: string[] = [];
  let open: BuildError | null = null;
  let unjoined: BuildError | null = null;
  const ghost = ghostOfPickedSheets(meshConfig, scratch => {
    const pieces = resolveCurvePieces(scene, request.boundary, Fill.TOOL, scratch);
    const guides = resolveFillGuides(scene, request.guides, scratch);
    const row = resolveFaceRowPicks(scene, request.adjacent, scratch);
    if (!pieces || !guides || !row) {
      return null;
    }
    const scope = allObjects(scene);
    const before = readBefore(builtFrom(scene, request.exclude));
    const adjacent = [
      ...row.holders.flatMap(holder => Fill.listed(holder, FaceOperand.faces(holder, scope, Fill.ADJACENT, before).map(held => held.face))),
      ...row.picked.map(face => [face]),
    ];
    const boundary = CurveOperand.loopOrStandIn(pieces, Fill.TOOL, scratch);
    open = boundary.open;
    const held = FaceOperand.bodiesIn(scope, before);
    const input = {
      loop: boundary.loop,
      continuity: request.continuity,
      bodies: held.map(({ body }) => body as BodyShape),
      adjacent: adjacent.length > 0 ? adjacent : null,
      ...guides,
    };
    if (!open) {
      const outcome = Fill.sheetOf(input);
      warnings = outcome.warnings;
      try {
        unjoined = request.operation === 'new' ? null : Fill.refusalOfJoining(outcome, boundary.loop, held);
      } catch (error) {
        outcome.sheet.dispose();
        throw error;
      }
      return [outcome.sheet];
    }
    try {
      // What a stand-in misses is no news: its warnings are left out.
      return [Fill.sheetOf(input).sheet];
    } catch {
      throw open;
    }
  });
  if (!ghost.ok) {
    return ghost;
  }
  const refusal = open ?? unjoined;
  return {
    ...ghost,
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(refusal ? { approximate: (refusal as BuildError).diagnostic } : {}),
  };
}

/**
 * The delete face's preview: the faces row read by body as the build reads
 * it, as of just before the statement `exclude` names, then what the build
 * would make of it ({@link buildDeleteFaceGhostParts}). A pick naming what
 * the scene no longer holds shows nothing; a refusal of how the row reads —
 * an edge among the faces — is said.
 */
function buildDeleteFaceGhost(
  scene: Scene,
  request: DeleteFaceGhostRequest,
  meshConfig: MeshSettings,
): FeatureGhostResult {
  if (request.faces.length === 0) {
    return { ok: true, solids: [] };
  }
  const scratch: Shape[] = [];
  try {
    const groups = resolveDeleteFaceGroups(scene, request, scratch);
    if (!groups) {
      return { ok: false, reason: 'Those picks are not in the rendered scene.' };
    }
    const parts = buildDeleteFaceGhostParts(groups, request.mode);
    scratch.push(...parts.scratch);
    const builder = new MeshBuilder(meshConfig);
    const solids: GhostSolid[] = [];
    const patch = (face: Face, kind: 'remove' | 'surface') => {
      const meshes = renderFacePatch(face, builder.resolveConfig(face));
      if (meshes.length > 0) {
        solids.push({ meshes, kind });
      }
    };
    parts.removed.forEach(face => patch(face, 'remove'));
    parts.caps.forEach(face => patch(face, 'surface'));
    for (const edge of parts.rim) {
      const meshes = builder.build(edge);
      if (meshes) {
        solids.push({ meshes, kind: 'wire' });
      }
    }
    return { ok: true, solids, ...(parts.refusal ? { approximate: parts.refusal.diagnostic } : {}) };
  } catch (error) {
    return error instanceof BuildError
      ? { ok: false, reason: error.diagnostic, surface: true }
      : { ok: false, reason: describeError(error) };
  } finally {
    scratch.forEach(shape => shape.dispose());
  }
}

/**
 * The faces row of the delete face dialog grouped by the body owning each,
 * as the build groups its argument: a statement's faces read by
 * `FaceOperand.byBody` as of just before the statement `exclude` names, a
 * picked face matched to the body in scope that has it. A face picked
 * twice counts once. Null when a pick names nothing the scene holds.
 */
function resolveDeleteFaceGroups(scene: Scene, request: DeleteFaceGhostRequest, scratch: Shape[]): DeleteFaceGroup[] | null {
  const row = resolveFaceRowPicks(scene, request.faces, scratch);
  if (!row) {
    return null;
  }
  const scope = allObjects(scene);
  const before = readBefore(builtFrom(scene, request.exclude));
  const groups: DeleteFaceGroup[] = row.holders.length > 0
    ? FaceOperand.byBody(row.holders, scope, DeleteFace.TOOL, before).map(({ body, holder, faces }) => ({ body, holder, faces }))
    : [];
  const bodies = FaceOperand.bodiesIn(scope, before);
  for (const face of row.picked) {
    const owner = bodies.find(({ body }) => (body as BodyShape).hasFace(face.getShape() as TopoDS_Face));
    if (!owner) {
      return null;
    }
    let group = groups.find(entry => entry.body === owner.body);
    if (!group) {
      group = { body: owner.body as BodyShape, holder: owner.holder, faces: [] };
      groups.push(group);
    }
    if (!group.faces.some(known => known.getShape().IsSame(face.getShape()))) {
      group.faces.push(face);
    }
  }
  return groups;
}

/**
 * The guides row of the fill dialog, each pick as the build reads that
 * guide (`Fill.readGuide`): a statement's point or curves, a picked edge
 * as that edge, a picked vertex as the point it lies at. A picked face is
 * the build's own refusal of a face among curves. Null when a pick names
 * nothing the scene holds.
 */
function resolveFillGuides(scene: Scene, refs: GhostGuideRef[], scratch: Shape[]): FillGuides | null {
  const read: FillGuides = { guidePoints: [], guideCurves: [] };
  for (const [i, ref] of refs.entries()) {
    if (ref.kind === 'statement') {
      const holder = curveRowHolder(scene, ref)
        ?? findByLocation(scene, ref, obj => !obj.isContainer() && obj.getShapes().length > 0);
      if (!holder) {
        return null;
      }
      Fill.readGuide(holder, i, read);
    } else if (ref.kind === 'edge') {
      const edge = resolvePickedEdge(scene, ref, scratch);
      if (!edge) {
        return null;
      }
      read.guideCurves.push(edge);
    } else if (ref.kind === 'vertex') {
      const point = GhostScene.pickedVertexPoint(scene, ref);
      if (!point) {
        return null;
      }
      read.guidePoints.push(point);
    } else {
      throw CurveOperand.faceRefusal(Fill.guideLabel(i));
    }
  }
  return read;
}

/**
 * A row of faces as its picks name them, for a tool that reads the row
 * against the scene as of an earlier point: the objects its statement
 * picks stand for — whatever at that call site holds faces or bodies, or
 * held them before a later feature took them — and the faces picked one by
 * one. Null when a pick names nothing the scene holds, or is no face.
 */
function resolveFaceRowPicks(
  scene: Scene,
  refs: GhostOperandRef[],
  scratch: Shape[],
): { holders: SceneObject[]; picked: Face[] } | null {
  const holders: SceneObject[] = [];
  const picked: Face[] = [];
  for (const ref of refs) {
    if (ref.kind === 'statement') {
      const holder = findByLocation(scene, ref, obj => !obj.isContainer() && !(obj instanceof PlaneObjectBase)
        && obj.getShapes(undefined, undefined, new Set<SceneObject>()).some(shape => shape.isBody() || shape.isFace()));
      if (!holder) {
        return null;
      }
      holders.push(holder);
    } else if (ref.kind === 'face') {
      const face = resolvePickedFace(scene, ref, scratch);
      if (!face) {
        return null;
      }
      picked.push(face);
    } else {
      return null;
    }
  }
  return { holders, picked };
}

/**
 * The sheets a surface tool's face row stands for: its statements' faces
 * read by body as the build reads them (`FaceOperand.byBody`, refusing in
 * `tool`'s words), as of just before the statement `exclude` names, made
 * into sheets as the tool's build makes them (`sheetsOf`, which hands
 * those it makes to the scratch), then the picked faces, one sheet per
 * connected set. Every sheet made here joins the scratch. Null when the
 * row is empty or a pick of it resolves to nothing ({@link resolveFaceRowPicks}).
 */
function resolveFaceRowSheets(
  scene: Scene,
  refs: GhostOperandRef[],
  tool: string,
  exclude: { filePath: string; line: number } | undefined,
  scratch: Shape[],
  sheetsOf: (groups: BodyFaces[], scratch: Shape[]) => Sheet[],
): Sheet[] | null {
  const row = refs.length > 0 ? resolveFaceRowPicks(scene, refs, scratch) : null;
  if (!row) {
    return null;
  }
  const sheets = row.holders.length > 0
    ? sheetsOf(FaceOperand.byBody(row.holders, allObjects(scene), tool, readBefore(builtFrom(scene, exclude))), scratch)
    : [];
  const made = SheetOps.fromFaces(row.picked);
  scratch.push(...made);
  return [...sheets, ...made];
}

/**
 * The picks of a row whose order matters (the composite curve's parts),
 * each as the build reads that part: a statement's edges as `CurveOperand`
 * reads them, a picked edge as that edge — one list per pick, in pick
 * order, where {@link resolveCurveRow} reads a row as one argument. A
 * statement that holds faces or a body, and a picked face, are the build's
 * own refusals, naming the pick's place. Null when a pick names nothing the
 * scene holds, or the row is empty.
 */
function resolveCurvePieces(
  scene: Scene,
  refs: GhostOperandRef[],
  tool: string,
  scratch: Shape[],
): Edge[][] | null {
  if (refs.length === 0) {
    return null;
  }
  const pieces: Edge[][] = [];
  for (const [i, ref] of refs.entries()) {
    const label = CurveOperand.pieceLabel(tool, i);
    if (ref.kind === 'statement') {
      const holder = curveRowHolder(scene, ref)
        ?? findByLocation(scene, ref, obj => !obj.isContainer() && obj.getShapes().length > 0);
      if (!holder) {
        return null;
      }
      pieces.push(CurveOperand.edges(holder, label));
    } else if (ref.kind === 'edge') {
      const edge = resolvePickedEdge(scene, ref, scratch);
      if (!edge) {
        return null;
      }
      pieces.push([edge]);
    } else {
      throw CurveOperand.faceRefusal(label);
    }
  }
  return pieces;
}

/**
 * The object a statement pick of a row of curves names: a sketch or a
 * curve producer whole, else whatever at that call site holds edges (a
 * sketch statement, an edge selection).
 */
function curveRowHolder(scene: Scene, ref: { filePath: string; line: number }): SceneObject | null {
  return findWireSource(scene, ref)
    ?? findByLocation(scene, ref, obj => !obj.isContainer()
      && obj.getShapes().some(shape => shape.isEdge() || shape.isWire()));
}

/**
 * One end of the bridge dialog as the build reads its argument (see
 * {@link GhostEndRef}). Null when the scene no longer holds what it names.
 */
function resolveBridgeEnd(scene: Scene, ref: GhostEndRef, scratch: Shape[]): CurveEnd | null {
  if (ref.kind === 'edge-end') {
    const edge = resolvePickedEdge(scene, ref, scratch);
    return edge ? CurveEnds.ofEdge(edge, ref.end) : null;
  }
  if (ref.kind === 'curve-end') {
    const curve = findByLocation(scene, ref, obj => obj instanceof CurveObject);
    const ends = curve?.getState(CurveEndVertex.STATE_KEY) as RecordedCurveEnds | undefined;
    return ends ? CurveEnds.ofEdge(ends[ref.end].edge, ends[ref.end].kind) : null;
  }
  const written = VertexPointSynthesizer.writtenPoint(scene, { shapeId: ref.shapeId, sub: { type: 'vertex', index: ref.index } });
  if (!written) {
    return null;
  }
  if (written.kind === 'edge') {
    scratch.push(written.edge);
    return CurveEnds.ofEdge(written.edge, written.role);
  }
  return CurveEnds.read(written.point);
}

/**
 * A row of curves (the projected curve's source, the offset curve's edges)
 * as the build reads its argument: the statements' edges as `CurveOperand`
 * reads them (a sketch, a curve, a sketch statement, an edge selection),
 * then the picked edges in pick order, with the plane of the sketch each
 * pick belongs to (null for anything that is not sketch geometry). Null
 * when a pick names nothing the scene holds, or is not a curve. `label`
 * names the argument in the tool's refusals.
 */
function resolveCurveRow(
  scene: Scene,
  refs: GhostOperandRef[],
  label: string,
  scratch: Shape[],
): { edges: Edge[]; planes: (Plane | null)[] } | null {
  if (refs.length === 0) {
    return null;
  }
  const objects: SceneObject[] = [];
  const picked: Edge[] = [];
  const planes: (Plane | null)[] = [];
  for (const ref of refs) {
    if (ref.kind === 'statement') {
      const holder = curveRowHolder(scene, ref);
      if (!holder) {
        return null;
      }
      objects.push(holder);
      planes.push(sketchGeometryOwner(holder)?.getPlane() ?? null);
    } else if (ref.kind === 'edge') {
      const edge = resolvePickedEdge(scene, ref, scratch);
      if (!edge) {
        return null;
      }
      picked.push(edge);
      planes.push(null);
    } else {
      return null;
    }
  }
  const read = objects.length > 0 ? CurveOperand.edges(objects, label) : [];
  return { edges: [...read, ...picked], planes };
}

/**
 * The line a direction slot stands for, read as the build reads
 * `.direction()` (`DirectionInput`): a world axis, an `axis()` statement or a
 * connector by its axis, a picked straight edge by its canonical direction,
 * an origin plane, a `plane()` statement or a picked planar face by its
 * normal. Null when the scene no longer holds what the slot names; a curved
 * edge or face is the build's refusal.
 */
function resolveGhostDirection(scene: Scene, ref: GhostDirectionRef, scratch: Shape[]): Vector3d | null {
  const label = 'project: the direction';
  if (ref.kind === 'standard-plane') {
    return toPlane(ref.plane).normal.normalize();
  }
  if (ref.kind === 'plane') {
    const obj = findByLocation(scene, ref, o => o instanceof PlaneObjectBase);
    return (obj as PlaneObjectBase | null)?.getPlane()?.normal.normalize() ?? null;
  }
  if (ref.kind === 'face') {
    const face = resolvePickedFace(scene, ref, scratch);
    return face ? DirectionInput.ofShape(face, label) : null;
  }
  if (ref.kind === 'edge') {
    const edge = resolvePickedEdge(scene, ref, scratch);
    return edge ? DirectionInput.ofShape(edge, label) : null;
  }
  return resolveGhostAxis(scene, ref)?.direction.normalize() ?? null;
}

/**
 * The edge a viewport pick names, as a fresh wrapper over the scene solid's
 * geometry — the edge sibling of {@link resolvePickedFace}. Every edge of that
 * solid is wrapped to reach the indexed one, so all of them join the scratch;
 * the solid itself is untouched.
 */
function resolvePickedEdge(
  scene: Scene,
  ref: { shapeId: string; index: number },
  scratch: Shape[],
): Edge | null {
  return GhostScene.pickedEdge(scene, ref, scratch);
}

/** The edges a list of viewport picks names, in pick order ({@link resolvePickedEdge}), or null when the scene no longer holds one of them. */
function resolvePickedEdges(
  scene: Scene,
  refs: readonly { shapeId: string; index: number }[],
  scratch: Shape[],
): Edge[] | null {
  const edges: Edge[] = [];
  for (const ref of refs) {
    const edge = resolvePickedEdge(scene, ref, scratch);
    if (!edge) {
      return null;
    }
    edges.push(edge);
  }
  return edges;
}

/** An omitted dialog field, in the kernel's wording — null in, default out. */
function orUndefined(value: number | null): number | undefined {
  return value ?? undefined;
}

/**
 * The sketch a `{filePath, line}` ref names. Source locations on scene
 * objects can still carry the live-render buffer's `virtual:` prefix, so both
 * sides are normalized before comparing. A `sketch()` and its own entities
 * never share a line, but a container's children are walked too — a sketch
 * nested in a `part()` is only reachable through its parent in some scenes.
 */
export function findProfile(
  scene: Scene,
  ref: { filePath: string; line: number },
): Extrudable | null {
  let fallback: Extrudable | null = null;
  for (const obj of objectsAt(scene, ref)) {
    if (!obj.isExtrudable()) {
      continue;
    }
    const extrudable = obj as Extrudable;
    if (obj.getType() === 'sketch') {
      return extrudable;
    }
    // A bare extrudable primitive (a `rect()` bound outside a sketch) shares
    // the line only when no sketch does — keep it, prefer the sketch.
    fallback = fallback ?? extrudable;
  }
  return fallback;
}

/**
 * The wire statement a loft guide or a sweep path names: a sketch, or a
 * curve producer (a helix, a curve tool's result, an imported curve). The
 * question is asked with no removal applied, as the edges are read: the
 * statement being edited has consumed its own path.
 */
function findWireSource(scene: Scene, ref: { filePath: string; line: number }): SceneObject | null {
  const unconsumed = new Set<SceneObject>();
  return objectsAt(scene, ref)
    .find(obj => obj.getType() === 'sketch' || Producers.isCurveProducer(obj, unconsumed)) ?? null;
}

/**
 * Every object in the scene: the top-level list plus containers' children. A
 * sketch nested in a `part()` is only reachable through its parent in some
 * scenes, so nothing here may read the flat list alone.
 */
function allObjects(scene: Scene): SceneObject[] {
  return GhostScene.allObjects(scene);
}

/**
 * Every object whose statement sits at a `{filePath, line}` ref. Source
 * locations on scene objects can still carry the live-render buffer's
 * `virtual:` prefix, so both sides are normalized before comparing.
 */
function objectsAt(scene: Scene, ref: { filePath: string; line: number }): SceneObject[] {
  return GhostScene.objectsAt(scene, ref);
}

/**
 * The axis a revolve ghost sweeps around. The three slot states resolve
 * differently: a world axis is a constant, an `axis()` statement is read off
 * the scene object at its call site — including one the edited revolve has
 * already consumed, since consumption removes its guide line but not its
 * stored axis — and a picked edge is turned into an axis the way `axis(<edge
 * selector>)` would at build time. Null means the ghost has nothing to sweep
 * around: the scene moved on, or the picked edge isn't a straight line.
 */
function resolveGhostAxis(scene: Scene, ref: GhostAxisRef): Axis | null {
  if (ref.kind === 'standard') {
    return toAxis(ref.axis);
  }
  if (ref.kind === 'axis') {
    const obj = findByLocation(scene, ref, o => o instanceof AxisObjectBase);
    return (obj as AxisObjectBase | null)?.getAxis() ?? null;
  }
  if (ref.kind === 'connector') {
    const connector = findConnector(scene, ref);
    if (!connector) {
      return null;
    }
    try {
      return ConnectorAxis.of(connector);
    } catch {
      // Unbuilt — no frame, so no axis.
      return null;
    }
  }
  const shape = findShapeById(scene, ref.shapeId);
  if (!shape) {
    return null;
  }
  // Fresh wrappers over the picked solid's edges — build-time temporaries
  // this function solely owns, so they go back before it returns. The scene
  // shape they explore is untouched.
  const edges = Explorer.findEdgesWrapped(shape);
  try {
    const edge = edges[ref.index];
    return edge ? EdgeOps.edgeToAxis(edge) : null;
  } catch {
    // Not a straight edge — nothing to revolve around.
    return null;
  } finally {
    for (const edge of edges) {
      edge.dispose();
    }
  }
}

/**
 * The plane a mirror ghost reflects across — the plane sibling of
 * {@link resolveGhostAxis}, and its three slot states resolve the same way: an
 * origin plane is a constant, a `plane()` statement is read off the scene
 * object at its call site (including one the edited repeat has consumed, since
 * consumption removes its quad but not its stored plane), and a picked face
 * gives up its own plane, the way `repeat('mirror', select(face(…)))` reads it
 * at build time (plane-from-object.ts:175). Null means the scene no longer
 * holds what the slot names — or the face is curved, and has no plane to
 * mirror across at all.
 */
function resolveGhostPlane(scene: Scene, ref: GhostPlaneRef, scratch: Shape[]): Plane | null {
  if (ref.kind === 'standard') {
    return toPlane(ref.plane);
  }
  if (ref.kind === 'plane') {
    const obj = findByLocation(scene, ref, o => o instanceof PlaneObjectBase);
    return (obj as PlaneObjectBase | null)?.getPlane() ?? null;
  }
  if (ref.kind === 'sketchEdge') {
    const cutter = resolveSketchEdgeCutter(scene, ref);
    return cutter?.kind === 'plane' ? cutter.plane : null;
  }
  const face = resolvePickedFace(scene, ref, scratch);
  if (!face || !FaceQuery.forBuilding.isPlanar(face)) {
    return null;
  }
  try {
    return face.getPlane();
  } catch {
    return null;
  }
}

/**
 * The connector a ref names: the declared connector its `connector()`
 * statement built — never a copy, which reports its copy statement's call
 * site — or, with a slot, that member of the family its `copy()` made (the
 * connector itself at the original's slot). Null when the scene no longer
 * holds it, or the slot is one the copy skipped or never made.
 */
function findConnector(
  scene: Scene,
  ref: { filePath: string; line: number; slot?: number },
): Connector | null {
  const seed = findByLocation(scene, ref, o => o instanceof Connector && o.copySlot() === undefined);
  if (!(seed instanceof Connector) || ref.slot === undefined) {
    return seed as Connector | null;
  }
  return seed.getFamily()?.memberAt(ref.slot) ?? null;
}

/** The scene object at a `{filePath, line}` ref matching `accept`. */
function findByLocation(
  scene: Scene,
  ref: { filePath: string; line: number },
  accept: (obj: SceneObject) => boolean,
): SceneObject | null {
  return objectsAt(scene, ref).find(accept) ?? null;
}

/** The scene shape a viewport pick's `shapeId` names. */
function findShapeById(scene: Scene, shapeId: string): Shape | null {
  return GhostScene.findShapeById(scene, shapeId);
}

/**
 * The profile's edges, a profile the edited statement already consumed
 * included. `Sketch.getGeometries()` reads through `getShapes()`, which hides
 * every shape a consumer recorded as removed — and in the edit dialog that
 * consumer is the very statement being edited, so its own profile would read
 * back empty and the ghost would never show. Re-reading with an empty removal
 * scope means "no removal applies" and brings those edges back. The Set
 * dedupes the lazy-accessor and `select()` children, which share `Edge`
 * instances with the primitive that built them.
 */
export function profileEdges(profile: Extrudable): Edge[] {
  const edges = profile.getGeometries();
  return edges.length > 0 ? edges : unconsumedEdges(profile);
}

/**
 * The profile's edges with the statements that drew them — what a region
 * arrangement is keyed on — read through the same blind spot as
 * {@link profileEdges}: a sketch the edited statement has already consumed
 * reads as if nothing had.
 */
export function profileEdgesWithOwner(profile: Extrudable): Map<Edge, GeometrySceneObject> {
  const edges = profile.getGeometriesWithOwner();
  if (edges.size > 0 || !(profile instanceof Sketch)) {
    return edges;
  }
  return profile.getEdgesWithOwner(undefined, new Set<SceneObject>());
}

/**
 * A guide or path statement's edges — the same blind spot as
 * {@link profileEdges}, for the same reason: the loft being edited has
 * consumed its own rails, the sweep its own spine, and a ghost built without
 * them would show a surface the apply never produces.
 */
function wireSourceEdges(source: SceneObject): Edge[] {
  const edges = curveEdges(source.getShapes());
  return edges.length > 0 ? edges : curveEdges(source.getShapes(undefined, undefined, new Set<SceneObject>()));
}

/** The edges of the curves among `shapes`: an edge itself, and a wire's edges in its walk. */
function curveEdges(shapes: Shape[]): Edge[] {
  return [...new Set(shapes.flatMap(shape => (shape instanceof Wire ? shape.getEdges() : [shape])))]
    .filter((shape): shape is Edge => shape instanceof Edge);
}

/** The object's edges read as if no consumer had removed anything. */
function unconsumedEdges(source: SceneObject): Edge[] {
  return onlyEdges(source.getShapes(undefined, 'edge', new Set<SceneObject>()));
}

function onlyEdges(shapes: Shape[]): Edge[] {
  return [...new Set(shapes)].filter((s): s is Edge => s instanceof Edge);
}

/**
 * How far a through-all ghost has to run to clear the model — the same reach
 * the kernel's own cut is sized to, so the preview and the applied feature
 * agree. With nothing to cut through, the profile's own size keeps the ghost
 * in frame.
 */
function throughAllGhostLength(scene: Scene, geometries: Edge[], plane: Plane): number {
  return throughAllLength(sceneSolids(scene), geometries, plane);
}

/** The model's solids — containers are skipped, their children are listed too. */
function sceneSolids(scene: Scene): Shape[] {
  const solids: Shape[] = [];
  for (const obj of scene.getSceneObjects()) {
    if (obj.isContainer()) {
      continue;
    }
    solids.push(...obj.getShapes(undefined, 'solid'));
  }
  return solids;
}
