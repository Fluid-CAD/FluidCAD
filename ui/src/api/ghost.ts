// Live dialog geometry ("ghost").

import type { SceneObjectMesh, Vec3Data } from '../types';
import { engineFetch } from '../engine-transport/engine-transport';
import type { ValueExpr } from './wire';
import { JSON_HEADERS } from './internal/http';
import { currentActivePart } from './internal/apply-feature-request';
import type {
  ConnectorAnchor,
  ExtrudeFaceTarget,
  ShellJoinType,
  SketchApplyEntity,
  SketchSourceRef,
} from './apply-feature';
import type {
  BendAlign,
  BendKeep,
  ContourSide,
  FlangeEdgeRef,
  FlangeMeasure,
  FlangePosition,
  HemPosition,
  HemType,
  JogKeep,
  JogMeasure,
  LoftSide,
  RipPoint,
  TabSide,
} from './sheet-metal';
import type { LoftConditionRef, SplitKeepSide, Translation } from './feature-create';
import type { BendRelief, CornerRelief, FeatureEditTarget, FeatureOpKind } from './feature-edit';
import type { FeatureExprValue, FeatureListValue, FeatureRefValue, FeatureScalarValue } from './custom-features';

/**
 * A live geometry request for the open feature dialog. "Ghost" throughout, to
 * keep it apart from the dialogs' statement-text *preview* — this is the
 * translucent body drawn in the viewport, not the source line in the panel.
 *
 * The profile is always an explicit source ref, so one request shape serves
 * the create dialog and the edit dialog alike: the client resolves "keep the
 * current profile" to the statement's own sketch before asking.
 */
export type FeatureGhostRequest =
  | ExtrudeGhostRequest
  | RibGhostRequest
  | TabGhostRequest
  | FlangeGhostRequest
  | ContourFlangeGhostRequest
  | LoftedFlangeGhostRequest
  | HemGhostRequest
  | CutoutGhostRequest
  | UnbendGhostRequest
  | RebendGhostRequest
  | BendGhostRequest
  | JogGhostRequest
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

/** One edge of a sketch, by the source line of the statement that drew it. */
export type RegionEdgeRef = {
  line: number;
  /** 0-based run index when a loop executed the statement more than once. */
  occurrence?: number;
  /** The statement's callee (`line`, `circle`, `rect`, `project`). */
  callee: string;
  /** Sub-edge of a multi-edge statement: a macro slot (`top`) or `e<n>`. */
  edge?: string;
};

/** One half-edge of a region's boundary, by the source line of the statement that drew it. */
export type RegionItemRef = RegionEdgeRef & {
  /** The region lies on the far side of the edge — written `far(entity)`. */
  far: boolean;
};

/**
 * One corner of a region: meeting `n` (from 1) of `a` with `b`, counted
 * along `a` — written `crossing(a, b, n)`. What tells apart regions the
 * same entities bound on the same sides.
 */
export type RegionCrossingRef = { a: RegionEdgeRef; b: RegionEdgeRef; n: number };

/**
 * One region a dialog picked: by the name a `region()` declaration of the
 * sketch already gives it, by its boundary (a clicked region, declared or
 * not), or both — with the corner the server listed for it, when its
 * boundary alone reads like another region's. Apply declares the
 * boundaries that have no declaration yet and writes the names into
 * `.region(…)`.
 */
export type RegionPick = { name?: string; items?: RegionItemRef[]; crossing?: RegionCrossingRef };

export type ExtrudeGhostRequest = {
  feature: 'extrude';
  op: 'add' | 'remove' | 'new';
  /** Extrusion distance; null is a through-all cut (`remove` only). */
  distance: ValueExpr | null;
  distance2: ValueExpr | null;
  symmetric: boolean;
  draft: ValueExpr | null;
  /** `.endOffset()` — pulls each swept end back by this much; null for none. */
  endOffset: ValueExpr | null;
  /** The drill flag, or an expression the preview evaluates to one. */
  drill: boolean | FeatureExprValue;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  profile: GhostExtrudeProfileRef;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
  /**
   * The "Up to face" directions: the extrusion ends on this target and the
   * distance fields are not read. Absent is the distance form.
   */
  toFace?: GhostExtrudeTargetRef;
} & SurfaceRequestFlag;

/**
 * The flag of a request that asks for a surface (`.surface()`): the profile's
 * curves swept without being filled. Absent or false is a solid. A request
 * that sets it carries nothing a surface refuses: the operation is `new`,
 * and it names no thin walls, no scope and no regions.
 *
 * Not to be confused with the `surface` field of a refused preview's
 * *answer*, which marks a reason worth showing and says nothing of surfaces
 * ({@link markedGhostRefusal}).
 */
export type SurfaceRequestFlag = { surface?: boolean };

/**
 * The profile an extrude ghost sweeps: a sketch by its producing statement,
 * or a face picked on a solid by its viewport address on the rendered (edit
 * mode: rolled-back) scene — swept as it stands, so it carries no regions
 * and no thin offsets — or, for a surface, its curves
 * ({@link GhostCurveProfileRef}).
 */
export type GhostExtrudeProfileRef =
  | { kind: 'face'; shapeId: string; index: number }
  | GhostCurveProfileRef;

/**
 * The profile of a surface on the ghost wire: the statement whose curves it
 * sweeps — a sketch, as for a solid, or a curve object — or edges picked on
 * a body, by their viewport addresses on the rendered (edit mode:
 * rolled-back) scene — or several of these read as one profile (`curves`):
 * the statements and the picked edges together.
 */
export type GhostCurveProfileRef =
  | { filePath: string; line: number }
  | { kind: 'edges'; edges: { shapeId: string; index: number }[] }
  | { kind: 'curves'; statements: { filePath: string; line: number }[]; edges: { shapeId: string; index: number }[] };

/**
 * Where an up-to-face extrude ends, as the ghost endpoint resolves it: the
 * `'first-face'` / `'last-face'` literal the statement writes, or a picked
 * face by its viewport address on the rendered (edit mode: rolled-back)
 * scene. A kept target travels only once the sources query has
 * resolved it to such a pick — see `ExtrudeTargetSlot`.
 */
export type GhostExtrudeTargetRef =
  | { kind: ExtrudeFaceTarget }
  | { kind: 'face'; shapeId: string; index: number };

export type RibGhostRequest = {
  feature: 'rib';
  op: 'add' | 'remove' | 'new';
  /** Wall thickness; the sign picks the side of the sketch plane. */
  thickness: ValueExpr;
  parallel: boolean;
  extend: boolean;
  draft: ValueExpr | null;
  /** The producing statement of the spine sketch. */
  spine: { filePath: string; line: number };
  /** The `.scope(…)` solids by producing statement; empty means every solid. */
  scope: { filePath: string; line: number }[];
  /**
   * Edit mode: the edited rib's own call site — the scene already contains
   * that rib, so the kernel unwinds its fusion before conforming the ghost.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The flat wall a tab would build: the sketch's regions, as thick as the
 * rules of the part the statement lands in. `thickness` stands in for those
 * rules while the part states none (the dialog's own Thickness field, which
 * Apply writes as the `sheetMetal(…)` statement ahead of the tab).
 */
export type TabGhostRequest = {
  feature: 'tab';
  op: 'add' | 'new';
  side: TabSide;
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The region picks, as an extrude's: absent builds every region. */
  regions?: RegionPick[];
  /** The thickness to build with while the part has no rules; absent or null otherwise. */
  thickness?: string | null;
  /** Edit mode: the edited tab's own call site, whose material the scene already holds. */
  exclude?: { filePath: string; line: number };
};

/**
 * The bends and the walls a flange would build along straight edges of a
 * wall, each over the span its width options describe, with their corners
 * as the build makes them (mitred or square, the bends cut back where a
 * corner relief takes them) but no trim of the base and no relief cut from
 * it. Every length, the angle and the K-factor go as the fields hold them —
 * a number or an expression the server resolves where the statement sits.
 * `width`, `offset` (from `offsetFrom`) and `inset` are the width options as
 * the statement writes them, on every edge: all null is the whole edge.
 *
 * The answer's `derived` carries each edge as the flange reads it, all
 * numbers: `edgeCount`, then per edge `i`, in the request's order,
 * `frame<i>.originX/Y/Z` (the edge's start, on the side the flange bends
 * to), `frame<i>.alongX/Y/Z` (unit, start to end), `frame<i>.outwardX/Y/Z`,
 * `frame<i>.upX/Y/Z`, `frame<i>.edgeLength`, `frame<i>.spanStart` and
 * `frame<i>.spanLength`; the first edge's also without the prefix.
 */
export type FlangeGhostRequest = {
  feature: 'flange';
  op: 'add' | 'new';
  /** The picked edges of a wall, or narrow faces of one, by their viewport addresses on the rendered (edit mode: rolled-back) scene: one or more. */
  edges: FlangeEdgeRef[];
  /** The length; null for a flange that ends on `upTo`. */
  length: ValueExpr | null;
  /** The target the wall ends on; null for a flange with a length. */
  upTo: GhostPlaneRef | null;
  angle: ValueExpr;
  flip: boolean;
  position: FlangePosition;
  from: FlangeMeasure;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendRelief | null;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  /** Whether walls meeting at an outside corner are mitred (the default) or end square. */
  miter: boolean;
  /** The statement's own gap between walls that meet at a corner; null follows the rules. */
  gap: ValueExpr | null;
  /** The statement's own corner relief; null follows the rules. */
  cornerRelief: CornerRelief | null;
};

/**
 * The fold and the returning flat a hem would sweep along straight edges
 * of a wall, each over the span its width options describe, with their
 * corners as the build makes them, but no trim of the wall and no relief
 * cut from it. `length` is null for a rolled hem; `gap`, `radius` and
 * `angle` are the statement's own, null for the type's default — the
 * server ignores one the type does not use. The answer's `derived` carries
 * each edge's frame as a flange's does.
 */
export type HemGhostRequest = {
  feature: 'hem';
  /** The picked edges of a wall, or narrow faces of one, by their viewport addresses: one or more. */
  edges: FlangeEdgeRef[];
  length: ValueExpr | null;
  type: HemType;
  gap: ValueExpr | null;
  radius: ValueExpr | null;
  angle: ValueExpr | null;
  flip: boolean;
  position: HemPosition;
  /** The statement's own K-factor; null follows the rules. */
  kFactor: ValueExpr | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  /** The statement's own bend relief; null follows the rules. */
  relief: BendRelief | null;
  reliefDepth: ValueExpr | null;
  reliefWidth: ValueExpr | null;
  miter: boolean;
};

/** Which footprint a cut-out cuts where its sketch is tilted to the wall, the default first: everything a straight cut would touch, the face nearer the sketch, the one away from it, or half way through. */
export type CutoutExtent = 'union' | 'near' | 'far' | 'middle';

/** Which walls along the projection a cut-out cuts, the default first: all of them, or only the one nearest the sketch. */
export type CutoutThrough = 'all' | 'first';

/**
 * The material a cut-out would remove: the profile projected along its
 * sketch's normal onto the walls it meets and cut through each square to
 * the sheet. The answer's `derived` carries `tilted`: whether the sketch is
 * tilted to a wall the cut goes through, where the dialog shows its Extent.
 */
export type CutoutGhostRequest = {
  feature: 'cutout';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  extent: CutoutExtent;
  through: CutoutThrough;
  /** The `.scope(…)` solids by producing statement; empty cuts every part it meets. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited cut-out's own call site, whose hole the scene already holds. */
  exclude?: { filePath: string; line: number };
};

/** A picked face of a solid, as the unbend's rows carry it. */
export type FaceRef = { shapeId: string; index: number };

/**
 * The part an unbend would lay flat: the picked bends' — or, with `all`,
 * every bend of the part — laid flat as the build lays them, with the
 * wall of `fixed` kept in place (the part's first wall when null). The
 * answer's `derived` carries `bendCount`, the bends laid flat; a refusal
 * (a face that is no bend's, a fixed face that is no wall's) is the
 * build's.
 */
export type UnbendGhostRequest = {
  feature: 'unbend';
  /** The curved faces of the bends to lay flat; empty with `all`. */
  bends: FaceRef[];
  /** Every bend of the part. */
  all: boolean;
  /** The face of the wall that stays in place; null for the part's first wall. */
  fixed: FaceRef | null;
  /** Edit mode: the edited unbend's own call site, whose part the scene already holds flat. */
  exclude?: { filePath: string; line: number };
};

/** The part a rebend would fold back: the bends `unbend` laid flat, folded back as the build folds them. */
export type RebendGhostRequest = {
  feature: 'rebend';
  /** The unbend it folds back, by call site; null is refused, as the build refuses a rebend with nothing to fold. */
  unbend: { filePath: string; line: number } | null;
  /** Edit mode: the edited rebend's own call site, whose part the scene already holds folded. */
  exclude?: { filePath: string; line: number };
};

/**
 * The walls and bends a contour flange would fold from its open profile:
 * swept along the sketch plane's normal for one that starts a part (by
 * `distance`, with `distance2` against the normal, or split in two with
 * `symmetric`, the sheet to `side` of the profile), or along the picked
 * edges with their corners as the build makes them. `thickness` stands in
 * for the rules while the part states none (only starting a part). The
 * answer's `derived` carries each edge's frame along edges, as a flange's
 * does.
 */
export type ContourFlangeGhostRequest = {
  feature: 'contour-flange';
  op: 'add' | 'new';
  /** The producing statement of the profile sketch. */
  profile: { filePath: string; line: number };
  /** The picked edges of a wall, or narrow faces of one; empty for one that starts a part. */
  edges: FlangeEdgeRef[];
  distance: ValueExpr | null;
  distance2: ValueExpr | null;
  symmetric: boolean;
  side: ContourSide | null;
  /** The statement's own radius of the sharp corners; null follows the rules. */
  radius: ValueExpr | null;
  thickness: string | null;
  width: ValueExpr | null;
  offset: ValueExpr | null;
  offsetFrom: 'start' | 'end';
  inset: [ValueExpr, ValueExpr] | null;
  miter: boolean;
  gap: ValueExpr | null;
  cornerRelief: CornerRelief | null;
};

/**
 * A lofted flange as the build makes it: the transition between two profile
 * sketches, its walls, its bends and its rip. `facets` or `tolerance` say
 * how curved regions are cut (neither: the engine's default tolerance),
 * `thickness` stands in for the rules while the part states none. The
 * answer's `derived` carries `ripX`, `ripY`, `ripZ`, the point of the first
 * profile where the sheet is split — the default place while `rip` is null,
 * none for open profiles — and `warning` when a region asked rolled stays
 * faceted.
 */
export type LoftedFlangeGhostRequest = {
  feature: 'lofted-flange';
  op: 'add' | 'new';
  /** The producing statement of the first profile's sketch. */
  profile: { filePath: string; line: number };
  /** The producing statement of the second profile's sketch. */
  second: { filePath: string; line: number };
  facets: ValueExpr | null;
  tolerance: ValueExpr | null;
  rolled: boolean;
  side: LoftSide | null;
  rip: RipPoint | null;
  thickness: string | null;
};

/**
 * The folds a bend would make along its lines, as the build makes them: the
 * faces it makes or moves (the bends and the sides that moved, in their
 * folded place), as one body; the rest of the part is the scene's. The
 * angle, the radius and the K-factor go as the fields hold them — a number
 * or an expression the server resolves where the statement sits; the angle
 * is 90 where the dialog leaves it blank. Bend takes no operation. An edit
 * sends the edited statement's call site (`exclude`), so the lines and the
 * wall are read as they were just before it: the applied bend took the
 * lines and folded the wall the scene holds.
 *
 * The answer's `derived` carries each line as the build read it, for the
 * arrow on the model that shows the side that stays: `lineCount`, then per
 * line `i` `line<i>.middleX/Y/Z` (the middle of the line carried across the
 * wall), `line<i>.fixedX/Y/Z` (unit, in the wall's plane, square to the
 * line, towards the side that stays), `line<i>.normalX/Y/Z` (out of the face
 * the line is drawn on) and `line<i>.length`; the first line's also without
 * the prefix. A build the engine refuses — a line that does not cross the
 * wall, a strip too near an edge — comes back as a `surface` refusal in its
 * words.
 */
export type BendGhostRequest = {
  feature: 'bend';
  /** The lines row's picks, in pick order: a sketch line by its own statement, a curve whole by its statement, a straight edge by its viewport address. */
  lines: GhostOperandRef[];
  angle: ValueExpr;
  flip: boolean;
  keep: BendKeep;
  align: BendAlign;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Edit mode: the edited bend's own call site. */
  exclude?: { filePath: string; line: number };
};

/**
 * The step a jog would make along its line, as the build makes it: the
 * faces it makes or moves (the two bends, the middle wall and the far side,
 * in their place), as one body; the rest of the part is the scene's. The
 * offset, the angle, the radius and the K-factor go as the fields hold them
 * — a number or an expression the server resolves where the statement
 * sits; the angle is 90 where the dialog leaves it blank. Jog takes no
 * operation. An edit sends the edited statement's call site (`exclude`), so
 * the line and the wall are read as they were just before it: the applied
 * jog took the line and stepped the wall the scene holds.
 *
 * The answer's `derived` carries the line as the build read it, as a bend's
 * does for one line ({@link BendGhostRequest}): `lineCount` (1), then
 * `middleX/Y/Z`, `fixedX/Y/Z`, `normalX/Y/Z` and `length`, also with the
 * `line0.` prefix; and the layout: `minimum`, the smallest offset of this
 * measure, angle and radius, and `added`, how much longer the flat gets (0
 * while material is preserved). A build the engine refuses — an offset too
 * small for the two bends, a jog that runs off its wall — comes back as a
 * `surface` refusal in the dialog's words.
 */
export type JogGhostRequest = {
  feature: 'jog';
  /** The line row's one pick: a sketch line by its own statement, a curve whole by its statement, a straight edge by its viewport address. */
  line: GhostOperandRef[];
  offset: ValueExpr;
  measure: JogMeasure;
  angle: ValueExpr;
  flip: boolean;
  keep: JogKeep;
  fixedLength: boolean;
  /** The statement's own radius and K-factor; null follows the rules. */
  radius: ValueExpr | null;
  kFactor: ValueExpr | null;
  /** Edit mode: the edited jog's own call site. */
  exclude?: { filePath: string; line: number };
};

export type HoleGhostRequest = {
  feature: 'hole';
  /** One frame per placement: the surface point and the outward normal, world space. */
  frames: { origin: [number, number, number]; normal: [number, number, number] }[];
  diameter: ValueExpr;
  depth: ValueExpr | null;
  tipAngle: ValueExpr | null;
  counterbore: { diameter: ValueExpr; depth: ValueExpr } | null;
  countersink: { diameter: ValueExpr; angle: ValueExpr } | null;
  /** The `.scope(…)` solids by producing statement; empty sizes a through hole to every solid. */
  scope: { filePath: string; line: number }[];
  /** Edit mode: the edited hole's own call site — its cut is unwound before the stock is measured. */
  exclude?: { filePath: string; line: number };
  /**
   * `.fasten(…)`: the tap-drill diameter of the bore drawn into the next solid
   * along each hole's axis, its blind depth (null is through) and tip angle.
   */
  fasten?: { diameter: number; depth: ValueExpr | null; tipAngle: ValueExpr | null } | null;
};

export type RevolveGhostRequest = {
  feature: 'revolve';
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees. */
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /**
   * The sketch a solid turns by its producing statement — or, for a
   * surface, its curves ({@link GhostCurveProfileRef}).
   */
  profile: GhostCurveProfileRef;
  axis: GhostAxisRef;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
} & SurfaceRequestFlag;

/**
 * An axis slot on the ghost wire — the apply request's
 * {@link RevolveAxisRef} flattened to what the kernel can resolve without
 * reading code: a world axis, an `axis()` statement's call site, the picked
 * edge's `{shapeId, index}`, or a connector — its `connector()` call site,
 * plus a copy's slot — standing for its Z axis through its origin. The keep
 * chip resolves to one of these before it ships, so "keep" itself never
 * travels.
 */
export type GhostAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number };

export type SweepGhostRequest = {
  feature: 'sweep';
  op: 'add' | 'remove' | 'new';
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /**
   * The sketch a solid sweeps by its producing statement — or, for a
   * surface, its curves ({@link GhostCurveProfileRef}).
   */
  profile: GhostCurveProfileRef;
  path: GhostPathRef;
  /** `.extend('start', …)` lead-in before the path, or null. */
  extendStart?: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path, or null. */
  extendEnd?: ValueExpr | null;
  /**
   * The dialog's region picks — the regions to build. Absent builds every
   * region; an empty list is the bare `.region()`, which builds nothing. A
   * surface's request leaves the field out: its presence alone, empty or
   * not, reads as `.region()`, which a surface refuses.
   */
  regions?: RegionPick[];
} & SurfaceRequestFlag;

/**
 * The sweep dialog's path slot on the ghost wire — the apply request's own
 * path flattened to what the kernel can resolve without reading code: the
 * call site of the wire statement the slot names (a sketch or a helix), or the
 * `{shapeId, index}` of each picked edge. The keep chip resolves to one of the
 * two before it ships, so "keep" itself never travels.
 */
export type GhostPathRef =
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/**
 * The loft dialog's chips on the ghost wire. Both lists are already resolved:
 * a kept (verbatim) chip travels as the sketch, the faces or the edges its
 * argument currently names, so "keep" itself never reaches the server — the
 * same create/edit unification the other ghosts use for their single
 * profile. `surface` asks for the surface skinned through the sections'
 * curves (`loft(…).surface()`); `op` is then not read.
 */
export type LoftGhostRequest = {
  feature: 'loft';
  op: 'add' | 'remove' | 'new';
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** The sections to skin through, in chip (argument) order. */
  profiles: GhostSectionRef[];
  /** Side rails, by producing statement — a sketch or a helix. */
  guides: { filePath: string; line: number }[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** World-space points, one per profile in each connection. */
  connections?: [number, number, number][][];
} & SurfaceRequestFlag;

/**
 * One loft section: a statement by call site — a sketch, or for a surface a
 * curve or one entity of a sketch by its own line — faces picked in the
 * viewport, or for a surface edges picked as one profile.
 */
export type GhostSectionRef =
  | { kind: 'sketch'; filePath: string; line: number }
  | { kind: 'faces'; entities: { shapeId: string; index: number }[] }
  | { kind: 'edges'; entities: { shapeId: string; index: number }[] };

/**
 * The fillet/chamfer dialog on the ghost wire. These features modify a solid
 * the scene already holds rather than sweep a profile, so they carry no op and
 * no profile — just the picked edges and the dialog's numbers. What comes back
 * is the surfaces the feature would lay along those edges, each already told
 * apart as material leaving or arriving.
 */
export type FilletGhostRequest = {
  feature: 'fillet' | 'chamfer';
  /** Fillet radius, or the chamfer's first distance. */
  value: ValueExpr;
  /** The chamfer's second value; null is the equal-distance overload. */
  distance2: ValueExpr | null;
  /** The chamfer's second value is an angle in degrees, not a distance. */
  isAngle: boolean;
  /**
   * The picks, each by the solid it was made on and its index there. A face
   * pick travels as a face: the edge features explode faces at build time, so
   * the ghost does too rather than drop the pick.
   */
  edges: { shapeId: string; index: number; kind: 'edge' | 'face' }[];
};

/**
 * The shell dialog on the ghost wire. A shell, like a fillet, reworks a solid
 * the scene already holds, so it carries no op and no profile — the dialog's
 * thickness and join, and the faces to leave open. What comes back is the
 * walls the hollowing would create, each already told apart as material
 * leaving (an inward shell) or arriving (an outward one).
 */
export type ShellGhostRequest = {
  feature: 'shell';
  /** Wall thickness: negative hollows inward, positive builds the wall outside the solid. */
  thickness: ValueExpr;
  /** How the offset walls meet at a corner — the join dropdown's option, or a reference or an expression the preview resolves to one. */
  joinType: ShellJoinType | FeatureRefValue | FeatureExprValue;
  /** The picked faces, each by the solid it was picked on and its index there. */
  faces: { shapeId: string; index: number }[];
};

/**
 * The helix dialog on the ghost wire. A helix is a wire, not a body: it sweeps
 * nothing and modifies nothing, so it carries no op — what comes back is the
 * coil itself, drawn in the blue standalone curves already render in. Every
 * dimension is optional, null meaning the field is empty and the API default
 * (or the source face's own geometry) applies.
 */
export type HelixGhostRequest = {
  feature: 'helix';
  source: GhostHelixSourceRef;
  radius: ValueExpr | null;
  endRadius: ValueExpr | null;
  pitch: ValueExpr | null;
  turns: ValueExpr | null;
  height: ValueExpr | null;
  startOffset: ValueExpr | null;
  endOffset: ValueExpr | null;
};

/**
 * The intersection curve dialog on the ghost wire — `intersect(first,
 * second)` outside a sketch. A curve, like the helix: no op, just the picks
 * of its two rows in pick order. The server refuses a row with no pick.
 */
export type IntersectionCurveGhostRequest = {
  feature: 'intersection-curve';
  first: GhostOperandRef[];
  second: GhostOperandRef[];
};

/** How a projected curve's points travel — `.mode()`: along one direction (the default), or to the closest point of the target. */
export type ProjectionMode = 'direction' | 'normal';

/** Which images a projected curve keeps — `.keep()`: the nearest to each source curve (the default), or all. */
export type ProjectionKeep = 'nearest' | 'all';

/**
 * The projected curve dialog on the ghost wire — `project(source, target)`
 * outside a sketch. A curve: no op; the picks of its curve row (sketches and
 * curves by statement, edges by viewport address) and its surface row
 * (surfaces by statement, faces) in pick order, the mode, the direction —
 * null when left out (the normal of the plane the source lies in), and null
 * with mode `'normal'`, which the engine refuses with a direction ("project:
 * .direction() is for mode 'direction'.", a `surface` refusal) — and what is
 * kept. The server refuses a row with no pick.
 */
export type ProjectedCurveGhostRequest = {
  feature: 'projected-curve';
  source: GhostOperandRef[];
  target: GhostOperandRef[];
  mode: ProjectionMode;
  direction: GhostDirectionRef | null;
  keep: ProjectionKeep;
};

/**
 * The offset curve dialog on the ghost wire — `offset(distance, edges, {
 * on })` outside a sketch. A curve: no op; its distance — a number or an
 * expression the server resolves where the statement sits, its sign the
 * side (positive to the left of the edges) — and the picks of its curve row
 * (sketches and curves by statement, edges by viewport address) and its
 * surface row (surfaces by statement, faces) in pick order. The server
 * refuses a row with no pick ("Invalid offset selections") and a missing
 * distance ("Invalid offset distance"); the engine refuses a zero distance
 * ("offset: the distance is zero.") and a curve it cannot build — edges off
 * the faces, a curve that leaves them, a bend too tight — as a `surface`
 * refusal.
 */
export type OffsetCurveGhostRequest = {
  feature: 'offset-curve';
  distance: ValueExpr;
  edges: GhostOperandRef[];
  on: GhostOperandRef[];
};

/**
 * How a bridge meets one of its ends — `.continuity()`: `'g0'` its position
 * only, `'g1'` its tangent too (the default), `'g2'` its curvature too. An
 * end that offers less (a plain point offers position only) is met at what
 * it offers.
 */
export type BridgeContinuity = 'g0' | 'g1' | 'g2';

/**
 * One end of a bridge on the ghost wire, as the end row holds it:
 *
 * - `edge-end` — the start or the end of an edge of a solid, a surface or a
 *   curve, by its viewport address, `end` in the edge's own sense (by its
 *   curve's parameter, the anchors the hover rail offers);
 * - `curve-end` — where a curve object starts or ends, by its statement;
 * - `vertex` — a picked vertex, read as the point synthesis writes it: a
 *   solid's corner as the end of the edge whose selector names it (so with
 *   that edge's tangent unless its end is met at `'g0'`), a sketch's vertex
 *   as its sketch point (a line's end with the line's tangent).
 *
 * The apply route takes the same values ({@link EndInputRef}), a curve end
 * with its statement's column.
 */
export type GhostEndRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * The bridge dialog on the ghost wire — `bridge(from, to)`. A curve: no op;
 * its two ends, how it meets each ('g1' when left out), and the magnitude at
 * each — a number or an expression the server resolves where the statement
 * sits, 1 when left out. At an end met at `'g0'` the magnitude is not
 * written and does nothing, so whatever its field holds is not checked and
 * stands as 1 unless it reads as a positive number. The server refuses an
 * end it cannot read ("Invalid bridge ends"), a continuity outside its words
 * ("Invalid bridge continuity") and a magnitude that is no value ("Invalid
 * dimension"); one it cannot evaluate answers `success: false` with "That
 * value is not a number the preview can resolve.". The engine refuses a
 * magnitude not above zero ("bridge: a magnitude must be greater than
 * zero.") and two ends at one point ("bridge: the two ends are at the same
 * point.") as `surface` refusals.
 */
export type BridgeGhostRequest = {
  feature: 'bridge';
  from: GhostEndRef;
  to: GhostEndRef;
  startContinuity: BridgeContinuity;
  endContinuity: BridgeContinuity;
  startMagnitude: ValueExpr;
  endMagnitude: ValueExpr;
};

/**
 * The composite curve dialog on the ghost wire — `curve(...parts)`. A curve:
 * no op; the picks of its one row (sketches and curves by statement, edges
 * by viewport address) in pick order, which is the order the statement
 * writes them in and the curve is walked in — the run starts at the first
 * piece's free end. The answer holds one curve per run: pieces that do not
 * touch are several. The server refuses a row with no pick, or a face in it
 * ("Invalid curve pieces"); the engine refuses pieces that fork ("curve:
 * the pieces branch at (x, y, z); a curve cannot fork.") and a statement
 * that holds no curve ("curve: piece N is a solid; pick the edges to use.")
 * as `surface` refusals.
 */
export type CompositeCurveGhostRequest = {
  feature: 'curve';
  parts: GhostOperandRef[];
};

/**
 * The thicken dialog on the ghost wire — `thicken(thickness, surfaces)`.
 * The surfaces row's picks in pick order (a surface whole by statement, a
 * face of a surface or of a solid by viewport address), the thickness — a
 * number or an expression the server resolves where the statement sits, its
 * sign the side (positive along the faces' normals) — whether it goes half to
 * each side, and the operation: the solid comes back drawn as removed
 * material for `'remove'`, as added material for `'add'` and `'new'`. No
 * scope: the preview draws the thick shape, not the boolean. An edit sends
 * the edited statement's call site (`exclude`), so the surface the applied
 * statement consumed is read as the surface it was.
 *
 * The server refuses a malformed request (400 "Invalid thickness", "Invalid
 * thicken surfaces" — an edge among the picks —, "Invalid op", "Invalid
 * exclude reference"), picks the rendered scene no longer holds (422,
 * unmarked) and a value it cannot evaluate (200, `success: false`); the
 * engine's refusals — a zero thickness, a thickness past the surface's
 * tightest bend, a closed surface, a whole solid, a solid it could not
 * build — come back as `surface` refusals.
 */
export type ThickenGhostRequest = {
  feature: 'thicken';
  op: FeatureOpKind;
  thickness: ValueExpr;
  symmetric: boolean;
  surfaces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The offset surface dialog on the ghost wire — `offset(distance,
 * ...faces)` outside a sketch. A surface: no op; its distance — a number or
 * an expression the server resolves where the statement sits, its sign the
 * side (positive along the faces' normals), zero a copy of the faces — and
 * the faces row's picks in pick order (a surface whole by statement, a face
 * of a surface or of a solid by viewport address). An edit sends the edited
 * statement's call site (`exclude`), so the faces are read as they were just
 * before it.
 *
 * The server refuses a malformed request (400 "Invalid offset distance",
 * "Invalid offset faces" — no pick, or an edge among them —, "Invalid
 * exclude reference"), picks the rendered scene no longer holds (422,
 * unmarked) and a value it cannot evaluate (200, `success: false`); the
 * engine's refusals — a distance past the faces' tightest bend, an offset
 * it could not make — come back as `surface` refusals. A success draws the
 * offset as `surface` bodies.
 */
export type OffsetSurfaceGhostRequest = {
  feature: 'offset-surface';
  distance: ValueExpr;
  faces: GhostOperandRef[];
  exclude?: { filePath: string; line: number };
};

/**
 * The fill dialog on the ghost wire — `fill(...boundary)`. Its operation —
 * joined to the surfaces whose rim it runs along (`'add'`, the default when
 * omitted) or kept a surface of its own (`'new'`, which checks no join);
 * the boundary row's picks in pick order, each one piece of the loop (a
 * sketch, a curve or an edge selection by its statement, an edge by its
 * viewport address); how the fill meets the faces beside it; the faces to
 * be continuous with — none matches the faces along a surface's rim, as the
 * build does — and the guides, curves as the boundary's and vertices. An
 * edit sends the edited statement's call site (`exclude`), so the bodies
 * beside the boundary are read as they were just before it.
 *
 * The server refuses a malformed request (400 "Invalid fill picks" — no
 * boundary, or a pick of a kind its row does not take —, "Invalid fill
 * continuity", "Invalid op", "Invalid exclude reference") and picks the
 * rendered scene no longer holds (422, unmarked); the engine's refusals —
 * an open boundary with its two open ends, several loops, a surface it
 * could not fit — come back as `surface` refusals. A success draws the fill
 * alone as a `surface` body, joined or not, and carries what the build
 * would warn of ({@link fetchFeatureGhostResult}'s `warnings`); a join the
 * build would refuse comes back with it in `approximate`.
 */
export type FillGhostRequest = {
  feature: 'fill';
  op?: FillOpKind;
  boundary: GhostOperandRef[];
  continuity: FillContinuity;
  adjacent: GhostOperandRef[];
  guides: GhostGuideRef[];
  exclude?: { filePath: string; line: number };
};

/** How a fill meets the faces beside its boundary: position (the default), tangent or curvature. */
export type FillContinuity = 'g0' | 'g1' | 'g2';

/**
 * What a fill does beside the surfaces whose rim it runs along: joins them
 * (`'add'`, the default, which writes no chain) — one surface, a solid once
 * that closes them — or keeps a surface of its own (`'new'`, `.new()`). A
 * fill removes nothing.
 */
export type FillOpKind = Extract<FeatureOpKind, 'add' | 'new'>;

/**
 * What happens to the gap a delete face leaves: the faces around it grown
 * until they close it (heal, the default), one new face per opening (cap),
 * or nothing (open). The order of the dialog's tabs.
 */
export type DeleteFaceMode = 'heal' | 'cap' | 'open';

/** The delete face modes, in the order of the dialog's tabs; the first is the default, which the statement leaves out. */
export const DELETE_FACE_MODES: readonly DeleteFaceMode[] = ['heal', 'cap', 'open'];

/**
 * The delete face dialog on the ghost wire — `deleteFace(...faces)`. A
 * modifier: no op; the faces row's picks in pick order (a face of a solid
 * or a surface by its viewport address, a statement naming faces by its
 * call site) and the mode, heal when omitted. An edit sends the edited
 * statement's call site (`exclude`), so the bodies are read as they were
 * just before it.
 *
 * An empty row previews nothing (a success with no bodies). The server
 * refuses a malformed request (400 "Invalid delete face picks" — an edge
 * among them —, "Invalid delete face mode", "Invalid exclude reference")
 * and picks the rendered scene no longer holds (422 "Those picks are not in
 * the rendered scene.", unmarked); a build it cannot make otherwise comes
 * back as a `surface` refusal. A success draws the faces to delete as
 * `remove` bodies, the caps (cap) as `surface` bodies and the rim (open) as
 * `wire` bodies. A build the engine refuses — a heal missing some faces of
 * the feature, an opening no face fits, a band between two rims (cap),
 * every face of a body — is still a success, the faces alone, with the
 * refusal in `approximate` ({@link fetchFeatureGhostResult}).
 */
export type DeleteFaceGhostRequest = {
  feature: 'delete-face';
  faces: GhostOperandRef[];
  mode: DeleteFaceMode;
  exclude?: { filePath: string; line: number };
};

/**
 * One guide of a fill on the ghost wire: a curve as a pick of a curve row is
 * ({@link GhostOperandRef}), or a vertex by its viewport address, read as
 * the point it lies at.
 */
export type GhostGuideRef =
  | GhostOperandRef
  | { kind: 'vertex'; shapeId: string; index: number };

/**
 * A direction slot on the ghost wire, flat like every ref on that wire: the
 * axis forms of {@link GhostAxisRef} — a world axis, an `axis()` statement,
 * a connector, a picked straight edge — plus the plane forms, each standing
 * for its normal: an origin plane, a `plane()` statement, a picked planar
 * face. A kept statement's own direction resolves to one of these before it
 * ships. Mirrors the server's `GhostDirectionRef`.
 */
export type GhostDirectionRef =
  | GhostAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * One pick of a curve or surface operand row on the ghost wire: a whole
 * object by its statement's call site — a surface for a surface row, a
 * sketch or a curve for a curve row (and, on the intersection's second row,
 * a `plane()`) — or an edge (curve row) or a face (surface row) of a body by
 * its viewport address, or one curve's edges as one pick (curve row,
 * {@link EdgesRef}). A keep chip resolves to one of these client-side.
 */
export type GhostOperandRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number }
  | EdgesRef;

/**
 * The edges of one curve picked as one, in a curve or a guide row: one curve
 * of a curve object that holds several (the two loops of an intersection),
 * every edge of its wire by the wire's shapeId and each edge's index in it.
 * One pick — one element of an ordered row, where each lone edge is an
 * element of its own — written as the one selector that names the curve
 * through its object (`ic.edges(edge().open())`, else `ic.edges(1, 2)`),
 * the object's statement bound when it has no variable. Mirrors the
 * server's `EdgesInput`; the ghost wire takes it too, as those edges.
 */
export type EdgesRef = { kind: 'edges'; shapeId: string; indices: number[] };

/**
 * The helix source slot, flattened to what the kernel can resolve without
 * reading code. The first four are the axis family {@link GhostAxisRef} uses
 * — a picked edge is `axis-edge` because the dialog writes it as
 * `axis(<edge>)`. The last two are the helix's own: the From-face tab's
 * cylindrical/conical face, and a bare edge source, which only an edit dialog
 * over a hand-written `helix(select(edge()))` produces — that coils in the
 * edge's own frame, not around it as an axis. As everywhere else, a keep chip
 * resolves to one of these client-side, so "keep" never travels.
 */
export type GhostHelixSourceRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | { kind: 'axis'; filePath: string; line: number }
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  | { kind: 'axis-edge'; shapeId: string; index: number }
  | { kind: 'edge'; shapeId: string; index: number }
  | { kind: 'face'; shapeId: string; index: number };

/**
 * The repeat dialog on the ghost wire, and the one feature whose ghost builds
 * nothing at all: the instances it places are the target features themselves,
 * moved. What comes back is each target's own meshes, stamped at every
 * instance transform — honest about where the pattern lands, approximate about
 * the result, exactly as a pattern preview should be (a repeated cut shows its
 * tool body at each new place, not the material it takes away).
 *
 * As everywhere else on this wire, the slots arrive resolved: targets as call
 * sites, the axes and the mirror plane as the kernel can read them, so "keep
 * the current axis" never travels.
 */
export type RepeatGhostRequest = {
  feature: 'repeat';
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The timeline rows being replayed, by call site. */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular and rotate: one. Mirror: none. */
  axes: GhostAxisRef[];
  /** The mirror plane; null for every other kind. */
  plane: GhostPlaneRef | null;
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the pattern on the original instead of starting there — the flag, or an expression the preview evaluates to one. */
  centered: boolean | FeatureExprValue;
  /** Circular: instances around the axis, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to distribute, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /** Rotate: how far the single clone turns, in degrees. */
  angle: ValueExpr | null;
};

/**
 * One linear direction on the ghost wire: how many instances, and how far
 * apart — either directly (`offset`) or as the span they share (`length`), the
 * two forms the dialog's spacing mode writes. Shared with the copy, which
 * states a direction exactly as the repeat does.
 */
export type GhostRepeatDirection = {
  count: ValueExpr;
  offset: ValueExpr | null;
  length: ValueExpr | null;
};

/**
 * The copy dialog on the ghost wire — the repeat's quieter twin. Where a
 * repeat *replays* the features it names, `copy()` clones the bodies its
 * targets already hold and moves them, so what comes back is those bodies
 * stamped at every instance transform: whole, a boss fused into its plate
 * included, because that fused body is exactly what the apply clones.
 *
 * As everywhere else on this wire the slots arrive resolved — targets as call
 * sites, the axes as the kernel can read them — so "keep the current axis"
 * never travels.
 */
export type CopyGhostRequest = {
  feature: 'copy';
  /**
   * `pattern` is "Along a repeat" (`copy(holes, bolt)`): the copies land on
   * the repeat's own instances, read off it by the kernel — the axes,
   * directions, count, sweep and skip stay empty.
   */
  kind: 'linear' | 'circular' | 'pattern';
  /**
   * The statements being copied, by call site: solid-bearing ones, stamped,
   * and `connector()` statements, whose copies come back as
   * {@link GhostFrame}s.
   */
  targets: { filePath: string; line: number }[];
  /** Linear: one per direction (1–2). Circular: one. */
  axes: GhostAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there — the flag, or an expression the preview evaluates to one. */
  centered: boolean | FeatureExprValue;
  /** Circular: instances around the axis, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /**
   * Instances the copy leaves out, one index per direction (circular carries
   * a single index each); empty skips none. Plain numbers, never expressions
   * — the dialog's Skip field takes literal positions.
   */
  skip: number[][];
  /** Pattern only: the `repeat()` the copies follow, by call site. */
  pattern?: { filePath: string; line: number };
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror on the ghost wire — the copy's reflected sibling: the target
 * solids' own bodies stamped once, under the one reflection matrix the apply
 * itself will use. The originals are never drawn; they are the geometry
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
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The split on the ghost wire: the cut the statement would part the bodies
 * along, sized to them — drawn first, with its front (`plane: {normal,
 * center}`), a curve as `kind: 'wire'` — then the pieces: a solid's dropped
 * side in the cut's red (its kept pieces are the geometry already on
 * screen); a surface's kept pieces as `kind: 'surface'`, its dropped ones
 * red (`remove`); a solid's faces divided in place as the cut's edges on
 * them, `kind: 'wire'`. A cut that would divide none of the faces answers
 * the build's warning (`warnings`). What the build refuses is a refusal
 * the dialog says (`surface: true`): a surface or a curve given a solid,
 * a side kept on a solid's faces, and a statement of the other tab's kind
 * (a solid in the Face tab, a surface in the Solid tab).
 */
export type SplitGhostRequest = SplitGhostCut & SplitGhostTargets & {
  feature: 'split';
  /** The pieces the split keeps — a side, or a reference or an expression the preview resolves to one. */
  keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The cut of a split preview, named once: `plane` — the plane to cut along
 * or the sketched edge seeding the cut — or `cut`, the cut row's picks of a
 * surface or a curve (a surface, a curve or a sketch by statement, faces
 * alone or edges alone by viewport address), read as the build reads its
 * cut argument: faces all flat on one plane stand for that plane.
 */
export type SplitGhostCut =
  | { plane: GhostPlaneRef; cut?: undefined }
  | { cut: GhostOperandRef[]; plane?: undefined };

/**
 * A split preview's targets, in the dialog's tab (`mode`): the Solid tab's
 * solid statements by call site — empty for every solid in the scene, the
 * mode left out reading as solid; the Face tab's surface-row picks — a
 * surface or a face selection by statement, faces of solids and surfaces
 * by viewport address — at least one.
 */
export type SplitGhostTargets =
  | { mode?: 'solid'; targets: { filePath: string; line: number }[] }
  | { mode: 'face'; targets: GhostOperandRef[] };

/**
 * The rotate on the ghost wire — the transform sibling of the mirror: the
 * target solids' own bodies stamped once, under the one rotation matrix the
 * apply itself will use. The copy flag never travels — either way the stamp
 * is where the bodies land.
 */
export type RotateGhostRequest = {
  feature: 'rotate';
  /** The solid-bearing statements being rotated, by call site. */
  targets: { filePath: string; line: number }[];
  /** The axis to rotate around. */
  axis: GhostAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The translate on the ghost wire — the rotate's straight-line sibling: the
 * target solids' own bodies stamped once, under the translation the apply
 * itself will use. A zero translation still stamps them, where they stand, so
 * the dialog can slide them under its gizmo from the first drag. The copy
 * flag never travels — either way the stamp is where the bodies land.
 */
export type TranslateGhostRequest = {
  feature: 'translate';
  /** The solid-bearing statements being moved, by call site. */
  targets: { filePath: string; line: number }[];
  /** The distance along X, Y and Z. */
  translation: Translation;
  /**
   * Edit mode: the edited statement's own call site. The scene holds the
   * applied statement mid-edit; the kernel reads the targets as of just
   * before it, so the ghost never draws the statement's own result.
   */
  exclude?: { filePath: string; line: number };
};

/**
 * The mirror dialog's plane slot on the ghost wire — the plane sibling of
 * {@link GhostAxisRef}, flattened to what the kernel can resolve without
 * reading code: an origin plane, a `plane()` statement's call site, or a
 * picked face's `{shapeId, index}`. The keep chip resolves to one of the three
 * before it ships, so "keep" itself never travels.
 */
export type GhostPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'plane'; filePath: string; line: number }
  | { kind: 'face'; shapeId: string; index: number }
  /** A sketched edge by its statement's call site inside its sketch — the split dialog's seed. */
  | { kind: 'sketchEdge'; filePath: string; line: number; column?: number };

/**
 * The plane dialog on the ghost wire, and the second feature (after the helix)
 * that puts no material anywhere: a construction plane adds nothing and removes
 * nothing, so what comes back is the quad `plane()` renders — drawn in the same
 * yellow the settled plane wears, normal arrow and all.
 *
 * The bases arrive resolved and in argument order, one for the offset and edge
 * forms and two for a mid plane; as everywhere else on this wire, a keep chip
 * resolves to its statement or its pick before it ships.
 */
export type PlaneGhostRequest = {
  feature: 'plane';
  type: 'offset' | 'mid' | 'edge';
  bases: GhostPlaneBaseRef[];
  /** Offset along the base normal; null when the field is empty. */
  offset: ValueExpr | null;
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around: the plane's own, or the world's — or a reference or an expression the preview resolves to one. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Edge form: the normalized 0–1 position along the curve. */
  position: ValueExpr | null;
};

/**
 * The axes a plane's rotations turn around: its own X, Y and normal (`local`,
 * the statement's default) or the fixed world X, Y and Z (`world`).
 */
export type PlaneRotationAxes = 'local' | 'world';

/**
 * The plane dialog's base slot on the wire. The first three are the mirror
 * plane's family ({@link GhostPlaneRef}) — an origin plane, a `plane()`
 * statement's call site, a picked face's `{shapeId, index}`. The last two are
 * the edge form's own: a picked edge, and a statement drawing a single curve (a
 * helix, or a sketch holding one curve).
 */
export type GhostPlaneBaseRef =
  | GhostPlaneRef
  | { kind: 'wire'; filePath: string; line: number }
  | { kind: 'edge'; shapeId: string; index: number };

/**
 * The 2D offset dialog on the ghost wire — the first sketch-op ghost, and the
 * third feature (after the helix and the plane) that puts no material
 * anywhere: what an `offset()` adds is curves, so what comes back is the
 * offset wires themselves, drawn in the ghost wire's blue.
 *
 * The targets are the dialog's picked sketch edges, exactly as the apply
 * addresses them (1 shapeId = 1 edge, no sub refs in 2D). An empty list is
 * the `offset(d)` whole-sketch form, which only an edit dialog produces —
 * for a statement that names no targets of its own.
 */
export type OffsetGhostRequest = {
  feature: 'offset';
  /** Signed offset distance — an expression resolves server-side. */
  distance: ValueExpr;
  /** `.close()` — cap an open offset back onto its source with two straight edges. */
  close: boolean;
  /** The picked sketch edges (1 shapeId = 1 edge); empty offsets the whole sketch. */
  entities: SketchApplyEntity[];
};

/**
 * The 2D fillet dialog on the ghost wire — keyed `fillet2d` because plain
 * `fillet` already names the 3D band ghost. What comes back is only the new
 * corner arcs, in the ghost wire's blue: the trimmed survivors lie on the
 * sketch's own lines, so ghosting them would just repaint the profile — the
 * arcs ARE the change. Targets travel as on the apply path (1 shapeId =
 * 1 edge, no sub refs in 2D); an empty list is the `fillet(r)` whole-sketch
 * form, which only an edit dialog produces.
 */
export type Fillet2DGhostRequest = {
  feature: 'fillet2d';
  /** Corner radius — an expression resolves server-side. Positive. */
  radius: ValueExpr;
  /** The picked sketch edges (1 shapeId = 1 edge); empty fillets the whole sketch. */
  entities: SketchApplyEntity[];
};

/**
 * The in-sketch copy dialog on the ghost wire — keyed `copy2d` because plain
 * `copy` already names the 3D body-stamping ghost. Like its 3D twin it builds
 * nothing: the clones a `copy()` places inside a sketch are its targets' own
 * curves, moved, so what comes back is those curves stamped at each instance
 * transform, drawn in the ghost wire's blue. Targets travel as on the apply
 * path (1 shapeId = 1 edge), each pick standing for its whole producing
 * primitive; an empty list is the target-less (whole sketch) statement form,
 * which only an edit dialog produces.
 */
export type Copy2DGhostRequest = {
  feature: 'copy2d';
  kind: 'linear' | 'circular';
  /** The picked sketch edges; empty copies the whole active sketch. */
  entities: SketchApplyEntity[];
  /** Linear: one per direction (1–2). Circular: none — the center serves. */
  axes: GhostSketchAxisRef[];
  /** Linear: count and spacing per direction, parallel to {@link axes}. */
  directions: GhostRepeatDirection[];
  /** Linear: center the copies on the original instead of starting there. */
  centered: boolean;
  /** Circular: the rotation center, in sketch coordinates. */
  center: [ValueExpr, ValueExpr] | null;
  /** Circular: instances around the center, the original included. */
  count: ValueExpr | null;
  /** Circular: the whole sweep to divide, or the step between neighbours. */
  sweep: { mode: 'angle' | 'offset'; value: ValueExpr } | null;
  /**
   * Instances the copy leaves out, one index per direction (circular carries
   * a single index each); empty skips none. Plain numbers, never expressions
   * — the dialog's Skip field takes literal positions.
   */
  skip: number[][];
};

/**
 * The 2D copy dialog's direction slot on the ghost wire: a sketch-plane axis
 * from a click on the sketch's X or Y datum axis (`xAxis()`), or a picked
 * sketch line's shapeId — the pick the apply writes as `axis(<var>)`. A kept
 * statement axis only travels once it reads back as a datum form; a kept
 * `axis(v)` text is unaddressable and draws no ghost.
 */
export type GhostSketchAxisRef =
  | { kind: 'local'; axis: 'x' | 'y' }
  | { kind: 'edge'; shapeId: string };

/**
 * The in-sketch mirror dialog on the ghost wire — keyed `mirror2d` because
 * plain `mirror` already names the 3D body-reflecting ghost. Like the 2D
 * copy it builds nothing: the reflection a `mirror()` places inside a sketch
 * is its targets' own curves through one mirror matrix, so what comes back
 * is those curves stamped once, reflected, in the ghost wire's blue. Targets
 * travel as on the apply path (1 shapeId = 1 edge), each pick standing for
 * its whole producing primitive; an empty list is the target-less (whole
 * sketch) statement form, which only an edit dialog produces. The axis is
 * the copy dialog's direction slot: a sketch-plane datum, or a picked line.
 */
export type Mirror2DGhostRequest = {
  feature: 'mirror2d';
  /** The picked sketch edges; empty mirrors the whole active sketch. */
  entities: SketchApplyEntity[];
  /** The line to reflect across. */
  axis: GhostSketchAxisRef;
};

/**
 * One element of a custom feature's picked value, as the ghost addresses
 * it: a statement by call site, faces or edges picked in the viewport (all
 * of a value's picks one element, as the apply writes them in one
 * selector), or a world axis or an origin plane. A kept chip travels as
 * whichever of these it resolved to.
 */
export type GhostCustomRef =
  | { kind: 'statement'; filePath: string; line: number }
  | { kind: 'entities'; entities: { shapeId: string; index: number; kind: 'edge' | 'face' }[] }
  | { kind: 'standard'; name: 'x' | 'y' | 'z' | 'xy' | 'xz' | 'yz' }
  /** A connector by its statement — a copy by its seed's statement and its slot. */
  | { kind: 'connector'; filePath: string; line: number; slot?: number }
  /** A vertex picked in the viewport: a point value's. */
  | { kind: 'point'; shapeId: string; index: number }
  /** A face or an edge picked in the viewport and the point taken on it: an anchor value's. */
  | { kind: 'anchor'; entity: { shapeId: string; index: number; kind: 'edge' | 'face' }; anchor: ConnectorAnchor }
  /** Edit mode: the edited statement's own element of the value, by position — as its feature built it. */
  | { kind: 'kept'; index: number };

/**
 * A custom feature's ghost: the feature by its catalog id, the values as
 * the form holds them (a value left out takes its default) and one ref per
 * picked element. The engine builds the feature's class from them.
 */
export type CustomGhostRequest = {
  feature: 'custom';
  id: string;
  values: Record<string, ValueExpr | boolean | string | FeatureListValue | FeatureRefValue | FeatureExprValue>;
  refs: Record<string, GhostCustomRef[]>;
  operation: FeatureOpKind | null;
  /** Edit mode: the edited statement's call site — the ghost reads the scene as it stood before it. */
  exclude?: { filePath: string; line: number };
};

/**
 * One ghost body, in the mesh wire format the scene's solids already use.
 * `kind` overrides the overlay's per-dialog color for this body alone: a
 * fillet's picks can take material away at one edge and put it back at the
 * next, so one answer carries both. The swept features leave it unset.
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
   * A construction plane's own frame — its normal, and the point its quad is
   * centered on. Only the plane ghost carries it; the overlay draws the normal
   * arrow from these, exactly as a rendered `plane()` draws its own.
   */
  plane?: { normal: Vec3Data; center: Vec3Data };
};

/**
 * One connector frame a ghost places — a copy of a connector, where the copy
 * would put it — in the four vectors a rendered connector serializes, so the
 * overlay draws it with the connector's own triad.
 */
export type GhostFrame = {
  origin: Vec3Data;
  xDirection: Vec3Data;
  yDirection: Vec3Data;
  normal: Vec3Data;
};

/** Everything one ghost answer draws: bodies, and the connector frames a copy places. */
export type GhostGeometry = {
  solids: GhostSolid[];
  frames: GhostFrame[];
};

/**
 * Where a ghost's dialog values are read. A value names variables the way
 * its statement will: an edited statement at its own call site
 * (`'statement'`), a created one at the end of the callback body it lands in
 * (`'append'`, at the site of that `part()` or `sketch()` call). So `depth`
 * resolves to the `param()` of the part the statement lives in, and a
 * sketch's own `const`s shadow the part's. Null reads the file's top level.
 */
export type GhostValueScope = {
  kind: 'statement' | 'append';
  filePath: string;
  line: number;
  column: number;
};

/**
 * A feature dialog's value scope: the statement it edits, or — creating —
 * the end of the timeline's active part, where the new statement lands. The
 * same part {@link getScopeVariables} lists the value fields' variables
 * from, so every name a field offers resolves in the ghost too. Null with no
 * part active: the statement lands at the file's top level.
 */
export function featureGhostScope(editTarget: FeatureEditTarget | null): GhostValueScope | null {
  if (editTarget) {
    return statementGhostScope(editTarget);
  }
  const part = currentActivePart();
  return part ? { kind: 'append', filePath: part.filePath, line: part.line, column: part.column } : null;
}

/**
 * A sketch op's value scope: the statement it edits, or — creating — the end
 * of the active sketch's body, where the sketch's own names are visible
 * too. Null with no sketch to append to.
 */
export function sketchGhostScope(
  editTarget: FeatureEditTarget | null,
  sketch: SketchSourceRef | null,
): GhostValueScope | null {
  if (editTarget) {
    return statementGhostScope(editTarget);
  }
  return sketch ? { kind: 'append', filePath: sketch.filePath, line: sketch.line, column: sketch.column } : null;
}

function statementGhostScope(target: FeatureEditTarget): GhostValueScope {
  return { kind: 'statement', filePath: target.filePath, line: target.line, column: target.column };
}

/**
 * The bodies the dialog's current values would produce, meshed server-side.
 * Null whenever there is nothing to draw — an unresolvable expression, an
 * empty profile, a scene that moved on — so callers just clear the overlay.
 * `onNotice` hears the one kind of refusal worth reading out, for a dialog
 * that draws the bodies and says that reason ({@link fetchFeatureGhostResult}
 * answers it beside them). An abort propagates, matching the
 * statement-preview fetch.
 */
export async function fetchFeatureGhost(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
  onNotice?: (notice: string) => void,
): Promise<GhostSolid[] | null> {
  const result = await fetchFeatureGhostResult(request, valueScope, signal);
  if (result.notice !== null) {
    onNotice?.(result.notice);
  }
  return result.solids;
}

/**
 * The same bodies, plus the one kind of refusal worth reading out loud.
 *
 * Nearly every ghost refusal is ordinary — a scene that moved on, a pick gone
 * stale, an expression the server can't evaluate — and dialogs simply clear
 * on those ({@link fetchFeatureGhost}); saying so per keystroke would be
 * noise. `notice` carries only a refusal the server marked as a **limit the
 * user can act on** (the repeat's cap on how many instances it draws, where a
 * silently blank viewport reads as a bug), and is null for everything else.
 * `paused` is set when the build ran over the live preview's time limit —
 * why, to say so — and the dialog stops asking until the user does.
 */
export async function fetchFeatureGhostResult(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{
  solids: GhostSolid[] | null;
  frames: GhostFrame[];
  notice: string | null;
  paused?: string;
  /** A custom feature's values its `derive()` fixed from the picks, by name — the dialog locks their rows. Absent when it fixed none. */
  derived?: Record<string, FeatureScalarValue>;
  /** What the build of these values would warn of (a fill that could not reach the continuity asked, a split that divides none of its surfaces), for the dialog to say beside the preview. Absent when there is nothing. */
  warnings?: string[];
  /**
   * The bodies are a stand-in for what the build refuses, in these words (a
   * fill's boundary still open, drawn closed by straight sides): the dialog
   * draws them as feedback, says the refusal beside them, and holds Apply
   * back. Absent for a true preview.
   */
  approximate?: string;
}> {
  const answer = await postFeatureGhost(request, valueScope, signal);
  if ('body' in answer) {
    const body = answer.body;
    const derived = body.derived && typeof body.derived === 'object' && !Array.isArray(body.derived) ? body.derived as Record<string, FeatureScalarValue> : undefined;
    const warnings = Array.isArray(body.warnings) ? (body.warnings as unknown[]).filter((warning): warning is string => typeof warning === 'string') : [];
    return {
      solids: body.solids ?? [], frames: body.frames ?? [], notice: null,
      ...(derived ? { derived } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(typeof body.approximate === 'string' ? { approximate: body.approximate } : {}),
    };
  }
  if ('paused' in answer) {
    return { solids: null, frames: [], notice: null, paused: answer.paused };
  }
  return { solids: null, frames: [], notice: answer.notice };
}

/**
 * The translate's bodies, plus the distances they were stamped at as the
 * statement will read them — a name resolved where the statement sits, which
 * the client's own arithmetic can't always do (a configuration's parameter
 * value). The dialog stands its gizmo on these. Null whenever there is
 * nothing to draw, as for {@link fetchFeatureGhost}.
 */
export async function fetchTranslateGhost(
  request: TranslateGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{ solids: GhostSolid[]; translation: [number, number, number] } | null> {
  const answer = await postFeatureGhost(request, valueScope, signal);
  if (!('body' in answer)) {
    return null;
  }
  const translation: unknown = answer.body.translation;
  if (!Array.isArray(translation) || translation.length !== 3 || !translation.every(Number.isFinite)) {
    return null;
  }
  return { solids: answer.body.solids ?? [], translation: translation as [number, number, number] };
}

/**
 * One round trip to the ghost route: the success body; a `paused` reason
 * when the build ran over the live preview's time limit (a custom
 * feature's) — no geometry, and why, so the dialog pauses its previews; or
 * — for any other refusal — only the notice worth reading out (see
 * {@link fetchFeatureGhostResult}). An abort propagates; any other failure
 * is a silent refusal.
 */
async function postFeatureGhost(
  request: FeatureGhostRequest,
  valueScope: GhostValueScope | null,
  signal: AbortSignal,
): Promise<{ body: any } | { paused: string } | { notice: string | null }> {
  try {
    const res = await engineFetch('api/feature-ghost', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify({ ...request, valueScope }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success === true) {
      return { body };
    }
    if (body?.paused === true) {
      return { paused: typeof body.reason === 'string' ? body.reason : 'Building it took longer than a live preview may.' };
    }
    return { notice: markedGhostRefusal(body) };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { notice: null };
  }
}

/**
 * The reason of a refused preview when the server marks it as one to show,
 * else null. The mark is the answer's `surface` field: "surface this reason
 * in the dialog". It is an older name than surface bodies and has nothing to
 * do with a request's `surface` flag ({@link SurfaceRequestFlag}): a solid's
 * refusal carries it as well, and this is the one place that reads it.
 */
function markedGhostRefusal(body: any): string | null {
  return body?.surface === true && typeof body?.reason === 'string' ? body.reason : null;
}

/** One region of a profile as the picker draws it: its label, name, boundary, pick state and mesh. */
export type SketchRegionEntry = {
  /** A readable label of the boundary — display only; regions that read the same share it. */
  key: string;
  /** Position in the canonical region list — unique, what the overlay toggles a region by. */
  index: number;
  /** The name of the `region()` declaration of the sketch that resolves to this region, or null. */
  name: string | null;
  /** The boundary a pick writes into a declaration; empty when the region cannot be declared from the dialog. */
  items: RegionItemRef[];
  /** The corner a pick writes beside the boundary, for a region its boundary does not tell from another. */
  crossing?: RegionCrossingRef;
  /** One of the request's picks resolved to this region. */
  selected: boolean;
  meshes: SceneObjectMesh[];
};

/**
 * Every closed region of a profile, meshed server-side, with the dialog's
 * current picks marked — the faces the region picker draws over the sketch.
 * Null whenever there is nothing to draw (a profile no longer in the scene);
 * an abort propagates, matching the ghost fetch.
 */
export async function fetchSketchRegions(
  request: { profile: { filePath: string; line: number }; picks: RegionPick[] },
  signal: AbortSignal,
): Promise<SketchRegionEntry[] | null> {
  try {
    const res = await engineFetch('api/sketch-regions', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(request),
    });
    const body = await res.json().catch(() => null);
    return res.ok && body?.success === true ? body.regions ?? [] : null;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  }
}

/** One primitive of the constrained Offset plan, sketch-local, walked along the chain. */
export type SketchOffsetPlanEdge =
  | { kind: 'line'; source: number; start: [number, number]; end: [number, number]; joinNext: 'corner' | 'tangent' | null }
  | {
    kind: 'arc'; source: number; start: [number, number]; end: [number, number]; center: [number, number];
    radius: number; cw: boolean; joinNext: 'corner' | 'tangent' | null;
  }
  | { kind: 'circle'; source: number; center: [number, number]; radius: number; joinNext: null };

/** One connected chain of the plan — `source` indexes the request's entities. */
export type SketchOffsetPlanChain = {
  closed: boolean;
  edges: SketchOffsetPlanEdge[];
  /** Close-ends caps of an open chain: source end → offset end, offset start → source start. */
  caps?: { start: [number, number]; end: [number, number] }[];
};

export type SketchOffsetPlanResult =
  | { ok: true; chains: SketchOffsetPlanChain[]; solids: GhostSolid[] }
  | { ok: false; reason: string };

/**
 * The constrained Offset dialog's plan: the picked edges offset by OCCT with
 * sharp corners, each result edge as the primitive the tool writes (mapped to
 * the pick it follows), and the wires meshed as the ghost. A refusal carries
 * the reason the dialog shows; a network failure is a refusal too.
 */
export async function fetchSketchOffsetPlan(
  request: { entities: SketchApplyEntity[]; distance: number; close: boolean },
  signal: AbortSignal,
): Promise<SketchOffsetPlanResult> {
  try {
    const res = await engineFetch('api/sketch-offset-plan', {
      method: 'POST',
      headers: JSON_HEADERS,
      signal,
      body: JSON.stringify(request),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.success === true && Array.isArray(body.chains)) {
      return { ok: true, chains: body.chains, solids: body.solids ?? [] };
    }
    return { ok: false, reason: body?.reason ?? `Could not plan the offset (${res.status})` };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return { ok: false, reason: 'Could not reach the FluidCAD server' };
  }
}
