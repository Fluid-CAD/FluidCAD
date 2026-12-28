// Feature creates: hole, revolve, helix, the curve and surface tools, sweep,
// wrap, loft, plane, repeat, copy, mirror, split, rotate, translate, boolean,
// colour.

import type { NewVariable, ValueExpr } from './wire';
import { postApplyFeature } from './internal/apply-feature-request';
import type {
  BridgeContinuity,
  DeleteFaceMode,
  EdgesRef,
  FillContinuity,
  FillOpKind,
  PlaneRotationAxes,
  ProjectionKeep,
  ProjectionMode,
  RegionPick,
  SurfaceRequestFlag,
} from './ghost';
import type {
  ApplyFeatureChain,
  ApplyFeatureEntity,
  ApplyFeatureResponse,
  ConnectorAnchor,
  CurvesProfileRef,
  ExtrudeSketchProfileRef,
  SketchSourceRef,
} from './apply-feature';
import type { EditSessionFields, FeatureEditTarget, FeatureOpKind, ScopeTargetRef } from './feature-edit';
import type { FeatureExprValue, FeatureRefValue } from './custom-features';

/** The hole size: a drilled diameter, or a fastener size label ('M6', '1/4', '#10') — a variable's too, written bare. */
export type HoleSizeSpec =
  | { kind: 'diameter'; value: ValueExpr }
  | { kind: 'fastener'; label: string | FeatureRefValue };

/**
 * How a fastener size becomes a diameter: a clearance fit, or the tap drill
 * for a pitch (null = coarse). The fit and the pitch take a variable or an
 * expression in place of the literal; a referenced or computed pitch always
 * writes the argument.
 */
export type HoleFastenerSpec =
  | { type: 'clearance'; fit: 'close' | 'normal' | 'loose' | FeatureRefValue | FeatureExprValue }
  | { type: 'tapped'; pitch: number | FeatureRefValue | FeatureExprValue | null };

/** The entry of the hole; null values read the fastener tables. */
export type HoleStyleSpec =
  | { kind: 'counterbore'; diameter: ValueExpr | null; depth: ValueExpr | null }
  | { kind: 'countersink'; diameter: ValueExpr | null; angle: ValueExpr | null };

/** The hole options the dialog edits, shared by create and edit applies. */
export type HoleOptionValues = {
  size: HoleSizeSpec;
  fastener: HoleFastenerSpec | null;
  style: HoleStyleSpec | null;
  /** Blind depth to the shoulder, or null for through all. */
  depth: ValueExpr | null;
  /** Drill point included angle below the shoulder; null is a flat bottom. */
  tipAngle: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

/**
 * Where a hole starts: an existing connector statement (plus `slot` for one
 * of its copies, `bolt.instance(2)`), a picked vertex (a sketch point
 * exported from its sketch, or a solid vertex named through an edge
 * endpoint), or a face/edge anchor — a new connector inside a part, the
 * bare anchor expression outside one.
 */
export type HolePlacementRef =
  | ({ kind: 'connector'; slot?: number } & SketchSourceRef)
  | { kind: 'vertex'; entity: ApplyFeatureEntity }
  | { kind: 'anchor'; entity: ApplyFeatureEntity; anchor: ConnectorAnchor; name: string };

/**
 * The `.fasten(…)` chain of a clearance hole: the matching tapped hole cut
 * into the next solid along each hole's axis — its pitch (null is the coarse
 * pitch; a variable's name or an expression writes bare), its blind depth
 * from the face it enters that solid through (null is through all) and the
 * drill point angle below that depth (null is a flat bottom).
 */
export type HoleFastenRef = { pitch: number | FeatureRefValue | FeatureExprValue | null; depth: ValueExpr | null; tipAngle: ValueExpr | null };

export type HoleApplyOptions = HoleOptionValues & {
  placements: HolePlacementRef[];
  /** The solid statements the hole's `.scope(…)` names; empty writes no chain. */
  scope: SketchSourceRef[];
  /** The `.fasten(…)` chain; null writes none. */
  fasten?: HoleFastenRef | null;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/** Ask the server to write (or, with `preview`, just render) a hole statement. */
export async function applyHole(options: HoleApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hole',
    size: options.size,
    fastener: options.fastener,
    style: options.style,
    depth: options.depth,
    tipAngle: options.tipAngle,
    newVariables: options.newVariables,
    placements: options.placements,
    scope: options.scope,
    fasten: options.fasten ?? null,
    preview: options.preview,
  }, options.signal);
}

/** An edited placement: a kept argument by position, or a new pick. */
export type HoleEditPlacementRef = { kind: 'verbatim'; sourceIndex: number } | HolePlacementRef;

export type HoleEditOptions = HoleOptionValues & EditSessionFields & {
  /** Full replacement placement list; omitted keeps the statement's own. */
  placements?: HoleEditPlacementRef[];
  /**
   * Full replacement scope list; omitted keeps the statement's own chain,
   * an empty list drops it (back to whole-scene cutting).
   */
  scope?: ScopeTargetRef[];
  /** The `.fasten(…)` chain; omitted keeps the statement's own, null drops it. */
  fasten?: HoleFastenRef | null;
  preview?: boolean;
  signal?: AbortSignal;
};

/** Rewrite the hole statement at `edit` in place. */
export async function applyHoleEdit(
  edit: FeatureEditTarget,
  options: HoleEditOptions,
): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'hole',
    edit,
    expectedStatement: options.expectedStatement,
    before: options.before,
    size: options.size,
    fastener: options.fastener,
    style: options.style,
    depth: options.depth,
    tipAngle: options.tipAngle,
    newVariables: options.newVariables,
    placements: options.placements,
    scope: options.scope,
    fasten: options.fasten,
    preview: options.preview,
  }, options.signal);
}

/** The revolve options the dialog edits, shared by create and edit applies. */
export type RevolveOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Sweep angle in degrees; 360 (the API default) writes no argument. */
  angle: ValueExpr;
  /** `.symmetric()` — the sweep splits equally across the sketch plane. */
  symmetric: boolean;
  /** `.thin()` offsets, or null for a plain revolve. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/**
 * An axis slot's request field, as every axis dialog sends it (revolve,
 * helix, repeat, rotate, copy): a standard world axis, an existing
 * `axis(…)` statement addressed by its source location, a picked edge —
 * synthesized into `axis(<edge selector>)` server-side — or a connector
 * standing for its Z axis through its origin: its `connector()` statement
 * by call site, plus the pattern slot for one of its copies
 * (`bolt.instance(2)`).
 */
export type RevolveAxisRef =
  | { kind: 'standard'; axis: 'x' | 'y' | 'z' }
  | ({ kind: 'axis' } & SketchSourceRef)
  | { kind: 'edge'; entity: ApplyFeatureEntity }
  | ({ kind: 'connector'; slot?: number } & SketchSourceRef);

/**
 * What a direction slot holds, as an apply request names it — one kind per
 * kind of the server's direction spec: the axis forms of
 * {@link RevolveAxisRef} (a world axis, an `axis()` statement or a connector
 * by call site, a picked straight edge), an origin plane, a `plane()`
 * statement by call site, or a picked planar face. The server writes a
 * picked edge or face as its selector; an axis gives its own direction, a
 * plane its normal.
 */
export type DirectionRef =
  | RevolveAxisRef
  | { kind: 'standard-plane'; plane: 'xy' | 'xz' | 'yz' }
  | ({ kind: 'plane' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity };

export type RevolveApplyOptions = RevolveOptionValues & {
  /**
   * The sketch to turn — or, for a surface alone, its curves: one curve
   * object whole or edges of a body, written after the axis and the angle.
   */
  profile: ExtrudeSketchProfileRef | CurvesProfileRef;
  axis: RevolveAxisRef;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a revolve
 * statement sweeping a sketch profile around an axis. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRevolve(options: RevolveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'revolve',
    op: options.op,
    angle: options.angle,
    symmetric: options.symmetric,
    thin: options.thin,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    axis: options.axis,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/**
 * The helix source: the axis inputs (a standard world axis, an axis
 * statement by call site, a picked edge synthesized into `axis(<edge>)`, or
 * a connector) plus a picked cylindrical/conical face — its selector on its
 * own.
 */
export type HelixSourceRef =
  | RevolveAxisRef
  | { kind: 'face'; entity: ApplyFeatureEntity };

/**
 * The helix geometry options the dialog edits, shared by create and edit
 * applies. Every field is optional — null omits its chained method so the
 * helix() API default applies (in face mode, radius/height default from the
 * face).
 */
export type HelixOptionValues = {
  /** Start radius; null uses the API default (20, or a face's radius). */
  radius: ValueExpr | null;
  /** End radius for a tapered (conical) helix; null keeps it cylindrical. */
  endRadius: ValueExpr | null;
  /** Axial rise per turn; null derives it from height and turns. */
  pitch: ValueExpr | null;
  /** Number of full turns; null uses the API default (1). */
  turns: ValueExpr | null;
  /** Total axial height; null uses pitch × turns, or the face's height. */
  height: ValueExpr | null;
  /** Shift the start along the axis; null is no shift. */
  startOffset: ValueExpr | null;
  /** Shift the end along the axis; null is no shift. */
  endOffset: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type HelixApplyOptions = HelixOptionValues & {
  source: HelixSourceRef;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a helix statement
 * — a helical wire around an axis or on a cylindrical/conical face. Same
 * endpoint and response shape as {@link applyFeature}.
 */
export async function applyHelix(options: HelixApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'helix',
    source: options.source,
    radius: options.radius,
    endRadius: options.endRadius,
    pitch: options.pitch,
    turns: options.turns,
    height: options.height,
    startOffset: options.startOffset,
    endOffset: options.endOffset,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One pick of a curve or surface operand row as the apply route takes it:
 * the ghost's {@link GhostOperandRef} with a statement's column, so a row
 * sends one list to both; a sketch entity on its own, and one curve's edges
 * as one pick ({@link EdgesRef}).
 */
export type OperandInputRef =
  | { kind: 'statement'; filePath: string; line: number; column: number }
  | { kind: 'edge' | 'face'; shapeId: string; index: number }
  | EdgesRef
  | SketchEntityRef;

/**
 * One entity of a sketch picked on its own in a curve row — a line, an arc,
 * a spline where its sketch was not taken whole: its sketch's call site and
 * its own statement's. The server exports the entity through the sketch
 * callback's return value and names it there (`s.geometries.l1`). On the
 * ghost wire the same pick is a statement ref at the entity's own line.
 */
export type SketchEntityRef = { kind: 'sketch-entity'; sketch: SketchSourceRef; entity: SketchSourceRef };

/**
 * One element of an operand row an edit replaces, in the order the statement
 * is to hold them: a new pick, or one of the statement's own operands kept
 * as written, by its place in the row (the index into the parsed
 * `<row>Texts`). Every row takes it; the dialogs send it for a row whose
 * elements are kept one by one (a composite curve's pieces), and a list of
 * kept elements alone in the statement's order rewrites nothing.
 */
export type OperandEditRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | OperandInputRef;

/**
 * One pick of a guide row as the apply route takes it: a curve as a pick of
 * a curve row is, or a vertex by its viewport address — the ghost's
 * {@link GhostGuideRef} with a statement's column. A vertex is written as
 * the point it names: a solid's corner as the end of the edge that names it
 * (`e.endEdges(0).start()`), a sketch's vertex as its sketch point
 * (`s.geometries.p1`), exported from the sketch first.
 */
export type GuideInputRef =
  | OperandInputRef
  | { kind: 'vertex'; shapeId: string; index: number };

/** One element of a guide row an edit replaces: a new pick, or one of the statement's own guides kept as written, by its place. */
export type GuideEditRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | GuideInputRef;

export type IntersectionCurveApplyOptions = {
  /** The first row's picks, in pick order: surfaces by statement, faces by viewport address. */
  first: OperandInputRef[];
  /** The second row's picks. */
  second: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an intersection
 * curve — `intersect(first, second)` outside a sketch. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyIntersectionCurve(options: IntersectionCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'intersection-curve',
    first: options.first,
    second: options.second,
    preview: options.preview,
  }, options.signal);
}

export type ProjectedCurveApplyOptions = {
  /** The curve row's picks, in pick order: sketches and curves by statement, edges by viewport address. */
  source: OperandInputRef[];
  /** The surface row's picks: surfaces by statement, faces by viewport address. */
  target: OperandInputRef[];
  mode: ProjectionMode;
  /**
   * The direction, or null to leave `.direction()` out (the normal of the
   * plane the source lies in). Must be null with mode `'normal'`: the server
   * refuses the pair in the engine's words.
   */
  direction: DirectionRef | null;
  keep: ProjectionKeep;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a projected
 * curve — `project(source, target)` outside a sketch, with `.mode('normal')`,
 * `.direction(…)` and `.keep('all')` each written only off its default.
 * Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyProjectedCurve(options: ProjectedCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'projected-curve',
    source: options.source,
    target: options.target,
    mode: options.mode,
    direction: options.direction,
    keep: options.keep,
    preview: options.preview,
  }, options.signal);
}

export type OffsetCurveApplyOptions = {
  /**
   * The distance: a number or an expression, its sign the side (positive to
   * the left of the edges). A literal zero is refused (400) in the engine's
   * words, "offset: the distance is zero.".
   */
  distance: ValueExpr;
  /** The curve row's picks, in pick order: sketches and curves by statement, edges by viewport address. */
  edges: OperandInputRef[];
  /** The surface row's picks — `{ on }`: surfaces by statement, faces by viewport address. */
  on: OperandInputRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an offset curve
 * — `offset(distance, edges, { on: faces })` outside a sketch, each row one
 * pick bare or several as a list. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyOffsetCurve(options: OffsetCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-curve',
    distance: options.distance,
    edges: options.edges,
    on: options.on,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * One end of a bridge as the apply route takes it: the ghost's
 * {@link GhostEndRef} with a curve end's statement column, so an end row
 * sends one value to both. An edge end is written as the edge's selector
 * with `.start()` / `.end()`; a curve end as its variable with `.start()` /
 * `.end()`; a vertex as the point synthesis writes it — a solid's corner
 * `e.sideEdges(…).start()` (send its end's continuity `'g0'` to meet it at
 * its position only), a sketch point `s.geometries.p1`, a sketch line's end
 * `s.geometries.l1.end()` (exported from the sketch by the transform). An
 * edge of a sketch has no selector: send the vertex at its end instead.
 */
export type EndInputRef =
  | { kind: 'edge-end'; shapeId: string; index: number; end: 'start' | 'end' }
  | { kind: 'curve-end'; filePath: string; line: number; column: number; end: 'start' | 'end' }
  | { kind: 'vertex'; shapeId: string; index: number };

export type BridgeApplyOptions = {
  /** Where the bridge starts. */
  from: EndInputRef;
  /** Where it ends. The same pick as `from` is refused (400), "bridge: the two ends are at the same point.". */
  to: EndInputRef;
  /** How it meets its start ('g1' is the default, written as no chain). */
  startContinuity: BridgeContinuity;
  /** How it meets its end. */
  endContinuity: BridgeContinuity;
  /**
   * How far it keeps going straight at its start, against the gap: a number
   * or an expression, not written at 1 (the default). At a start met at
   * `'g0'` it is not written, whatever it holds; elsewhere a literal zero or
   * negative number is refused (400) in the engine's words, "bridge: a
   * magnitude must be greater than zero.".
   */
  startMagnitude: ValueExpr;
  /** The same at its end. */
  endMagnitude: ValueExpr;
  /** Declarations the magnitudes' expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a bridge —
 * `bridge(from, to)` then `.continuity(…)` (left out when both ends are
 * `'g1'`, one value when alike, two when they differ),
 * `.startMagnitude(n)` and `.endMagnitude(n)` (each left out at 1 and at an
 * end met at `'g0'`), named `Bridge n`. Same endpoint and response shape as
 * {@link applyFeature}; a picked edge or vertex the synthesis cannot name
 * is refused (422) in its words.
 */
export async function applyBridge(options: BridgeApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'bridge',
    from: options.from,
    to: options.to,
    startContinuity: options.startContinuity,
    endContinuity: options.endContinuity,
    startMagnitude: options.startMagnitude,
    endMagnitude: options.endMagnitude,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type CompositeCurveApplyOptions = {
  /**
   * The pieces, in pick order — the order the curve is walked in: sketches
   * and curves by statement, edges by viewport address. Each is written as
   * an argument of its own; the same pick twice is written once, where it
   * is first given.
   */
  parts: OperandInputRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a composite
 * curve — `curve(<part>, <part>, …)`, named `Composite Curve n`: a sketch or
 * a curve whole by its statement's variable (a statement no variable names
 * gains a `const`), an edge of a body by a selector of its own. Same
 * endpoint and response shape as {@link applyFeature}; no piece or a face
 * among them is refused (400), an edge the synthesis cannot name (422) in
 * its words.
 */
export async function applyCompositeCurve(options: CompositeCurveApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'curve',
    parts: options.parts,
    preview: options.preview,
  }, options.signal);
}

export type ThickenApplyOptions = {
  /** The operation: fused with what it touches, cut out of the model, or kept as a body of its own. */
  op: FeatureOpKind;
  /**
   * The thickness: a number or an expression, its sign the side (positive
   * along the faces' normals). A literal zero is refused (400) in the
   * engine's words, "thicken: the thickness is zero.".
   */
  thickness: ValueExpr;
  /** `.symmetric()`: half the thickness to each side. */
  symmetric: boolean;
  /** The surfaces row's picks, in pick order: surfaces whole by statement, faces of a surface or a solid by viewport address. */
  surfaces: OperandInputRef[];
  /** The `.scope(…)` solids by statement, 0–16 of them, each once; none for `'new'` (refused, 400). */
  scope?: SketchSourceRef[];
  /** Declarations the thickness's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a thicken —
 * `thicken(thickness, surfaces)`, one pick bare and several as a list, then
 * `.symmetric()`, `.remove()` / `.new()` and `.scope(…)`, each only when set,
 * named `Thicken n`: a surface whole by its statement's variable (an unnamed
 * one gains a `const`), faces by a selector. Same endpoint and response
 * shape as {@link applyFeature}; a face the synthesis cannot name is refused
 * (422) in its words.
 */
export async function applyThicken(options: ThickenApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'thicken',
    op: options.op,
    thickness: options.thickness,
    symmetric: options.symmetric,
    surfaces: options.surfaces,
    scope: options.scope,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type OffsetSurfaceApplyOptions = {
  /**
   * The distance: a number or an expression, its sign the side (positive
   * along the faces' normals); zero copies the faces.
   */
  distance: ValueExpr;
  /** The faces row's picks, in pick order: surfaces whole by statement, faces of a surface or a solid by viewport address. */
  faces: OperandInputRef[];
  /** Declarations the distance's expression field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) an offset
 * surface — `offset(distance, ...faces)` outside a sketch, named `Offset
 * Surface n`: each pick an argument of its own, a surface whole by its
 * statement's variable (an unnamed one gains a `const`), the faces picked
 * on one body together by a selector. Same endpoint and response shape as
 * {@link applyFeature}; a face the synthesis cannot name is refused (422)
 * in its words.
 */
export async function applyOffsetSurface(options: OffsetSurfaceApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'offset-surface',
    distance: options.distance,
    faces: options.faces,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type DeleteFaceApplyOptions = {
  /** The faces row's picks, in pick order: faces of a solid or a surface by viewport address (a statement naming faces by call site). At least one. */
  faces: OperandInputRef[];
  /** What happens to the gap; heal when omitted, which writes no `.mode()`. */
  mode?: DeleteFaceMode;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a delete face —
 * `deleteFace(...faces)`, named `Delete Face n`, then `.mode('cap')` or
 * `.mode('open')`, nothing at heal. The faces picked on one body are
 * written together by a selector, each selector an argument of its own.
 * Same endpoint and response shape as {@link applyFeature}; a pick that is
 * not a face is refused (400 for an edge, 422 "deleteFace takes faces —
 * pick faces only" from the synthesis), and a face the synthesis cannot
 * name (422) in its words.
 */
export async function applyDeleteFace(options: DeleteFaceApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'delete-face',
    faces: options.faces,
    mode: options.mode,
    preview: options.preview,
  }, options.signal);
}

export type FillApplyOptions = {
  /** The boundary row's picks: sketches and curves whole by statement, edges of a surface or a solid by viewport address. At least one. */
  boundary: OperandInputRef[];
  /** How the fill meets the faces beside its boundary; position when omitted. */
  continuity?: FillContinuity;
  /** The faces to be continuous with: surfaces and solids whole by statement, faces by viewport address. Not written at position continuity. */
  adjacent?: OperandInputRef[];
  /** The guides, in pick order: sketches and curves whole by statement, edges and vertices by viewport address. */
  guides?: GuideInputRef[];
  /** Joined to the surfaces whose rim it runs along when omitted (`'add'`, no chain); `'new'` writes `.new()`. Anything else is refused (400). */
  op?: FillOpKind;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a fill —
 * `fill(...boundary)`, named `Fill n`, then `.continuity('g1' | 'g2')`,
 * `.adjacent(...faces)`, `.guides(...guides)` and `.new()`, each only when
 * set, the adjacent faces never at position continuity. A sketch or a
 * curve picked whole is written by its statement's variable (an unnamed one
 * gains a `const`), the edges or the faces picked on one body together by a
 * selector, each guide on its own. Same endpoint and response shape as
 * {@link applyFeature}; a pick the synthesis cannot name is refused (422)
 * in its words.
 */
export async function applyFill(options: FillApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'fill',
    boundary: options.boundary,
    continuity: options.continuity,
    adjacent: options.adjacent,
    guides: options.guides,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/** The sweep options the dialog edits, shared by create and edit applies. */
export type SweepOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** `.thin()` offsets, or null for a plain sweep. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** `.extend('start', …)` lead-in before the path, or null for none. */
  extendStart: ValueExpr | null;
  /** `.extend('end', …)` run-out past the path, or null for none. */
  extendEnd: ValueExpr | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
} & SurfaceRequestFlag;

/** A sweep's path as an apply request names it: a wire statement (a sketch, a curve object), or picked edges to synthesize a selector from. */
export type SweepPathRef =
  | ({ kind: 'sketch' } & SketchSourceRef)
  | { kind: 'edges'; entities: ApplyFeatureEntity[]; chains?: ApplyFeatureChain[] };

export type SweepApplyOptions = SweepOptionValues & {
  /**
   * The sketch to sweep — or, for a surface alone, its curves: curve
   * objects, single entities of a sketch or edges of a body, written after
   * the path.
   */
  profile: ExtrudeSketchProfileRef | CurvesProfileRef;
  path: SweepPathRef;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a sweep statement
 * consuming a sketch profile along a path. Same endpoint and response shape
 * as {@link applyFeature}.
 */
export async function applySweep(options: SweepApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'sweep',
    op: options.op,
    thin: options.thin,
    extendStart: options.extendStart,
    extendEnd: options.extendEnd,
    surface: options.surface,
    newVariables: options.newVariables,
    profile: options.profile,
    path: options.path,
    scope: options.scope,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/** The wrap options the dialog edits, shared by create and edit applies. */
export type WrapOptionValues = {
  op: 'add' | 'remove' | 'new';
  /** Pad thickness along the surface normal (always positive). */
  thickness: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
};

export type WrapApplyOptions = WrapOptionValues & {
  /** The sketch to wrap — always bound to a variable (wrap takes it explicitly). */
  sketch: SketchSourceRef;
  /** The target face to wrap onto, synthesized into a face selector. */
  face: ApplyFeatureEntity;
  /** The picked profile regions — declared in the sketch and named in `.region(…)`; empty writes no chain. */
  regions?: RegionPick[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a wrap statement
 * developing a sketch onto a curved face. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyWrap(options: WrapApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'wrap',
    op: options.op,
    thickness: options.thickness,
    newVariables: options.newVariables,
    sketch: options.sketch,
    face: options.face,
    regions: options.regions,
    preview: options.preview,
  }, options.signal);
}

/**
 * One ordered loft profile, one argument of the statement: a sketch (for a
 * surface, any statement holding curves: a curve object too), or a face
 * picked in the 3D view — a solid's — or a surface's single entity of a
 * sketch, written through the sketch, or edges of bodies picked as one
 * profile, written as one selector.
 */
export type LoftProfileRef =
  | ({ kind: 'sketch' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity }
  | SketchEntityRef
  | { kind: 'edges'; entities: ApplyFeatureEntity[] };

/**
 * A `.startCondition()`/`.endCondition()` takeoff constraint; null = none.
 * The type is one of the kernel's two, or a reference or an expression
 * written bare in its place — one that comes to `'none'` previews as no
 * condition, the way the literal reads in the dialog.
 */
export type LoftConditionRef = { type: 'normal' | 'tangent' | FeatureRefValue | FeatureExprValue; magnitude: ValueExpr };

/** A picked vertex or one point retained from a parsed connection. */
export type LoftConnectionPointRef =
  | { kind: 'vertex'; entity: { shapeId: string; sub: { type: 'vertex'; index: number } } }
  | { kind: 'verbatim'; sourceIndex: number; pointIndex: number };

export type LoftConnectionRef =
  | { kind: 'verbatim'; sourceIndex: number }
  | { kind: 'points'; points: LoftConnectionPointRef[] };

export type LoftApplyOptions = SurfaceRequestFlag & {
  op: 'add' | 'remove' | 'new';
  /** `.thin()` offsets, or null for a plain loft. */
  thin: [ValueExpr] | [ValueExpr, ValueExpr] | null;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Ordered profiles — the loft's argument order. */
  profiles: LoftProfileRef[];
  /** Up to two guide-curve sketches (`.guides(…)`); excludes thin mode. */
  guides: SketchSourceRef[];
  startCondition: LoftConditionRef | null;
  endCondition: LoftConditionRef | null;
  /** The solid statements the `.scope(…)` chain names; empty writes no chain. */
  scope?: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
  /** Omitted keeps existing connections on edits; [] removes them. */
  connections?: LoftConnectionRef[];
};

/**
 * Ask the server to write (or, with `preview`, just render) a loft statement
 * over the ordered profiles. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyLoft(options: LoftApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'loft',
    op: options.op,
    surface: options.surface,
    thin: options.thin,
    newVariables: options.newVariables,
    profiles: options.profiles,
    guides: options.guides,
    connections: options.connections,
    startCondition: options.startCondition,
    endCondition: options.endCondition,
    scope: options.scope,
    preview: options.preview,
  }, options.signal);
}

/**
 * One base of a plane request: a standard origin plane, a face/edge picked in
 * the 3D view, or an existing plane feature addressed by its source location.
 */
export type PlaneBaseRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | { kind: 'pick'; entity: ApplyFeatureEntity }
  | ({ kind: 'plane' } & SketchSourceRef)
  /**
   * A single-curve sketch or a helix as the edge-plane base — the statement
   * draws one edge, so the plane builds from the source itself.
   */
  | ({ kind: 'wire' } & SketchSourceRef);

export type PlaneApplyOptions = {
  /** `offset`/`edge` take one base; `mid` takes two. */
  type: 'offset' | 'mid' | 'edge';
  /** Normal offset distance; null renders none. Offset type only. */
  offset: ValueExpr | null;
  /** Rotation in degrees around the X/Y/Z axes ({@link axes}); null renders none. */
  rotateX: ValueExpr | null;
  rotateY: ValueExpr | null;
  rotateZ: ValueExpr | null;
  /** The axes the rotations turn around; `local` renders nothing; an expression writes `axes: <expr>`. */
  rotationAxes: PlaneRotationAxes | FeatureRefValue | FeatureExprValue;
  /** Normalized 0–1 position along the edge (edge type only). */
  position: ValueExpr | null;
  bases: PlaneBaseRef[];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a plane statement
 * over the base(s). Same endpoint and response shape as {@link applyFeature}.
 */
export async function applyPlane(options: PlaneApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'plane',
    type: options.type,
    offset: options.offset,
    rotateX: options.rotateX,
    rotateY: options.rotateY,
    rotateZ: options.rotateZ,
    rotationAxes: options.rotationAxes,
    position: options.position,
    bases: options.bases,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/**
 * The mirror plane of a repeat request: a standard origin plane, an existing
 * plane feature addressed by its source location, or a picked face —
 * synthesized into `plane(<face selector>)` server-side.
 */
export type RepeatPlaneRef =
  | { kind: 'standard'; plane: 'xy' | 'xz' | 'yz' }
  | ({ kind: 'plane' } & SketchSourceRef)
  | { kind: 'face'; entity: ApplyFeatureEntity };

/** One linear direction: its axis plus that direction's count and value. */
export type RepeatDirectionRef = {
  /** The direction's axis — the revolve axis shapes. */
  axis: RevolveAxisRef;
  /** Instance count along this direction, the original included. */
  count: ValueExpr;
  /** Spacing along this direction, read through the shared `spacingMode`. */
  value: ValueExpr;
};

export type RepeatApplyOptions = {
  kind: 'linear' | 'circular' | 'mirror' | 'rotate';
  /** The feature statements being repeated (timeline picks), in order. */
  targets: SketchSourceRef[];
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: RepeatDirectionRef[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** The repeat axis (circular/rotate) — the revolve axis shapes. */
  axis?: RevolveAxisRef;
  /** The mirror plane (mirror only). */
  plane?: RepeatPlaneRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Linear only: center the pattern on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /** Rotate only: rotation angle in degrees. */
  angle?: ValueExpr;
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a repeat
 * statement replaying the target features. Same endpoint and response shape
 * as {@link applyFeature}.
 */
export async function applyRepeat(options: RepeatApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'repeat',
    kind: options.kind,
    targets: options.targets,
    directions: options.directions,
    spacingMode: options.spacingMode,
    axis: options.axis,
    plane: options.plane,
    count: options.count,
    sweep: options.sweep,
    centered: options.centered,
    angle: options.angle,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** A copy's axis: the axis shapes every axis slot takes, a connector among them ({@link RevolveAxisRef}). */
export type CopyAxisRef = RevolveAxisRef;

/**
 * A copy target by call site: a solid-bearing statement (the default), or a
 * `connector()` statement the copy copies as frames.
 */
export type CopyTargetRef = SketchSourceRef & { kind?: 'feature' | 'connector' };

/** One linear copy direction: its axis plus that direction's count and value. */
export type CopyDirectionRef = {
  /** The direction's axis — the revolve axis shapes, or a connector. */
  axis: CopyAxisRef;
  /** Instance count along this direction, the original included. */
  count: ValueExpr;
  /** Spacing along this direction, read through the shared `spacingMode`. */
  value: ValueExpr;
};

export type CopyApplyOptions = {
  /** `pattern` follows a repeat — `copy(holes, bolt)`, connectors only. */
  kind: 'linear' | 'circular' | 'pattern';
  /** The statements being copied (whole-solid and connector picks), in order. */
  targets: CopyTargetRef[];
  /** Pattern only: the `repeat()` statement the copies follow, by call site. */
  pattern?: SketchSourceRef;
  /** Linear directions in axis order — each its own axis, count and value. */
  directions?: CopyDirectionRef[];
  /** Linear spacing semantics shared by every direction. */
  spacingMode?: 'offset' | 'length';
  /** The copy axis (circular) — the revolve axis shapes, or a connector. */
  axis?: CopyAxisRef;
  /** Instance count, original included (circular). */
  count?: ValueExpr;
  /** Circular sweep: total `angle` or per-instance `offset`, in degrees. */
  sweep?: { mode: 'angle' | 'offset'; value: ValueExpr };
  /** Linear only: center the copies on the original instance — the flag, or an expression written bare. */
  centered?: boolean | FeatureExprValue;
  /**
   * Instances to leave out, one index per direction (circular carries a
   * single index each). Omitted writes no `skip` option at all.
   */
  skip?: number[][];
  /** Declarations the dialog's expression fields committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a copy statement
 * cloning the target solids. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyCopy(options: CopyApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'copy',
    kind: options.kind,
    targets: options.targets,
    pattern: options.pattern,
    directions: options.directions,
    spacingMode: options.spacingMode,
    axis: options.axis,
    count: options.count,
    sweep: options.sweep,
    centered: options.centered,
    skip: options.skip,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

export type MirrorApplyOptions = {
  /** The solid-bearing statements being mirrored (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The mirror plane — the repeat mirror's plane shapes. */
  plane: RepeatPlaneRef;
  /** How the reflected bodies land: fused (the default), cut, or standalone. */
  op: 'add' | 'remove' | 'new';
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a mirror
 * statement reflecting the target solids across a plane. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyMirror(options: MirrorApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'mirror',
    targets: options.targets,
    plane: options.plane,
    op: options.op,
    preview: options.preview,
  }, options.signal);
}

/**
 * The cut of a split request when it is a plane or a sketched edge: the
 * mirror's plane shapes, or a sketched edge — the edge statement's call
 * site inside its sketch plus the sketch statement's own, so the server can
 * export the edge through the sketch callback's return value
 * (`s.geometries.l`). A line seeds a plane; a curve seeds the sheet it
 * sweeps out of the sketch.
 */
export type SplitPlaneRef =
  | RepeatPlaneRef
  | { kind: 'sketchEdge'; sketch: SketchSourceRef; line: SketchSourceRef };

/**
 * The cut of a split request, named once: `plane` for a plane or a
 * sketched edge ({@link SplitPlaneRef}); `cut` for a surface or a curve —
 * the cut row's picks, the same list the preview takes: one surface, curve
 * or sketch by statement (written as its variable), or faces alone or edges
 * alone of one body by viewport address (written as their one selector).
 * Several objects, faces of two bodies, faces with edges or a sketch entity
 * are refused; faces all flat on one plane build as that plane.
 */
export type SplitCutRef =
  | { plane: SplitPlaneRef; cut?: undefined }
  | { cut: OperandInputRef[]; plane?: undefined };

export type SplitKeepSide = 'both' | 'front' | 'back';

/** What a split does, as its dialog's tab says (the edit sources' `mode`): cut solids, or divide faces. */
export type SplitMode = 'solid' | 'face';

/**
 * A split request's targets, in the dialog's tab (`mode`, solid when left
 * out): the Solid tab's solid statements (whole-body picks) in order,
 * empty for every solid in scope; or the Face tab's surface-row picks —
 * a surface by statement (written as its variable), faces of solids and
 * surfaces by viewport address (synthesized together into the selectors
 * the engine names them by: `b.endFaces()`, `sp.front()`,
 * `select(face()…)`) — at least one. A statement of the other tab's kind
 * is refused (422) before anything is written; so is an edge in the Face
 * tab and a face in the Solid tab (400).
 */
export type SplitApplyTargets =
  | { mode?: 'solid'; targets: SketchSourceRef[] }
  | { mode: 'face'; targets: OperandInputRef[] };

/** What a split's cut was built as (the edit sources' `cutKind`): a plane, a sketched edge's sheet, a surface or a curve. */
export type SplitCutKind = 'plane' | 'sheet' | 'surface' | 'curve';

export type SplitApplyOptions = SplitCutRef & SplitApplyTargets & {
  /**
   * The pieces the split keeps — a side, or an expression the statement
   * writes bare in its place — written `.keep(side)`, nothing for `both`.
   * A kept side on a solid's faces is the build's refusal.
   */
  keep: SplitKeepSide | FeatureRefValue | FeatureExprValue;
  /** The file the statement lands in. */
  filePath: string;
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a split
 * statement — `split(cut, …targets).keep(side)` — cutting the target
 * solids, or dividing the target faces and surfaces, at a plane, a
 * sketched edge's sweep, a surface or a curve. Same endpoint and response
 * shape as {@link applyFeature}; a surface or a curve given a solid target
 * is written, and its build refuses it.
 */
export async function applySplit(options: SplitApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'split',
    mode: options.mode,
    targets: options.targets,
    plane: options.plane,
    cut: options.cut,
    keep: options.keep,
    filePath: options.filePath,
    preview: options.preview,
  }, options.signal);
}

export type RotateApplyOptions = {
  /** The solid-bearing statements being rotated (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The axis to rotate around — the revolve axis shapes. */
  axis: RevolveAxisRef;
  /** The rotation angle in degrees. */
  angle: ValueExpr;
  /** Keep the originals in place — writes the `true` third argument. */
  copy: boolean;
  /** Declarations the dialog's angle field committed (`myVar = 50`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a rotate
 * statement turning the target solids around an axis. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyRotate(options: RotateApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'rotate',
    targets: options.targets,
    axis: options.axis,
    angle: options.angle,
    copy: options.copy,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The distance along X, Y and Z — `translate()`'s leading arguments. */
export type Translation = [ValueExpr, ValueExpr, ValueExpr];

export type TranslateApplyOptions = {
  /** The solid-bearing statements being moved (whole-solid picks), in order. */
  targets: SketchSourceRef[];
  /** The distance along X, Y and Z. */
  translation: Translation;
  /** Keep the originals in place — writes the `true` after the distances. */
  copy: boolean;
  /** Declarations the dialog's distance fields committed (`gap = 20`). */
  newVariables?: NewVariable[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a translate
 * statement moving the target solids along X, Y and Z. Same endpoint and
 * response shape as {@link applyFeature}.
 */
export async function applyTranslate(options: TranslateApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'translate',
    targets: options.targets,
    translation: options.translation,
    copy: options.copy,
    newVariables: options.newVariables,
    preview: options.preview,
  }, options.signal);
}

/** The three boolean operations — each its own callee, one shared dialog. */
export type BooleanKind = 'fuse' | 'subtract' | 'common';

export type BooleanApplyOptions = {
  kind: BooleanKind;
  /**
   * The solid-bearing statements being combined (whole-solid picks), in
   * argument order — [base, tool] for subtract, two or more for fuse/common.
   */
  targets: SketchSourceRef[];
  /** Render the statement preview without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a boolean
 * statement — `fuse(a, b)`, `subtract(base, tool)` or `common(a, b)` —
 * combining the target solids. Same endpoint and response shape as
 * {@link applyFeature}.
 */
export async function applyBoolean(options: BooleanApplyOptions): Promise<ApplyFeatureResponse> {
  return postApplyFeature({
    feature: 'boolean',
    kind: options.kind,
    targets: options.targets,
    preview: options.preview,
  }, options.signal);
}

/**
 * What a colour paints: whole objects — the solid-bearing statements picked
 * in the viewport, by call site (the dialog's Shape tab) — or picked faces
 * synthesized into selectors like a shell's (the Face tab).
 */
export type ColorPaint =
  | { kind: 'solids'; targets: SketchSourceRef[] }
  | {
    kind: 'faces';
    entities: ApplyFeatureEntity[];
    chains?: ApplyFeatureChain[];
    /** User-edited argument list; replaces the synthesized selectors verbatim. */
    selectorOverride?: string;
  };

export type ColorApplyOptions = {
  /** The CSS colour to write — a hex value, a colour name or an `rgb(…)` string — or the expression computing it. */
  value: string | FeatureExprValue;
  paint: ColorPaint;
  /** Render the statement preview (and, for faces, synthesize the selectors) without applying. */
  preview?: boolean;
  signal?: AbortSignal;
};

/**
 * Ask the server to write (or, with `preview`, just render) a colour
 * statement — `color('#3498db', e)` for whole objects, `color('#3498db',
 * e.endFaces())` for picked faces. Same endpoint and response shape as
 * {@link applyFeature}; a face preview carries the synthesized `args` and
 * their `alternatives` for the expression row.
 */
export async function applyColor(options: ColorApplyOptions): Promise<ApplyFeatureResponse> {
  const paint = options.paint;
  return postApplyFeature({
    feature: 'color',
    value: options.value,
    ...(paint.kind === 'solids'
      ? { targets: paint.targets }
      : { entities: paint.entities, chains: paint.chains, selectorOverride: paint.selectorOverride }),
    preview: options.preview,
  }, options.signal);
}
