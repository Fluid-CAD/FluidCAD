import type { LazyVertex } from "../features/lazy-vertex.js";
import type { PointLike } from "../math/point.js";
import type { FaceFilterBuilder } from "../filters/face/face-filter.js";
import type { EdgeFilterBuilder } from "../filters/edge/edge-filter.js";
import type { Matrix4 } from "../math/matrix4.js";
import type { Axis, AxisLike } from "../math/axis.js";
import type { DirectionInputLike, Plane, PlaneLike } from "../math/plane.js";
import type { NumberParam } from "./param.js";
import type { BucketAccessors, BucketSpecsOf } from "../sdk/feature-buckets.js";

export interface ISceneObject {
  /**
   * Sets a custom display name for this object, overriding the default type-based name.
   * @param value - The display name to assign.
   */
  name(value: string): this;
}

export interface ISketch extends ISceneObject {
  /**
   * Marks the sketch finished. The editor stays in sketch mode while the
   * timeline ends in an open sketch; a closed sketch ends that without a
   * consuming feature, so a profile can be left unconsumed and the model
   * still opens as a 3D scene. The Finish Sketch button adds this chain and
   * removes it again when the sketch is reopened for editing.
   */
  close(): this;
}

export interface LoadOptions {
  /**
   * Asserts the unit the asset's cached geometry is in. Normally unnecessary:
   * imports are cached in mm and `load()` scales them into the loading
   * document's unit automatically. Use it only for assets without trustworthy
   * metadata (a `.brep` copied in by hand, a STEP whose header lied); it
   * overrides the import sidecar. One of `mm`, `cm`, `m`, `in`, `ft`.
   */
  unit?: string;
  /**
   * Whose `imports/` folder the model is read from.
   *
   * - `'package'` (the default): the folder beside the file the call is
   *   written in. In an installed package's file that is the package's own
   *   `imports/`, shipped with it; in a file of your project, the project's.
   *   A package's own model that is missing is an error: it is never looked
   *   for in the project instead.
   * - `'project'`: the project that uses the package, whatever file the call
   *   is written in. A package's part or feature that loads a file name the
   *   model using it passes in reads it this way:
   *   `load(name, { from: 'project' })`.
   *
   * In your project's own files both read the project's `imports/`.
   */
  from?: 'package' | 'project';
}

export interface FontOptions {
  /**
   * Whose files a font file name (`"fonts/Brand.ttf"`) is read from.
   *
   * - `'package'` (the default): beside the file the call is written in. In
   *   an installed package's file that is the package's own font file,
   *   shipped with it; in a file of your project, the project's. A package's
   *   own font file that is missing is an error: it is never looked for in
   *   the project instead.
   * - `'project'`: the project that uses the package, whatever file the call
   *   is written in. A package's part or feature that takes a font file name
   *   from the model using it reads it this way:
   *   `.font(name, { from: 'project' })`.
   *
   * In your project's own files both read the project's file. A family name
   * (`"Arial"`) is looked for in the package's `fonts/` folder, then in the
   * project's, then in the system; `'project'` leaves out the package's.
   */
  from?: 'package' | 'project';
}

export interface ILoadFile extends ISceneObject {
  /**
   * Skip applying colors from the imported file's color metadata sidecar.
   */
  noColors(): this;

  /**
   * Keep only the shapes at the given 0-based indices. Shapes are counted
   * in this order: every solid of the file first, then every surface, then
   * every curve. Combined with {@link exclude} by applying include first,
   * then exclude. Repeated calls accumulate.
   * @param indices - The 0-based indices to keep.
   */
  include(...indices: number[]): this;

  /**
   * Drop the shapes at the given 0-based indices, counted as
   * {@link include} counts them (solids, then surfaces, then curves).
   * Applied after {@link include}. Repeated calls accumulate.
   * @param indices - The 0-based indices to drop.
   */
  exclude(...indices: number[]): this;
}

export interface IBooleanOperation extends ISceneObject {
  /**
   * Additive boolean operation — fuses the result with all intersecting scene objects.
   * Use `.scope()` to target specific objects.
   */
  add(): this;

  /**
   * No boolean operation — keeps the result as a standalone shape,
   * separate from all other scene objects.
   */
  'new'(): this;

  /**
   * Subtractive boolean operation — cuts the result from all intersecting scene objects.
   * Use `.scope()` to target specific objects.
   */
  remove(): this;

  /**
   * Narrows the boolean operation scope to specific target objects.
   * Must be chained after `.add()` or `.remove()`.
   * @param objects - The target objects to operate on.
   */
  scope(...objects: ISceneObject[]): this;
}

/**
 * Scene objects that can be chained with world-space transformations.
 * The chained form `obj.translate(...)` / `obj.rotate(...)` / `obj.mirror(...)`
 * applies the transform to the object's built shapes; it does not create
 * a separate history entry like the free-function `translate()` does.
 *
 * Container objects (sketches, parts, repeat/mirror features) deliberately
 * do not expose this interface — apply transforms to their contents instead.
 */
export interface ITransformable extends ISceneObject {
  /**
   * Composes a 4x4 transformation matrix onto this object. Applied to the
   * object's own shapes after build. Chained calls compose left-to-right:
   * `.translate(T).rotate(R)` applies translation first, then rotation.
   */
  transform(matrix: Matrix4): this;

  /**
   * Translate along X.
   * @param x - Distance along world X.
   */
  translate(x: NumberParam): this;
  /**
   * Translate along X and Y.
   */
  translate(x: NumberParam, y: NumberParam): this;
  /**
   * Translate along X, Y, and Z.
   */
  translate(x: NumberParam, y: NumberParam, z: NumberParam): this;
  /**
   * Translate by a point-like offset in world space.
   */
  translate(offset: PointLike): this;

  /**
   * Rotate by an angle around world Z through the origin.
   * @param angle - Rotation in degrees.
   */
  rotate(angle: NumberParam): this;
  /**
   * Rotate around an axis by an angle.
   * @param axis - The axis to rotate around.
   * @param angle - Rotation in degrees.
   */
  rotate(axis: AxisLike, angle: NumberParam): this;

  /**
   * Mirror across a plane.
   */
  mirror(plane: PlaneLike): this;
  /**
   * Mirror across an axis (primarily useful for 2D geometry).
   */
  mirror(axis: AxisLike): this;
}

/**
 * A plane datum in the scene — what `plane()` returns. `getPlane()` is the
 * one member every plane object shares; it is declared here (rather than
 * leaving the interface empty) so a plane is structurally distinct from a
 * bare `ISceneObject` and overloaded functions such as `mirror()` resolve
 * their `PlaneLike` forms instead of a 2D `line` form.
 */
export interface IPlane extends ISceneObject {
  /** The resolved plane (origin, normal, x-direction) this datum stands for. */
  getPlane(): Plane;
}

/**
 * A saved section view — what `section()` returns. It builds nothing and
 * has no timeline row; the viewer's section menu lists it by name.
 */
export interface ISection extends ISceneObject {
  /** The cut plane before its offset, as built (origin, normal, x-direction). */
  getPlane(): Plane;
}

/**
 * A split — what `split()` returns. Its targets decide what it does:
 * solids (or none, for every solid in scope) are cut into pieces; faces —
 * a face selection, a surface — are divided, a solid's in place and a
 * surface falling apart into surfaces where the cut parts it. What it made
 * are its shapes — the solid pieces, the solid with its faces divided, the
 * surfaces — less what `.keep()` dropped; a feature naming the split as a
 * target reads all of them. The cut is a plane, the surface a sketched
 * edge sweeps, a surface, or a curve lying on the faces it divides.
 *
 * What it made is named by side: `front()` and `back()` are the faces on
 * each side of the cut, `faces()` all of them. Splitting solids, that is
 * every face of each piece, so a feature given one reads whole pieces;
 * dividing faces, the pieces of the target faces — for a surface split
 * whole, every face of each surface it fell into (`thicken(2, sp.back())`
 * uses up the back piece alone, the front one stays with the split). Only
 * whole pieces stand for themselves as another split's cut; a solid's
 * divided faces, or some faces of a surface, are faces, a flat set of them
 * read as its plane like any planar face selection. An index or a face
 * filter narrows a side to the face or piece meant
 * (`sp.front(face().smallest())`). They read what the split made as it
 * made it: a piece a later feature reshapes or moves is that feature's to
 * name.
 */
export interface ISplit extends ISceneObject {
  /** The cut plane as built (origin, normal, x-direction); null when the cut is no plane — the curved surface a sketched curve sweeps, a surface, or a curve. */
  getPlane(): Plane | null;

  /**
   * Which side of the cut stays: `'both'` (the default), `'front'` or
   * `'back'`. Splitting solids, the pieces on the other side are dropped;
   * dividing a surface's faces, the pieces of those faces on the other
   * side are removed and the rest regroups — a trim. A solid's faces keep
   * both sides: removing faces would open the solid, so a side kept there
   * is refused. `front` is the side the plane's normal, a sketched edge's
   * or a curve's right, or a cutting surface's normals point to.
   *
   *     split('yz', body).keep('front');
   *     split(pc, s).keep('back');
   *
   * Replaces the deprecated `{ keep }` options object; naming two different
   * sides through both is refused.
   * @param value - `'both'`, `'front'` or `'back'`.
   */
  keep(value: 'both' | 'front' | 'back'): this;

  /**
   * The faces on the front side of the cut — the side the plane's normal, a
   * sketched edge's or a curve's right, or a cutting surface's normals
   * point to. Splitting solids, every face of each piece on the front;
   * dividing faces, the pieces of the target faces on the front (a target
   * face the cut never reached counts on the side of the pieces it joins).
   * With no argument, all of them; none when `.keep()` dropped that side.
   * @param args - Face indices into the side's faces, or face filters to narrow them by.
   */
  front(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The faces on the back side of the cut, as `front()` reads the front.
   * @param args - Face indices into the side's faces, or face filters to narrow them by.
   */
  back(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Every face the split names, the front side's first: every face of
   * every piece splitting solids; every piece of the target faces dividing
   * faces, those the cut never reached last. With no argument, all of them.
   * @param args - Face indices, or face filters to narrow the faces by.
   */
  faces(...args: (number | FaceFilterBuilder)[]): ISelection;
}

/**
 * An axis datum in the scene — what `axis()` returns. `getAxis()`
 * plays the same structural role here as `getPlane()` does on `IPlane`.
 */
export interface IAxis extends ISceneObject {
  /** The resolved axis (origin, direction) this datum stands for. */
  getAxis(): Axis;
}

/**
 * A face/edge selection — the result of `select(...)` or of lazy accessors
 * like `e.endFaces()` / `e.startEdges(0)` / `rect.edge('top')`. Besides
 * feeding features directly, a selection can reference well-known points on
 * its **first** face or edge; the returned `LazyVertex` re-derives on every
 * render and keeps the underlying geometry's orientation, so
 * `connector('name', e.endFaces().center())` aligns with the face normal.
 */
export interface ISelection extends ISceneObject {
  /**
   * The center of the selection's first face or edge: bounding-box center
   * for a face, circle center for a circular edge or arc, midpoint for any
   * other edge.
   */
  center(): LazyVertex;

  /**
   * The start vertex of the selection's first edge, in the edge's canonical
   * direction (straight edges lean positive along the leading world axis,
   * so re-selections and rebuilds agree). Not available on faces.
   */
  start(): LazyVertex;

  /**
   * The end vertex of the selection's first edge, in the edge's canonical
   * direction. Not available on faces.
   */
  end(): LazyVertex;

  /**
   * A point along the selection's first edge.
   * - `offset('relative', t)` — t from 0 (start) to 1 (end); works on any edge.
   * - `offset('absolute', d)` — d units from the start, or negative for
   *   d units back from the end; straight line edges only.
   */
  offset(mode: "relative" | "absolute", value: number): LazyVertex;
}

export interface ISelect extends ISelection {}

/**
 * What every tool that leaves a curve answers: its edges, and where it
 * starts and ends.
 */
export interface ICurveResult extends ISceneObject {
  /**
   * The edges of the curve, in the order the curve runs. With no argument,
   * all of them.
   * @param args - Edge indices, or edge filters to narrow the edges by.
   */
  edges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The point the curve starts at. When the result is several separate
   * curves, the first one's.
   */
  start(): LazyVertex;

  /**
   * The point the curve ends at. When the result is several separate
   * curves, the first one's.
   */
  end(): LazyVertex;
}

/**
 * The curve where two sets of faces meet: `intersect(first, second)`
 * written outside a sketch. One curve per connected chain of intersection
 * edges; `edges()` lists them curve after curve, each in the order it runs.
 */
export interface IIntersectionCurve extends ICurveResult {}

/**
 * Curves thrown onto faces: `project(source, target)` written outside a
 * sketch. One curve per image chain, each running the same way as its
 * source, images in source order. The options are chained methods, in any
 * order.
 */
export interface IProjectedCurve extends ICurveResult {
  /**
   * How each point travels: `'direction'` (the default), every point along
   * one line, the one `.direction()` gives; `'normal'`, every point to the
   * closest point of the target.
   * @param value - `'direction'` or `'normal'`.
   */
  mode(value: 'direction' | 'normal'): this;

  /**
   * The line every point travels along, for mode `'direction'`. It is a
   * line, not an arrow: the source is projected both ways along it, and
   * `.keep()` decides which images stay. Left out, it is the normal of the
   * plane the source lies in.
   * @param value - `'x'`, `'y'`, `'z'`, an `axis()`, a straight edge or a connector (its Z axis); or `'xy'`, `'xz'`, `'yz'`, a `plane()` or a planar face, for its normal.
   */
  direction(value: DirectionInputLike): this;

  /**
   * Which images stay: `'nearest'` (the default) — along the direction,
   * what the line through each point of the source meets first, so the far
   * side of a body is left out and every stretch of the near side stays; in
   * mode `'normal'`, the image nearest the source — or `'all'`, every image,
   * the far side of a closed body too.
   * @param value - `'nearest'` or `'all'`.
   */
  keep(value: 'nearest' | 'all'): this;
}

/**
 * A curve beside edges at a constant distance, lying on faces:
 * `offset(distance, edges, { on: faces })` written outside a sketch. One
 * curve per chain of the edges, each running the same way as its source, in
 * source order. It has no options beyond its arguments.
 */
export interface IOffsetCurve extends ICurveResult {}

/**
 * A smooth curve between two curve ends: `bridge(from, to)`. One curve of
 * one edge that leaves `from` the way its curve was heading and arrives at
 * `to` heading into its curve. The options are chained methods, in any
 * order.
 */
export interface IBridge extends ICurveResult {
  /**
   * How the bridge meets its ends: `'g0'` position only, `'g1'` tangent
   * (the default), `'g2'` curvature. One value sets both ends; two set the
   * start and the end — `.continuity('g2', 'g0')`. An end that is a plain
   * point only ever matches position, whatever its value; `'g0'` at both
   * ends is a straight line between the two points.
   *
   * The main use of two values: a solid's corner is written as the end of
   * an edge through it (`e.endEdges(0).start()`), so the bridge would
   * continue that edge; `'g0'` at that end matches its position only.
   * @param start - At the start (`from`), or at both ends when it is the only value: `'g0'`, `'g1'` or `'g2'`.
   * @param end - At the end (`to`): `'g0'`, `'g1'` or `'g2'`. Left out, the same as `start`.
   */
  continuity(start: 'g0' | 'g1' | 'g2', end?: 'g0' | 'g1' | 'g2'): this;

  /**
   * How far the bridge keeps going straight before it turns, at its start:
   * 1 by default; larger is fuller, smaller is tighter. Measured against
   * the distance between the two ends, so a magnitude gives the same shape
   * at any scale. It does nothing at a `'g0'` end, and must be greater
   * than zero all the same.
   * @param value - A number greater than zero.
   */
  startMagnitude(value: NumberParam): this;

  /**
   * The same at its end: how far the bridge runs straight into the `to`
   * curve. 1 by default; nothing at a `'g0'` end. Must be greater than
   * zero.
   * @param value - A number greater than zero.
   */
  endMagnitude(value: NumberParam): this;
}

/**
 * Several curves and edges joined into one curve object: `curve(...parts)`.
 * One curve per connected run of the parts, each walked from its first part,
 * the runs in the order of the first part of each; `edges()` lists the
 * edges in that order. It has no options beyond its arguments.
 */
export interface ICompositeCurve extends ICurveResult {}

/**
 * What every tool that leaves a surface answers: its faces, and the edges
 * of its open rim.
 */
export interface ISurfaceResult extends ISceneObject {
  /**
   * The faces of the surface. With no argument, all of them.
   * @param args - Face indices, or face filters to narrow the faces by.
   */
  faces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The edges of the surface's open rim: those that bound one face only.
   * With no argument, all of them.
   * @param args - Edge indices, or edge filters to narrow the edges by.
   */
  boundaryEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A surface at a constant distance from faces: `offset(distance, ...faces)`
 * written outside a sketch, or with a distance of 0 a copy of the faces.
 * One surface per set of faces of one body that share edges, so its
 * `faces()` and `boundaryEdges()` read every surface it made. It has no
 * options beyond its arguments.
 */
export interface IOffsetSurface extends ISurfaceResult {}

/**
 * A surface of one face inside a closed boundary: `fill(...boundary)`.
 * Where the boundary runs along the rim of surfaces, the fill is joined to
 * them: one body, still a surface while it has a rim, a solid once none is
 * left. `faces()` answers the fill's own face and `boundaryEdges()` the rim
 * the result still has: the loop it fills when it stands apart, none for a
 * solid.
 */
export interface IFill extends ISurfaceResult {
  /**
   * How the fill meets the faces beside its boundary: `'g0'` position (the
   * default), `'g1'` tangent, `'g2'` curvature. One level holds for every
   * boundary edge that is matched to a face: a rim edge of a surface is
   * matched to the surface's face beside it; an edge of a solid, which
   * lies between two faces, only to the one listed in `.adjacent()`; a
   * free curve — a sketch, a curve — never. Where the surface cannot reach
   * the level asked, it is built all the same and the statement carries a
   * warning saying so.
   * @param value - `'g0'`, `'g1'` or `'g2'`.
   */
  continuity(value: 'g0' | 'g1' | 'g2'): this;

  /**
   * The faces to be continuous with. Left out, the fill is matched to the
   * face beside every rim edge of a surface. Given, a boundary edge is
   * matched only to a face beside it that is listed — which is how an
   * edge of a solid is matched at all: list the one of its two faces to
   * continue. Listing both is refused. A listed face that lies beside no
   * edge of the boundary is told as a warning. It has no effect with
   * position continuity.
   * @param faces - Selections of faces, or a surface or a solid for all of its faces; lists of those are taken too.
   */
  adjacent(...faces: (ISceneObject | ISceneObject[])[]): this;

  /**
   * Points and curves the fill must pass through, inside its boundary: a
   * peak, a crown line.
   * @param guides - Vertices and sketch points; sketches, curves and selections of edges; lists of those are taken too.
   */
  guides(...guides: (ISceneObject | ISceneObject[])[]): this;

  /**
   * Keeps the fill a surface of its own: it is not joined to the surfaces
   * whose rim its boundary runs along, which stay as they are.
   */
  'new'(): this;
}

/**
 * A surface swept from a profile's curves: what `.surface()` answers on the
 * features that sweep a profile (`extrude(20).surface()`,
 * `revolve("z", 180).surface()`, `sweep(path).surface()`) and on a loft
 * (`loft(a, b).surface()`). Its faces, and its edges by where they came
 * from. It is always a body of its own, so it has none of the methods that
 * fuse, cut or fill a solid.
 */
export interface ISweptSurface extends ISurfaceResult {
  /**
   * The swept faces: every face of the surface. One per edge of the
   * profile, or one per stretch of a sweep's path each edge is carried
   * along; a loft's, one per stretch of the profiles between the vertices
   * that change them.
   * @param args - Face indices, or face filters to narrow the faces by.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The edges at the profile's first position: on the sketch plane for an
   * extrude in one direction, at the start angle for a revolve, at the
   * start of the path for a sweep, the first profile as it lies on a
   * loft's surface. A full turn has none, nor has a sweep along a closed
   * path.
   * @param args - Edge indices, or edge filters to narrow the edges by.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The edges at the profile's last position: at the distance for an
   * extrude in one direction, at the end angle for a revolve, at the end
   * of the path for a sweep, the last profile as it lies on a loft's
   * surface. A full turn has none, nor has a sweep along a closed path.
   * @param args - Edge indices, or edge filters to narrow the edges by.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The edges the profile's vertices trace: the seams between the faces
   * and, for an open profile, its two free sides (a revolve's arcs or
   * circles); a loft's run from profile to profile. A vertex on a
   * revolve's axis traces none.
   * @param args - Edge indices, or edge filters to narrow the edges by.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A mate connector attached to a part — a coordinate frame the assembly
 * pipeline can reference. Returned by the `connector(...)` DSL.
 *
 * `rotate` and `offset` adjust the frame in its **local** axes (not world),
 * so the connector's own xDirection / yDirection / normal define the
 * transform — chaining calls composes left-to-right against the *current*
 * (already-transformed) frame.
 */
export interface IConnector extends ISceneObject {
  /**
   * Rotate the connector frame around its own local X, Y, or Z axis,
   * pivoting at its current origin.
   * @param axis - "x", "y", or "z" — the connector's local axis name.
   * @param angle - Rotation in degrees.
   */
  rotate(axis: "x" | "y" | "z", angle: number): this;

  /**
   * Translate the connector origin along its own local axes:
   * `x · xDirection + y · yDirection + z · normal`. Omitted `y` / `z`
   * default to 0. Axes are unchanged.
   */
  offset(x: number, y?: number, z?: number): this;

  /**
   * Mark the connector as made for a mate. The mate dialog writes this when
   * a face or an edge is picked where no connector stands, and removes the
   * connector with the last mate that reads it. The frame is unchanged;
   * leave the call out of a connector that is part of the part's interface.
   */
  implicit(): this;

  /**
   * Copy `slot` of this connector, made by the `copy()` statement that
   * copies it: `copy('circular', 'z', { count: 6, angle: 360 }, bolt)` makes
   * `bolt.instance(1)` … `bolt.instance(5)`, and an assembly mates one as
   * `f.connectors.bolt.instance(3)`.
   *
   * Slots are numbered like `repeat().instance(k)`: a linear grid counts its
   * cells with the first axis varying slowest, the original keeping its own
   * cell (0, or the centre cell when `centered`); a circular copy counts
   * rotation steps from the original at 0. A copy that follows a repeat —
   * `copy(holes, bolt)` — takes the repeat's own slots, so `bolt.instance(k)`
   * sits on `holes.instance(k)`. The original's slot is the connector
   * itself. A copy is the connector's frame moved by the pattern — it does
   * not re-attach to geometry at its new place. A slot the copy skipped, a
   * slot out of range, or a connector nothing copies throws.
   * @param slot - The pattern slot.
   */
  instance(slot: number): IConnector;
}

/**
 * A built part in the scene — one materialized variant of a `part(...)`
 * definition, carrying the geometry and named connectors every instance of
 * that variant shares. `part()` itself returns the lazy `PartDefinition`;
 * this interface is the scene object the definition builds.
 */
/**
 * A materialized part. Its geometry is in the unit of the scene that
 * consumes it: a definition from a file with a different `unit()` is
 * rescaled into the consumer's unit when it renders. `insert(def, { … })`
 * parameter overrides stay in the part file's own unit — see `insert`.
 */
export interface IPart extends ISceneObject {}

export interface IGeometry extends ISceneObject {
  /**
   * Marks this sketch geometry as construction geometry. Guide geometries are
   * excluded from the final sketch output (e.g., extrude, revolve) unless
   * explicitly included.
   */
  guide(): this;

  /**
   * Uniform edge accessor. `edge('body')` selects this feature's edges by
   * role (optionally disambiguated by role index); `edge(1)` selects by
   * build-order index over the feature's real edges. Roles: solver lines,
   * arcs and elliptical arcs stamp `body`; circles and ellipses `perimeter`;
   * derived-op outputs carry provenance-specific roles (e.g. fillet arcs).
   * @param roleOrIndex - A role name, or a build-order edge index.
   * @param roleIndex - Disambiguates roles that repeat.
   */
  edge(roleOrIndex: string | number, roleIndex?: number): ISelection;

  /**
   * Returns a lazy-evaluated vertex at the start point of this geometry element.
   */
  start(): LazyVertex;

  /**
   * Returns a lazy-evaluated vertex at the end point of this geometry element.
   */
  end(): LazyVertex;
}

export interface IExtrudableGeometry extends IGeometry {}

/**
 * One projected/sectioned edge as a constraint target (P6 fixed reference):
 * `p.ref(0)` names the edge, its accessors name its points.
 */
export interface IReferenceEntity {
  start(): LazyVertex;
  end(): LazyVertex;
  center(): LazyVertex;
}

/**
 * A `project()`/`intersect()` result inside a solved sketch: fixed reference
 * geometry the constraints can target. Passing the reference itself (or its
 * `center()`) resolves when it produced exactly one constrainable edge;
 * `.ref(i)` addresses one of several.
 */
export interface IReference extends IExtrudableGeometry {
  /** Constraint target naming projected edge `i` (0-based emitted order). */
  ref(index: number): IReferenceEntity;
  /** The single projected circle/arc's center point. */
  center(): LazyVertex;
}

/** A solved (constraint-sketch) line statement. */
export interface ISolvedLine extends IGeometry {
  /**
   * Returns a lazy-evaluated vertex at the line's midpoint. In constraints
   * it is accepted by coincident(), which lowers it to the midpoint
   * constraint.
   */
  mid(): LazyVertex;
}

/** A solved (constraint-sketch) arc statement. */
export interface ISolvedArc extends IGeometry {
  /**
   * Sweeps the arc clockwise from start to end (display/topology only — the
   * solver has no sweep parameter).
   */
  cw(): this;

  /** Sweeps the arc counter-clockwise from start to end (the default). */
  ccw(): this;

  /** Returns a lazy-evaluated vertex at the arc's center. */
  center(): LazyVertex;
}

/** A solved (constraint-sketch) circle statement. */
export interface ISolvedCircle extends IExtrudableGeometry {
  /** Returns a lazy-evaluated vertex at the circle's center. */
  center(): LazyVertex;
}

/**
 * One named edge of a macro shape (`r.bottom()`, `r.corner(i)`): a
 * constraint/dimension target. Its point accessors name the edge's
 * endpoints (and an arc's center), like the solved primitives'.
 */
export interface IMacroEdge {
  start(): LazyVertex;
  end(): LazyVertex;
  center(): LazyVertex;
}

/**
 * A boundary edge of a `region()` declaration: a sketch entity statement (a
 * line, circle, arc, rect, projection…) or one edge of a multi-edge
 * statement — by its accessor (`r.top()`, `p.ref(i)`) or by `s.edge(i)`,
 * its 0-based position among the statement's edges (an edge of one instance
 * of a copy, of one outline of a text).
 */
export type IRegionEdge = ISceneObject | IMacroEdge | IReferenceEntity;

/**
 * An argument of a `region()` declaration: a boundary edge
 * ({@link IRegionEdge}), one wrapped in `far()`, or a `crossing()` naming
 * a corner of the region.
 */
export type IRegionTarget = IRegionEdge | IRegionSide | IRegionCrossing;

/** A `far(entity)` wrapper — the region lies on the entity's far side. */
export interface IRegionSide {
  readonly target: unknown;
}

/** A `crossing(a, b, n)` argument — a corner of the region: where `a` meets `b` the `n`-th time along `a`. */
export interface IRegionCrossing {
  readonly n: unknown;
}

/**
 * A `rect()` macro shape (fluidcad/shapes): an axis-aligned rectangle as
 * one atomic, self-constrained statement. All arguments are guesses — a
 * bare rect keeps 4 degrees of freedom (5 with `.radius()`); pin and
 * dimension it with external constraints against its edge accessors.
 */
export interface IRect extends ISceneObject {
  // rect(pos, width, height? = width) — omitting height draws a square.
  /** Marks the whole shape as construction geometry. */
  guide(): this;
  /** Reinterprets the position argument as the rectangle's center. */
  centered(): this;
  /**
   * Rounds all four corners with a shared radius. The value is a guess
   * (one extra degree of freedom) — lock it with a `radius()` dimension
   * on a corner arc.
   */
  radius(r: number): this;
  /** The bottom edge (drawing order: the side leaving the pos corner). */
  bottom(): IMacroEdge;
  right(): IMacroEdge;
  top(): IMacroEdge;
  left(): IMacroEdge;
  /** Corner arc `i` (0 at the pos corner, numbered counter-clockwise) —
   * rounded rects only. */
  corner(i: number): IMacroEdge;
}

/**
 * An ellipse statement — a solver entity like a circle: center, rotation
 * and both semi-radii solve. The statement itself is a constraint target:
 * `radius(el, v, 'x' | 'y')` dimensions a semi-radius,
 * `horizontal(el)`/`vertical(el)` orient its RX axis, `concentric(el, c)`
 * shares its center, `tangent(el, l)` touches a line, circle, arc or
 * another ellipse, `coincident(p, el)` puts a point on it, `equal(e1, e2)`
 * matches shapes.
 */
export interface IEllipse extends IExtrudableGeometry {
  /** Returns a lazy-evaluated vertex at the ellipse's center — a
   * constraint target like a circle's `.center()`. */
  center(): LazyVertex;
}

/**
 * An elliptical arc statement: an open piece of an ellipse. It is a solver
 * entity that is an ellipse and an arc at once. The statement itself takes
 * what an ellipse takes: `radius(ea, v, 'x' | 'y')` dimensions a
 * semi-radius, `horizontal(ea)`/`vertical(ea)` orient its RX axis,
 * `concentric(ea, c)` shares its center, `tangent(ea, l)` touches a line,
 * circle, arc, ellipse or another elliptical arc, `coincident(p, ea)` puts
 * a point on its ellipse, `equal(ea, e)` matches shapes. Its `start()`,
 * `end()` and `center()` are points like an arc's.
 */
export interface IEllipticalArc extends IGeometry {
  /**
   * Sweeps the arc clockwise from start to end (display and topology only:
   * the solver has no sweep parameter).
   */
  cw(): this;

  /** Sweeps the arc counter-clockwise from start to end (the default). */
  ccw(): this;

  /** Returns a lazy-evaluated vertex at the center of the arc's ellipse. */
  center(): LazyVertex;
}

/**
 * A bezier statement. Inside a sketch every control point given as a
 * literal is a solver point entity — constraints target `.point(i)`
 * (or `.start()`/`.end()`) and the solve reshapes the curve. A control
 * point given as another entity's accessor (e.g. `l.end()`) is that
 * entity's point; `.point(i)` returns the original reference.
 */
export interface IBezier extends IGeometry {
  /** Returns the i-th control point (0-based; 0 is the start, the last
   * index is the end) as a lazy vertex / constraint target. */
  point(index: number): LazyVertex;
  /** Returns the curve's start point — `point(0)`. */
  start(): LazyVertex;
  /** Returns the curve's end point — `point(n - 1)`. */
  end(): LazyVertex;
}

/**
 * A spline statement: a smooth curve through its points. Inside a sketch
 * every point given as a literal is a solver point entity — constraints
 * target `.point(i)` (or `.start()`/`.end()`) and the solve reshapes the
 * curve. A point given as another entity's accessor (e.g. `l.end()`) is
 * that entity's point; `.point(i)` returns the original reference.
 */
export interface ISpline extends IGeometry {
  /** Returns the i-th fit point (0-based; 0 is the start, the last index
   * is the end) as a lazy vertex / constraint target. */
  point(index: number): LazyVertex;
  /** Returns the curve's start point — `point(0)`. */
  start(): LazyVertex;
  /** Returns the curve's end point — `point(n - 1)`. */
  end(): LazyVertex;
}

/**
 * A dimension statement in a constraint-mode sketch — `distance()`,
 * `radius()`, `diameter()`, `angle()` or `offsetFrom()`.
 */
export interface IDimension extends ISceneObject {
  /**
   * Places the dimension's value where it reads best. This is what the
   * sketcher writes when a dimension is placed as it is drawn, or dragged
   * afterwards; it only moves the annotation and never changes the
   * geometry. Without it the value is laid out automatically.
   *
   * The two numbers are sketch units in the dimension's own frame, so the
   * placement follows the geometry when it moves or turns:
   *
   * - `distance()` and `offsetFrom()`: `u` slides the value along the
   *   dimension line from its middle, `v` is how far the dimension line
   *   stands off the span it measures (either side).
   * - `radius()` and `diameter()`: the value sits `(u, v)` from the center
   *   along the sketch's x and y; the leader turns to pass through it. An
   *   ellipse's `radius(el, r, 'x')` reads like a distance instead: along
   *   and off its semi-axis.
   * - `angle()`: the value sits `u` out along the bisector of the measured
   *   angle from the corner and `v` to its side; the arc is drawn through it.
   * @param u - Position along the dimension's frame, in sketch units
   * @param v - Position across the dimension's frame, in sketch units
   */
  labelAt(u: NumberParam, v: NumberParam): this;
}

/** A distance dimension statement in a constraint-mode sketch. */
export interface IDistance extends IDimension {
  /**
   * Measures to the FAR side of any circle/arc in the pair (the
   * SolidWorks/Onshape arc-condition "max"): point–circle and
   * line–circle measure `center distance + radius`, circle–circle
   * measures between the far circumferences. Requires a circle or arc
   * entity target. For a center distance, dimension the accessor
   * instead: `distance(l, a.center(), v)`.
   */
  max(): this;

  /**
   * Measures to the NEAR side of the circumference — the default; an
   * explicit `.min()` only documents intent.
   */
  min(): this;
}

export interface IText extends IExtrudableGeometry {
  /**
   * Sets the text height (em size) in model units. Default 10.
   * @param value - The em size.
   */
  size(value: number): this;

  /**
   * Places the text anchor at an explicit local position. Default: the
   * sketch plane origin. Not applicable to text following a path.
   * @param position - The anchor point in sketch coordinates.
   */
  at(position: [number, number]): this;

  /**
   * Returns the anchor point — a solver point entity constraints can
   * target, so the solve positions the text. Not applicable to text
   * following a path.
   */
  anchor(): LazyVertex;

  /**
   * Sets the font. A name without a font extension (e.g. `"Arial"`) is a
   * family: the one a font file in the project's `fonts/` folder has, else a
   * system font (in the browser, one FluidCAD comes with). A family that is
   * not there is replaced by the closest one, with a warning on the text. A
   * value ending in `.ttf`/`.otf`/`.ttc`/`.woff` (e.g.
   * `"fonts/Brand.ttf"`) is loaded as a file relative to the project — or, in
   * an installed package's file, to the package, which ships it. When
   * omitted, a default system font is used.
   * @param name - A family name or a relative font file path.
   * @param options - Optional `{ from: 'project' }`: read the font file from
   *   the project that uses the package, for a name the model passes in.
   */
  font(name: string, options?: FontOptions): this;

  /**
   * Sets the font weight: a number (100–900) or a name such as `"regular"`,
   * `"medium"`, or `"bold"`. Resolves to the matching face (or the wght axis of a
   * variable font).
   * @param value - The weight as a number or name.
   */
  weight(value: number | string): this;

  /**
   * Shortcut for `weight(700)`.
   */
  bold(): this;

  /**
   * Renders the italic/oblique face of the font.
   * @param value - Whether to use italic (defaults to true).
   */
  italic(value?: boolean): this;

  /**
   * Horizontal alignment of the text. For straight text it is relative to the
   * origin point; for text along a path it positions the run against the
   * path: `"start"` begins at the path's start, `"center"` centers on the
   * midpoint, `"end"` finishes at the path's end, `"space-between"` justifies
   * the glyphs evenly across the whole path, and `"space-around"` spreads
   * them with half a gap before the first glyph and after the last, like the
   * CSS flexbox value (both path text only). `"left"` and `"right"` are
   * synonyms of `"start"` and `"end"`.
   * @param value - `"left"`/`"start"` (default), `"center"`,
   *   `"right"`/`"end"`, `"space-between"`, or `"space-around"`.
   */
  align(value: "left" | "center" | "right" | "start" | "end" | "space-between" | "space-around"): this;

  /**
   * Line-height multiplier for multi-line text (newlines in the string).
   * @param value - Multiplier on the font's natural line height (default 1).
   */
  lineSpacing(value: number): this;

  /**
   * Extra spacing added between glyphs, in model units (default 0).
   * @param value - The additional advance per glyph.
   */
  letterSpacing(value: number): this;

  /**
   * Shifts the baseline perpendicular to the path, in model units: positive
   * values move the text toward its "up" side, negative below the path.
   * Only applies to text following a path (`text(string, path)`).
   * @param value - The perpendicular baseline shift.
   */
  offset(value: number): this;

  /**
   * Mirrors the text to the other side of the path, reversing the reading
   * direction. On a closed path (circle, loop) text sits on the outside by
   * default — `.flip()` moves it inside. On an open path it mirrors the text
   * below the curve. Only applies to text following a path.
   * @param value - Whether to flip (defaults to true).
   */
  flip(value?: boolean): this;

  /**
   * Shifts where the text starts along the path, as an arc-length distance
   * from the path's start (combines with `align()`). On a closed path the
   * text wraps around. Only applies to text following a path.
   * @param distance - The arc-length shift in model units.
   */
  startAt(distance: number): this;
}

/**
 * One edge of an offset result (`o.edge(i)`): a whole-edge operand like any
 * `edge(i)` selection, and a point source for references from outside the
 * sketch — loft connections, connectors — through `.start()`, `.end()` and,
 * on an arc, `.center()`. Offset edges have no solver identity, so these
 * points are not constraint targets.
 */
export interface IOffsetEdge extends ISelect {
  /** The edge's first point along the offset walk (see `IOffset.edge`). */
  start(): LazyVertex;

  /** The edge's last point along the offset walk — `o.edge(i).end()` is `o.edge(i + 1).start()`. */
  end(): LazyVertex;

  /** The center of an arc edge (an offset arc or a rounded outward corner); an error on a line. */
  center(): LazyVertex;
}

/**
 * Sketch geometry offset by a distance: `offset(distance, ...targets)`
 * written inside a `sketch(…)` callback. Its edges are sketch geometry like
 * any other, part of the sketch's profile unless marked `.guide()`.
 */
export interface IOffset extends IExtrudableGeometry {
  /**
   * Closes an open offset by joining it back to the source curve with
   * straight cap edges at each endpoint. Has no effect when the offset
   * is already closed.
   */
  close(): this;

  /**
   * One edge of the result by index, with point accessors for references
   * from outside the sketch (`a.geometries.o.edge(2).start()` in a loft
   * connection). Indices walk the result: index 0 is the offset of the
   * first source edge in statement order (for an open offset, the offset of
   * the chain's first edge), the walk continues in that edge's own
   * direction, and the arcs an outward offset rounds corners with are
   * ordinary steps of it. Several separate sources offset to several
   * chains, numbered chain after chain in statement order; `.close()`
   * appends the cap at the walk's end, then the cap at its start. Because
   * the indices are positional, an edit that changes which corners are
   * rounded — flipping the sign, for one — shifts them, and a reference
   * then resolves to a different vertex, as any index-based reference does.
   * @param index - The 0-based edge index along the offset walk.
   */
  edge(index: number): IOffsetEdge;
}

export interface ICommon extends ISceneObject {
  /**
   * Controls whether the original objects involved in the boolean intersection
   * are retained or removed after the operation.
   * @param value - `true` to keep originals, `false` (default) to remove them.
   */
  keepOriginal(value?: boolean): this;
}

export interface IExtrude extends IBooleanOperation {
  /**
   * Enables symmetric mode — extrudes equally in both directions from the sketch plane.
   */
  symmetric(): this;
  /**
   * Selects faces at the start (base) of the extrusion.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects faces at the end (cap) of the extrusion.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the start (base) faces of the extrusion.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the end (cap) faces of the extrusion.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the lateral faces created by the extrusion.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the side faces, excluding edges shared with start/end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects faces created inside the solid during extrusion (e.g., from holes or intersections).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges bounding the internal geometry created during extrusion.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the cap faces at the open ends of a thin-walled extrusion from an open profile.
   * These are the small faces connecting the inner and outer walls at the profile endpoints.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the cap faces of a thin-walled extrusion from an open profile.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Applies a draft (taper) angle to the extrusion walls. Positive angles flare the
   * walls outward as the extrusion rises, so the end face is larger than the profile;
   * negative angles taper them inward.
   * @param value - A single angle for uniform draft, or a `[start, end]` tuple for asymmetric draft.
   */
  draft(value: NumberParam | [NumberParam, NumberParam]): this;

  /**
   * Pulls the end face back toward the sketch plane by a specified distance. A positive
   * value stops short of the distance (or of the target face); a negative value overshoots it.
   * @param value - The offset distance. Positive = shorter, negative = longer.
   */
  endOffset(value: NumberParam): this;

  /**
   * Enables or disables drill mode, which partitions the sketch into face regions
   * before extruding.
   * @param value - `true` to enable (default), `false` to disable.
   */
  drill(value?: boolean): this;

  /**
   * Restricts the extrusion to particular regions of the sketch, by the
   * names their `region()` declarations gave them inside the sketch
   * callback — `region('r1', l1, l2, c1)` declares, `.region('r1')`
   * selects. Clicking a region in the dialog's viewport writes both.
   * @param names - Names of regions the sketch declares.
   */
  region(...names: string[]): this;

  /**
   * Enables thin extrude mode — offsets the profile edges to create a thin-walled solid
   * instead of extruding filled faces. Positive values offset outward, negative values offset inward.
   * @param offset - The wall offset distance. Positive = outward, negative = inward.
   */
  thin(offset: NumberParam): this;

  /**
   * Enables thin extrude mode with two offset directions.
   * The two offsets must go in opposite directions. If both have the same sign,
   * the second offset is automatically flipped.
   * @param offset1 - The first wall offset distance. Positive = outward, negative = inward.
   * @param offset2 - The second wall offset distance, in the opposite direction of offset1.
   */
  thin(offset1: NumberParam, offset2: NumberParam): this;

  /**
   * Makes a surface instead of a solid: the profile's curves are extruded
   * without being filled, so an open profile works and a closed one has no
   * caps. One surface per connected chain of curves, always a body of its
   * own. The profile is the sketch's curves, or a flat curve or a
   * feature's edges given as the target. Works with `.symmetric()`, two distances,
   * `.endOffset()` and a negative distance; `.thin()`, `.draft()`,
   * `.drill()`, `.region()`, `.add()`, `.remove()` and `.scope()` are
   * refused with it, as are an extrude up to a face and a face target.
   */
  surface(): ISweptSurface;
}

export interface ICut extends ISceneObject {
  /**
   * Enables symmetric mode — cuts equally in both directions from the sketch plane.
   */
  symmetric(): this;

  /**
   * Narrows the cut scope to specific target objects.
   * Must be chained after `.remove()`.
   * @param objects - The target objects to cut from.
   */
  scope(...objects: ISceneObject[]): this;
  /**
   * Applies a draft (taper) angle to the cut walls.
   * @param value - A single angle for uniform draft, or a `[start, end]` tuple for asymmetric draft.
   */
  draft(value: NumberParam | [NumberParam, NumberParam]): this;

  /**
   * Pulls the cut end face back toward the sketch plane by a specified distance. A positive
   * value stops short of the depth (or of the target face); a negative value overshoots it.
   * @param value - The offset distance. Positive = shallower, negative = deeper.
   */
  endOffset(value: NumberParam): this;

  /**
   * Selects the edges at the top of the cut: the rims where the tool entered the
   * material, on whatever face it entered through (a flat top or a curved wall).
   * A symmetric cut starts inside the material, so it only has start edges where
   * the sketch plane lies in a void and the tool meets material further out.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges at the bottom of the cut: every edge of a floor the tool
   * stopped at, and the rims where a through cut left the material.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges created inside the solid: creases between the cut's own
   * walls, and rims along faces the cut runs parallel to.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects internal faces exposed by the cut — newly created surfaces not from the original stock.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Restricts the cut to particular regions of the sketch, by the names
   * their `region()` declarations gave them. See `IExtrude.region`.
   * @param names - Names of regions the sketch declares.
   */
  region(...names: string[]): this;

  /**
   * Enables thin cut mode — offsets the profile edges to cut a thin-walled shape
   * instead of cutting filled faces. Positive values offset outward, negative values offset inward.
   * @param offset - The wall offset distance. Positive = outward, negative = inward.
   */
  thin(offset: NumberParam): this;

  /**
   * Enables thin cut mode with two offset directions.
   * The two offsets must go in opposite directions. If both have the same sign,
   * the second offset is automatically flipped.
   * @param offset1 - The first wall offset distance. Positive = outward, negative = inward.
   * @param offset2 - The second wall offset distance, in the opposite direction of offset1.
   */
  thin(offset1: NumberParam, offset2: NumberParam): this;
}

export interface IRevolve extends IBooleanOperation {
  /**
   * Enables symmetric mode — revolves equally in both directions from the sketch plane.
   */
  symmetric(): this;
  /**
   * Restricts the revolve to particular regions of the sketch, by the names
   * their `region()` declarations gave them. See `IExtrude.region`.
   * @param names - Names of regions the sketch declares.
   */
  region(...names: string[]): this;

  /**
   * Enables thin revolve mode — offsets the profile edges to create a thin-walled
   * solid of revolution instead of revolving filled faces. Positive values offset
   * outward, negative values offset inward.
   * @param offset - The wall offset distance. Positive = outward, negative = inward.
   */
  thin(offset: NumberParam): this;

  /**
   * Enables thin revolve mode with two offset directions.
   * The two offsets must go in opposite directions. If both have the same sign,
   * the second offset is automatically flipped.
   * @param offset1 - The first wall offset distance. Positive = outward, negative = inward.
   * @param offset2 - The second wall offset distance, in the opposite direction of offset1.
   */
  thin(offset1: NumberParam, offset2: NumberParam): this;

  /**
   * Selects faces created inside the solid during revolution (e.g., the inner
   * wall of a thin-walled revolve from a closed profile).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges bounding the internal geometry created during revolution.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the cap faces at the open ends of a thin-walled revolve from an open profile.
   * These are the small faces connecting the inner and outer walls at the profile endpoints.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the cap faces of a thin-walled revolve from an open profile.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Makes a surface instead of a solid: the profile's curves are turned
   * about the axis without being filled, so an open profile works and a
   * closed one has no caps. One surface per connected chain of curves,
   * always a body of its own. The profile is the sketch's curves, or a
   * curve (it need not be flat) or a feature's edges given as the target;
   * edges lying on the axis are left out, and the profile may touch the
   * axis but not cross it. Works with `.symmetric()` and any angle up to
   * 360; `.thin()`, `.region()`, `.add()`, `.remove()` and `.scope()` are
   * refused with it, as is a face target.
   */
  surface(): ISweptSurface;
}

/**
 * How a loft leaves (or arrives at) an end profile:
 * - `'none'` — no constraint (default).
 * - `'normal'` — the surface takes off perpendicular to the profile plane.
 * - `'tangent'` — the surface takes off inside the profile plane, directed
 *   outward, so the profile plane becomes a tangency plane.
 */
export type LoftConditionType = 'none' | 'normal' | 'tangent';

export interface ILoft extends IBooleanOperation {
  /**
   * Joins one vertex on each profile, in profile order. Repeat `.connect()`
   * for additional connections. Each connection becomes an edge of the loft.
   * Points may be world coordinates or sketch/selection point references.
   * Requires closed, planar profiles with one region each. Full circles and
   * ellipses must be split into arcs to supply vertices. Connections compose
   * with start/end conditions; guides and thin walls are not yet supported.
   * @param points - One profile vertex per section, in the loft's profile order.
   */
  connect(...points: (PointLike | LazyVertex)[]): this;

  /**
   * Adds side guide curves (rails) the loft surface must follow. Supports one
   * or two guides in total; a single argument may carry several separate
   * curves (e.g. a sketch holding a curve and its mirror) — each connected
   * chain counts as one guide. Every guide must pass through every profile.
   * Composes with start/end conditions (the condition fades out around each
   * guide's contact point — rails win locally, the condition shapes the
   * rest). Cannot be combined with thin mode.
   * @param guides - Sketches or edges forming the guide curves.
   */
  guides(...guides: ISceneObject[]): this;

  /**
   * Constrains how the surface leaves the first profile.
   * @param type - `'none'`, `'normal'` or `'tangent'` — see {@link LoftConditionType}.
   * @param magnitude - Scales the takeoff strength; defaults to 1. Negative
   * values flip the direction (e.g. inward instead of outward for `'tangent'`).
   */
  startCondition(type: LoftConditionType, magnitude?: NumberParam): this;

  /**
   * Constrains how the surface arrives at the last profile.
   * @param type - `'none'`, `'normal'` or `'tangent'` — see {@link LoftConditionType}.
   * @param magnitude - Scales the arrival strength; defaults to 1. Negative
   * values flip the direction (e.g. inward instead of outward for `'tangent'`).
   */
  endCondition(type: LoftConditionType, magnitude?: NumberParam): this;

  /**
   * Selects faces on the first profile plane of the loft.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects faces on the last profile plane of the loft.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the lateral faces generated between loft profiles.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the first profile plane of the loft.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the last profile plane of the loft.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the side faces, excluding edges shared with start/end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Enables thin loft mode — offsets the profile edges of each section to create a
   * thin-walled solid instead of lofting filled faces. All profiles must be sketches
   * and share the same topology. Positive values offset outward, negative offsets inward.
   * @param offset - The wall offset distance. Positive = outward, negative = inward.
   */
  thin(offset: NumberParam): this;

  /**
   * Enables thin loft mode with two offset directions.
   * The two offsets must go in opposite directions. If both have the same sign,
   * the second offset is automatically flipped.
   * @param offset1 - The first wall offset distance. Positive = outward, negative = inward.
   * @param offset2 - The second wall offset distance, in the opposite direction of offset1.
   */
  thin(offset1: NumberParam, offset2: NumberParam): this;

  /**
   * Selects faces created inside the solid during loft (e.g., the inner
   * wall of a thin-walled loft from closed profiles).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges bounding the internal geometry created during loft.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the cap faces at the open ends of a thin-walled loft from open profiles.
   * These are the small faces connecting the inner and outer walls at the profile endpoints.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the cap faces of a thin-walled loft from open profiles.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Makes a surface instead of a solid: the surface is skinned through the
   * profiles' curves, in order, on the solid loft's own skin, and left open
   * at both ends — closed profiles give a tube with no caps, open ones a
   * surface whose rim is the first and last profile and the two sides
   * between their ends. Each argument is one profile, read as one
   * connected curve: a sketch, one entity of a sketch (`s.geometries.c1`),
   * a curve, or a selection of edges; all open or all closed. Open
   * profiles are turned to run the same way. Always a body of its own.
   * With closed profiles it works with `.guides()`, `.connect()`,
   * `.startCondition()` and `.endCondition()`; open profiles take a
   * `'normal'` condition from a flat profile, and no guides, connections
   * or `'tangent'` condition. `.thin()`, `.add()`, `.remove()` and
   * `.scope()` are refused with it, as is a face profile.
   */
  surface(): ISweptSurface;
}

/** Which end of a sweep path to extend. */
export type SweepSide = "start" | "end";

export interface ISweep extends IBooleanOperation {
  /**
   * Selects faces at the start (profile plane) of the sweep.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects faces at the end of the sweep path.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the lateral faces generated by sweeping the profile along the path.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the start faces of the sweep.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the end faces of the sweep.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the side faces, excluding edges shared with start/end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects faces created inside the solid during the sweep (e.g., from holes).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges bounding the internal geometry created during the sweep.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Applies a draft (taper) angle to the sweep walls.
   * @param value - A single angle for uniform draft, or a `[start, end]` tuple for asymmetric draft.
   */
  draft(value: NumberParam | [NumberParam, NumberParam]): this;

  /**
   * Offsets the end face by a specified distance along the sweep direction.
   * @param value - The offset distance.
   */
  endOffset(value: NumberParam): this;

  /**
   * Extends the sweep beyond the path at the given end by `amount`,
   * continuing straight along the path's tangent direction there. Chain twice to
   * extend both ends, e.g. `.extend('start', 10).extend('end', 5)`.
   * @param side - Which end of the path to extend: `'start'` or `'end'`.
   * @param amount - Distance to extend, in mm (positive; non-positive is a no-op).
   */
  extend(side: SweepSide, amount: NumberParam): this;

  /**
   * Enables or disables drill mode.
   * @param value - `true` to enable (default), `false` to disable.
   */
  drill(value?: boolean): this;

  /**
   * Restricts the sweep to particular regions of the profile sketch, by the
   * names their `region()` declarations gave them. See `IExtrude.region`.
   * @param names - Names of regions the sketch declares.
   */
  region(...names: string[]): this;

  /**
   * Enables thin sweep mode — offsets the profile edges to create a thin-walled
   * swept solid instead of sweeping filled faces. Positive values offset outward,
   * negative values offset inward.
   * @param offset - The wall offset distance. Positive = outward, negative = inward.
   */
  thin(offset: NumberParam): this;

  /**
   * Enables thin sweep mode with two offset directions.
   * The two offsets must go in opposite directions. If both have the same sign,
   * the second offset is automatically flipped.
   * @param offset1 - The first wall offset distance. Positive = outward, negative = inward.
   * @param offset2 - The second wall offset distance, in the opposite direction of offset1.
   */
  thin(offset1: NumberParam, offset2: NumberParam): this;

  /**
   * Selects the cap faces at the open ends of a thin-walled sweep from an open profile.
   * These are the small faces connecting the inner and outer walls at the profile endpoints.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the cap faces of a thin-walled sweep from an open profile.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Makes a surface instead of a solid: the profile's curves are carried
   * along the path without being filled, so an open profile works and a
   * closed one has no caps. One surface per connected chain of curves,
   * always a body of its own. The profile is the sketch's curves, or a
   * curve or a feature's edges given as the target, placed on the path as a
   * solid sweep's profile is; a profile that spans no plane (a straight
   * line, a curve in space) is carried as it stands. The path must be
   * smooth: a sharp corner is refused. A closed path leaves a band with no
   * start or end edges. Works with `.extend()`; `.thin()`, `.draft()`,
   * `.endOffset()`, `.drill()`, `.region()`, `.add()`, `.remove()` and
   * `.scope()` are refused with it, as is a face target.
   */
  surface(): ISweptSurface;
}

/**
 * One grid slot of a 2D copy: a whole-geometry operand (offset, fillet)
 * AND — when the slot holds exactly one solver-backed edge — a constraint
 * target. Constraining an instance moves its source (and every sibling
 * duplicate) through the copy's rigid transform; the original's slot
 * resolves to the source statement itself.
 */
export interface ICopyInstance extends ISceneObject {
  /**
   * The instance's start point as a constraint target
   * (e.g. `distance(cp.instance(2).start(), origin(), 40)`).
   */
  start(): LazyVertex;

  /** The instance's end point as a constraint target. */
  end(): LazyVertex;

  /** The instance's center point (circles and arcs) as a constraint target. */
  center(): LazyVertex;
}

export interface ICopy extends ISceneObject {
  /**
   * Selects one grid slot of a 2D (in-sketch) copy as a whole geometry —
   * every edge at that position, usable wherever a whole geometry operand is
   * accepted (e.g. `offset(2, cp.instance(1))`). The copy owns only the
   * duplicates it stamps; the original keeps its own statement, and its slot
   * resolves through that source geometry. Linear copies linearize the grid
   * in axis order (the first axis varies slowest), with the original at its
   * own slot — 0 when not centered, the center slot when centered. Circular
   * copies count rotation steps with the original at 0, the same numbering
   * the `skip` option uses. 3D copies do not support this accessor.
   *
   * When the slot holds exactly one solver-backed edge (a copied
   * line/arc/circle/point statement) the instance is also a constraint
   * target: `parallel(cp.instance(1), l)` constrains the slot's duplicate
   * entity, which is rigidly tied to its source — the source (and every
   * other duplicate) moves with it. The ORIGINAL's slot resolves to the
   * source statement's own entity, so constraining it is constraining the
   * source. Slots with several edges, skipped slots, and slots whose source
   * carries no solver identity (offset results, nested copies) error as
   * constraint targets while remaining valid whole-geometry operands.
   * @param index - The grid-slot index.
   */
  instance(index: number): ICopyInstance;
}

/**
 * One instance of a 3D `repeat()` pattern. As a whole it is the repeated
 * geometry at that slot — a whole-geometry operand (`fillet(2, r.instance(1))`)
 * and a `from()` scope (`select(edge().from(r.instance(1)).circle())`).
 * When the repeat clones exactly one feature per instance, the instance
 * also forwards that feature's bucket accessors: `r.instance(1).endEdges()`
 * is the clone's own end-edge bucket, with the same index and filter
 * arguments the original's accessor takes — an index names the original's
 * member, moved with the instance (on a mirror, its mirror image). A custom
 * feature's declared buckets are forwarded too (`r.instance(1).tipEdges()`).
 */
export interface IRepeatInstance extends ISelection {
  /**
   * The repeated feature's start faces at this instance.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's end (cap) faces at this instance.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's start edges at this instance.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's end (cap) edges at this instance.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's side faces at this instance.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's side edges at this instance.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's internal faces at this instance.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's internal edges at this instance.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's cap faces at this instance (thin-walled extrudes).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's cap edges at this instance (thin-walled extrudes).
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * The repeated hole's walls at this instance.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  faces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * The repeated feature's section edges at this instance, by index.
   * @param indices - Edge indices within the section-edge bucket.
   */
  edges(...indices: number[]): ISelection;
}

/**
 * The accessors a repeated custom feature's declared buckets add, which each
 * instance of the repeat forwards: `r.instance(1).tipEdges()` for a gear
 * that declares `tipEdges`. Read off the declaration a `Feature.with()`
 * class carries — never off method names, since `getAddedFaces()` ends in
 * `Faces` too — so it is empty for any other target, whose standard
 * accessors {@link IRepeatInstance} has already, and for several targets at
 * once, where an accessor would be ambiguous.
 */
export type RepeatAccessorsOf<T> = BucketAccessors<BucketSpecsOf<T>>;

/**
 * What a `repeat()` of `targets` repeats, as {@link IRepeat}'s parameter:
 * the type of its one target, else any scene object — several targets
 * clone several features per instance, and none repeats the last feature.
 */
export type RepeatTargetOf<T extends unknown[]> = T extends [infer Only extends ISceneObject] ? Only : ISceneObject;

/**
 * A 3D `repeat()` — linear, circular, mirror, rotate or matrix. Its
 * instances are addressable by slot, so one clone of a pattern can be
 * selected without describing its position numerically. It is itself a
 * feature another `repeat()` takes, standing for its whole pattern — the
 * original and every instance: `repeat('mirror', plane, row)`. `T` is what
 * it repeats, which gives each instance the accessors of a custom feature's
 * declared buckets.
 */
export interface IRepeat<T = ISceneObject> extends ISceneObject {
  /**
   * Selects one instance of the pattern: the repeated features at that slot
   * as a whole geometry, plus their forwarded bucket accessors when the
   * repeat clones a single feature (`r.instance(1).endEdges()`, or a custom
   * feature's own `r.instance(1).tipEdges()`). Slot 0 is the original for
   * circular, mirror, rotate and matrix repeats. Linear repeats linearize
   * the grid in axis order (the first axis varies slowest) with the
   * original at its own slot — 0 when not centered, the center slot when
   * centered — the same numbering the `skip` option uses; a skipped slot is
   * an error. An instance of a repeat of a repeat is the whole inner
   * pattern at that slot.
   * @param index - The slot index.
   */
  instance(index: number): IRepeatInstance & RepeatAccessorsOf<T>;
}

export interface IMirror extends IBooleanOperation {
  /**
   * Excludes the given objects from the mirror operation. Useful when
   * mirroring "everything" but a few specific objects should be skipped,
   * or when narrowing an explicit target list.
   * @param objects - The objects to exclude from mirroring.
   */
  exclude(...objects: ISceneObject[]): this;
}

export interface IMirrorInstance extends ISceneObject {
  /**
   * The image's start point as a constraint target
   * (e.g. `coincident(m.instance(l).start(), p)`).
   */
  start(): LazyVertex;

  /** The image's end point as a constraint target. */
  end(): LazyVertex;

  /** The image's center point (circles and arcs) as a constraint target. */
  center(): LazyVertex;
}

export interface IMirror2D extends IGeometry {
  /**
   * The mirror image of one mirrored statement — a whole-geometry operand
   * (`offset(2, m.instance(l))`) and a constraint target: the image of a
   * line/arc/circle/point statement is a solver entity rigidly tied to its
   * source across the mirror line, so `parallel(m.instance(l), k)` drives
   * the source (and, for a sketched mirror line, can move the line) through
   * the tie. Its `.start()`/`.end()`/`.center()` points are targets too.
   * The source is the statement itself (`m.instance(l)`, never one of its
   * points), a copy instance (`m.instance(cp.instance(2))`), or another
   * mirror's instance. Geometry the mirror does not stamp — later in the
   * sketch, not among explicit targets — and sources without solver
   * identity (an offset result) error as constraint targets. The mirror
   * line itself has no image: constrain it directly.
   * @param source - The mirrored statement (or copy/mirror instance).
   */
  instance(source: ISceneObject): IMirrorInstance;
}

export interface ITranslate extends ISceneObject {
  /**
   * Excludes the given objects from the translate operation. Useful when
   * translating "everything" but a few specific objects should be skipped,
   * or when narrowing an explicit target list.
   * @param objects - The objects to exclude from translating.
   */
  exclude(...objects: ISceneObject[]): this;
}

export interface IRotate extends ISceneObject {
  /**
   * Excludes the given objects from the rotate operation. Useful when
   * rotating "everything" but a few specific objects should be skipped,
   * or when narrowing an explicit target list.
   * @param objects - The objects to exclude from rotating.
   */
  exclude(...objects: ISceneObject[]): this;
}

/**
 * A draft: faces tilted by an angle about a neutral plane, flaring outward
 * along the pull direction for a positive angle and inward for a negative
 * one. Created with `draft(angle, ...faces)`, or
 * `draft(angle, { neutral, pull }, ...faces)` to name the plane the draft
 * hinges on and the direction it pulls along; left out, both are read off
 * the drafted faces — the neutral plane at their foot, the pull direction
 * the one they were swept along. A draft the kernel cannot build is a build
 * error on the draft, and leaves the solid as it was.
 */
export interface IDraft extends ISceneObject {}

/**
 * A fastener hole cut into the scope solids at one or more placements. Created
 * with `hole(size, ...placements)`; the chains below refine it and must come
 * before `.scope()`.
 */
export interface IHole extends ISceneObject {
  /**
   * A clearance hole for the fastener size, from the ISO 273 / ASME B18.2.8
   * tables. Fastener sizes only (`hole('M6', …)`).
   * @param fit - 'close', 'normal' (default) or 'loose'
   */
  clearance(fit?: 'close' | 'normal' | 'loose'): this;

  /**
   * A tapped hole for the fastener size, cut at its tap-drill diameter.
   * Threads are not modelled yet; the size and pitch are kept for a later
   * thread feature. Fastener sizes only.
   * @param pitch - The thread pitch in mm (metric) or threads per inch (inch); omitted = coarse
   */
  tapped(pitch?: number): this;

  /**
   * A counterbore at the entry. Without values the socket-head cap screw
   * table for the fastener size is used.
   * @param diameter - Counterbore diameter
   * @param depth - Counterbore depth from the surface
   */
  counterbore(diameter?: number, depth?: number): this;

  /**
   * A countersink at the entry. Without values the flat-head screw table for
   * the fastener size is used (90° metric, 82° inch).
   * @param diameter - Countersink diameter at the surface
   * @param angle - Included angle in degrees
   */
  countersink(diameter?: number, angle?: number): this;

  /**
   * A blind hole. Without this chain the hole runs through every solid in scope.
   * @param distance - Depth from the surface to the shoulder (the full-diameter depth)
   * @param tipAngle - Drill point included angle below the shoulder (118 for a standard drill); omitted = flat bottom
   */
  depth(distance: number, tipAngle?: number): this;

  /**
   * Fastens through to the solid below: the clearance hole cuts the solid
   * the hole sits on (or the `.scope()` solids), and the next solid the hole
   * axis enters past them gets the matching tapped hole, cut at the
   * tap-drill diameter for the hole's fastener size. It opens where the axis
   * enters that solid and runs through it, or to a blind depth measured from
   * there. Each placement taps the solid under its own axis. Clearance holes
   * of a fastener size only.
   * @param pitch - The thread pitch in mm (metric) or threads per inch (inch); omitted or 'coarse' = the size's coarse pitch
   * @param depth - Blind depth of the tapped hole from the face it enters, to the shoulder; omitted = through all
   * @param tipAngle - Drill point included angle below a blind depth (118 for a standard drill); omitted = flat bottom
   */
  fasten(pitch?: number | 'coarse' | null, depth?: number, tipAngle?: number): this;

  /**
   * Narrows the cut to specific solids.
   * @param objects - The solids to cut
   */
  scope(...objects: ISceneObject[]): this;

  /**
   * Selects the walls the hole created — the bore, the counterbore step, the countersink cone and the drill point.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  faces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects every edge the hole created: the rims on the surfaces and the creases inside.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  edges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the rims where the hole meets the surface it enters.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the rims at the bottom of a blind hole, or where a through hole leaves the solid.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges between the hole's own walls: where a countersink or a drill point meets the bore, and the walls' seams.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

export interface IRib extends IBooleanOperation {
  /**
   * Selects faces at the start (base) of the rib — the profile face at the sketch plane.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects faces at the end (top) of the rib — where the rib meets the boundary.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the lateral wall faces of the rib.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the small cap faces at the spine endpoints.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the start faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the side faces, excluding edges shared with start/end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the cap faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  capEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Applies a draft (taper) angle to the rib walls.
   * @param value - A single angle for uniform draft, or a `[start, end]` tuple for asymmetric draft.
   */
  draft(value: NumberParam | [NumberParam, NumberParam]): this;

  /**
   * Switches the extrusion direction to parallel to the sketch plane
   * (perpendicular to the spine within the plane) instead of normal to it.
   */
  parallel(): this;

  /**
   * Extends the rib's side faces at the spine endpoints outward to blend
   * with the target solids' walls.
   */
  extend(): this;
}

export interface IWrap extends IBooleanOperation {
  /**
   * Selects the faces lying on the target surface (the base of the wrap).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the raised (or recessed) faces offset from the target surface by the wrap thickness.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the base faces of the wrap.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the offset faces of the wrap.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the wall faces created from the outer boundary of each wrapped region.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges on the wall faces, excluding edges shared with base/offset faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the wall faces created from holes inside a wrapped region.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges bounding the hole walls of the wrap.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Enables or disables drill mode, which partitions the sketch into face regions
   * before wrapping.
   * @param value - `true` to enable (default), `false` to disable.
   */
  drill(value?: boolean): this;

  /**
   * Restricts wrapping to particular regions of the sketch, by the names
   * their `region()` declarations gave them. See `IExtrude.region`.
   * @param names - Names of regions the sketch declares.
   */
  region(...names: string[]): this;
}

/**
 * A surface given a thickness: the solid `thicken()` makes, added to the
 * model, cut out of it or kept apart like an extrude's.
 */
export interface IThicken extends IBooleanOperation {
  /**
   * Thickens half the thickness to each side of the surface. The sign of
   * the thickness no longer matters.
   */
  symmetric(): this;

  /**
   * Selects the faces on the side the thickening starts from: the surface's
   * own faces, or with `.symmetric()` the faces half the thickness behind it.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the faces on the offset side, the thickness away from the start faces.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the wall round the rim, between the start and the end faces.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the start faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the wall that are not on the start or end faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

export type ShellJoinType = 'arc' | 'intersection' | 'tangent';

export interface IShell extends ISceneObject {
  /**
   * Selects the inner wall faces created by the shell operation (from thickness removal).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  internalFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects edges created by the shell operation that are not from the original solid
   * or on the opening rim.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  internalEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Sets the join type used at inner-wall corners.
   * @param type - `'arc'` (default) for rounded blends, `'intersection'` for sharp corners,
   *   or `'tangent'` for tangent-continuous blends.
   */
  join(type: ShellJoinType): this;
}

/**
 * What `deleteFace(...faces)` returns: the bodies it changed, in place in
 * the model's history, and the faces and edges the deletion made.
 */
export interface IDeleteFace extends ISceneObject {
  /**
   * What happens to the gap the faces leave:
   *
   * - `'heal'` (the default): the faces around it are extended until they
   *   close it, and the body is what it would have been without the
   *   feature. Select the whole feature — every face of the fillet, hole,
   *   boss or pocket — or the neighbours cannot meet and the statement is
   *   refused, naming how many faces could not be removed. Solids only.
   * - `'cap'`: each opening is closed with one new face through its rim:
   *   its plane where the rim is flat, else a surface fitted to it. A solid
   *   stays a solid, a surface a surface.
   * - `'open'`: nothing replaces the faces. A solid becomes a surface; a
   *   surface may fall into several.
   * @param value - `'heal'`, `'cap'` or `'open'`.
   */
  mode(value: 'heal' | 'cap' | 'open'): this;

  /**
   * Selects the new faces closing the openings, one per opening, in
   * `'cap'` mode; nothing in the other modes.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  capFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the rim the deleted faces leave, in `'open'` mode: every edge
   * of the result that bounded a deleted face. Nothing in the other modes.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  boundaryEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A 3D helix curve — a single edge that traces a helix on a cylindrical or
 * conical surface. Used as a path for `sweep()` to produce springs, threads, and
 * coils.
 *
 * Created from one of:
 * - An axis (`AxisLike`): user supplies geometry via chained config.
 * - A cylindrical or conical face: axis + radii + height derived from the face.
 * - A line edge: axis = the line, height = line length.
 * - A circular edge: axis = circle normal, radius = circle radius.
 */
export interface IHelix extends ICurveResult {
  /**
   * Axial rise per turn (distance along the helix axis covered per full revolution).
   * If unset, derived from `height / turns`.
   */
  pitch(pitch: number): this;

  /**
   * Number of full turns. Fractional values are allowed. Default 1.
   */
  turns(turns: number): this;

  /**
   * Shifts the start of the helix along its axis, in axial mm. Positive values
   * trim the start (move it toward the end); negative values extend it. Default 0.
   */
  startOffset(offset: number): this;

  /**
   * Extends (positive) or trims (negative) the helix at its end, in axial mm.
   * Default 0.
   */
  endOffset(offset: number): this;

  /**
   * Total axial height. Overrides face/edge-derived height when set. For line-edge
   * input, defaults to the line length. For circular-edge / pure-axis input,
   * defaults to 50 if neither this nor `pitch * turns` determine it.
   */
  height(height: number): this;

  /**
   * Start radius. Defaults to 20 for axis/line-edge input. For a cylindrical
   * face input, defaults to the face's radius and may be overridden (useful for
   * sweep/fuse workflows where the helix tube must overlap the cylinder
   * volumetrically — offset by ~1mm to avoid pure tangency). Ignored on
   * conical face input (radius is derived from face geometry).
   */
  radius(radius: number): this;

  /**
   * End radius — when different from `radius()`, produces a conical helix.
   * Defaults to `radius()`. Ignored on face/circle inputs.
   */
  endRadius(radius: number): this;

  /**
   * Winds the helix counter-clockwise (right-handed) about its axis — viewed
   * from the axis tip looking back toward the origin — instead of the default
   * clockwise (left-handed) winding.
   */
  ccw(): this;
}

/**
 * The rules the sheet metal tools of a part share: the sheet's thickness,
 * the inside bend radius, the K-factor, the reliefs and the minimal gap.
 * Made by `sheetMetal()`; it builds nothing. A tool uses the nearest
 * `sheetMetal()` before it in the same part.
 */
export interface ISheetMetalRules extends ISceneObject {
  /**
   * The inside radius of every bend. Default: the thickness.
   * @param radius - The inside bend radius, greater than 0.
   */
  radius(radius: number): this;

  /**
   * Where through the thickness the layer that keeps its length in a bend
   * lies: 0 is the inside face, 1 the outside face. The flat length of a
   * bend is `angle × (radius + kFactor × thickness)`. Default 0.45.
   * @param kFactor - A number from 0 to 1.
   */
  kFactor(kFactor: number): this;

  /**
   * The shape of the cut made at the end of a bend that is narrower than
   * its edge. Default `"rectangle"`.
   * @param type - `"rectangle"`, `"obround"` (a rounded end) or `"tear"` (a slit with no width).
   */
  relief(type: 'rectangle' | 'obround' | 'tear'): this;

  /**
   * The size of a bend relief; a value left out keeps its default.
   * @param size - `depth`: how far the relief runs past the bend, 0 or more (default: half the bend radius). `width`: its width, greater than 0 (default: the thickness).
   */
  reliefSize(size: { depth?: number; width?: number }): this;

  /**
   * The shape of the cut made where two or more bends meet. Default `"square"`.
   * @param type - `"square"`, `"round"` or `"closed"` (the walls brought together, the minimal gap apart).
   */
  cornerRelief(type: 'square' | 'round' | 'closed'): this;

  /**
   * The gap left between two walls that would otherwise touch: at a mitred
   * corner, at a rip, in a closed hem. Default 0.1 mm.
   * @param gap - The gap, greater than 0.
   */
  gap(gap: number): this;
}

/**
 * A flat wall of sheet metal: what `tab()` makes from a closed sketch
 * profile, as thick as the part's rules say. It is added to the model like
 * an extrude's solid (`.add()`, the default), or kept apart (`.new()`).
 */
export interface ITab extends ISceneObject {
  /**
   * Puts the thickness on the other side of the sketch plane. It has no
   * effect, and warns, when the sketch lies on a wall: the tab is then
   * added inside that wall's thickness.
   */
  flip(): this;

  /**
   * Puts half the thickness on each side of the sketch plane. It has no
   * effect, and warns, when the sketch lies on a wall.
   */
  symmetric(): this;

  /**
   * Fills only the named regions of the sketch, by the names their
   * `region()` declarations gave them.
   * @param names - The names of the regions to fill.
   */
  region(...names: string[]): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Fuses the tab with the bodies it touches (the default). Use `.scope()`
   * to name the bodies it may fuse with.
   */
  add(): this;

  /**
   * Keeps the tab as a body of its own, even where it touches another.
   */
  'new'(): this;

  /**
   * Limits the bodies the tab fuses with.
   * @param objects - The bodies it may fuse with.
   */
  scope(...objects: ISceneObject[]): this;

  /**
   * Selects the tab's face on the sketch plane's side.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the tab's face on the other side, the thickness away from the start face.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the narrow faces round the thickness: along the outline and round every hole.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the faces of the bends the statement built. A tab is flat and has none.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the start face.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the end face.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the edges that run through the thickness, between the start and the end face.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A wall bent up from a straight edge of a sheet metal part: what `flange()`
 * makes. A bend of the rules' radius joins it to the wall the edge is on,
 * which is trimmed back so the bend fits where `.position()` puts the
 * flange. Narrower than its edge (`.width()`, `.inset()`), it gets a bend
 * relief at each end of its bend that stops inside the wall.
 */
export interface IFlange extends ISceneObject {
  /**
   * Sets how far the wall turns from the wall it grows from. 90 (the
   * default) is square to it; a smaller angle leans outward, a larger one
   * back over the wall.
   * @param degrees - More than 0 and less than 180.
   */
  angle(degrees: number): this;

  /**
   * Bends to the other side of the sheet. Without it the flange bends
   * towards the face the picked edge belongs to: the top edge bends up, the
   * bottom edge down.
   */
  flip(): this;

  /**
   * Sets where the flange sits relative to the plane of the wall's edge.
   * `"material-inside"` (the default) keeps the flange inside that plane,
   * so the part gets no longer: the wall is trimmed back by the bend's
   * outside setback. `"material-outside"` puts the flange's inner face on
   * the plane. `"bend-outside"` starts the bend on the edge and leaves the
   * wall untouched: the part grows by the radius and the thickness.
   * @param position - `"material-inside"`, `"material-outside"` or `"bend-outside"`.
   */
  position(position: 'material-inside' | 'material-outside' | 'bend-outside'): this;

  /**
   * Sets what the length is measured from: `"outer"` (the default) is the
   * corner the outside faces of the two walls would make, `"inner"` the
   * corner of their inside faces, `"bend"` the end of the bend. Past 90°
   * the two corners are taken at the supplementary angle.
   * @param reference - `"outer"`, `"inner"` or `"bend"`.
   */
  from(reference: 'outer' | 'inner' | 'bend'): this;

  /**
   * Ends the wall on a target instead of at a length: `flange(edge).upTo(target)`.
   * @param target - A flat face, a plane (`plane("xy", 30)`, or an origin plane by name: `"xy"`) or a vertex.
   */
  upTo(target: ISceneObject | PlaneLike): this;

  /**
   * Sets the inside radius of this bend, instead of the rules'.
   * @param radius - Greater than 0.
   */
  radius(radius: number): this;

  /**
   * Sets the K-factor of this bend, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Makes the flange narrower than its edge. Alone, it is centred on the
   * edge; chain `.offset()` to place it from one end.
   * @param width - The flange's width along the edge.
   */
  width(width: number): this;

  /**
   * With `.width()`: the distance from an end of the edge to the flange.
   * The start of the edge is the end that keeps the wall on the left, seen
   * from the side the flange bends to.
   * @param offset - The distance, 0 or more.
   * @param from - `"start"` (the default) or `"end"`.
   */
  offset(offset: number, from?: 'start' | 'end'): this;

  /**
   * Leaves a distance at each end of the edge; the flange takes what
   * remains. Used instead of `.width()` and `.offset()`.
   * @param fromStart - The distance from the edge's start.
   * @param fromEnd - The distance from the edge's end.
   */
  inset(fromStart: number, fromEnd: number): this;

  /**
   * Sets the bend relief of this flange, instead of the rules': the cut at
   * each end of the bend that stops inside the wall.
   * @param type - `"rectangle"`, `"obround"` or `"tear"`.
   * @param size - How far it runs past the bend (`depth`) and how wide it is (`width`); a tear has neither.
   */
  relief(type: 'rectangle' | 'obround' | 'tear', size?: { depth?: number; width?: number }): this;

  /**
   * With several edges: whether the walls of two edges meeting at an
   * outside corner are trimmed to meet on the corner's bisector (on, the
   * default) or end square, the gap apart. Inside corners and edges on
   * opposite sides of the sheet always end square.
   * @param on - `false` for square ends.
   */
  miter(on?: boolean): this;

  /**
   * With several edges: the gap left between two walls that meet at a
   * corner, instead of the rules' minimal gap.
   * @param gap - Greater than 0.
   */
  gap(gap: number): this;

  /**
   * Sets the corner relief of this flange, instead of the rules': the cut
   * where its bend and a neighbouring bend meet at a corner of the wall —
   * another edge of this flange, or an earlier flange.
   * @param type - `"square"`, `"round"` or `"closed"` (no cut: the mitre alone closes the corner).
   */
  cornerRelief(type: 'square' | 'round' | 'closed'): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Joins the flange to the part its edge is on (the default).
   */
  add(): this;

  /**
   * Keeps the bend and the wall as a body of their own; the wall the edge
   * is on is still trimmed for them.
   */
  'new'(): this;

  /**
   * Selects the new wall's face on the side the flange bends towards.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the new wall's face on the outside of the bend.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the narrow faces round the thickness: the far end and the two sides.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the two faces of the bend: inside, then outside.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the start face, except the one at the far end.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the two long edges of the wall's far end, where the next
   * flange or a hem goes: `endEdges(0)` on the side the flange bent
   * towards, `endEdges(1)` on the outside. With n edges, `endEdges(0)` to
   * `endEdges(n - 1)` are the inside ones, in the order of the edges, and
   * `endEdges(n)` to `endEdges(2n - 1)` the outside ones.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the other edges of the narrow faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * Walls and bends folded from an open sketch profile: what
 * `contourFlange()` makes. Alone it starts a sheet metal part, the profile
 * swept along its sketch's normal; given edges of a wall it runs along
 * them, joined to the wall by a bend that starts on the edge.
 */
export interface IContourFlange extends ISceneObject {
  /**
   * Sets how far a contour flange that starts a part is swept along its
   * sketch plane's normal; with a second distance, how far against it too.
   * @param distance - Along the normal, greater than 0 (0 or more with a second distance).
   * @param distance2 - Against the normal, 0 or more.
   */
  distance(distance: number, distance2?: number): this;

  /**
   * Splits the distance in two, half along the sketch plane's normal and
   * half against it.
   */
  symmetric(): this;

  /**
   * Sets which side of the profile the sheet goes to, looking along it
   * from its start with the sketch's normal towards you: `"left"` (the
   * default), `"right"`, or `"center"` for half the thickness each side.
   * The profile is that face of the sheet: on the inside of a corner it is
   * rounded by the bend radius, on the outside by the radius and the
   * thickness. Along edges the side is the wall's and this is refused.
   * @param side - `"left"`, `"right"` or `"center"`.
   */
  side(side: 'left' | 'right' | 'center'): this;

  /**
   * Sets the inside radius of the bends at the profile's sharp corners,
   * instead of the rules'. Drawn arcs keep their own radius.
   * @param radius - Greater than 0.
   */
  radius(radius: number): this;

  /**
   * Sets the K-factor of every bend of the statement, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Along edges: makes the contour flange narrower than its edge. Alone,
   * it is centred on the edge; chain `.offset()` to place it from one end.
   * @param width - The width along the edge.
   */
  width(width: number): this;

  /**
   * Along edges, with `.width()`: the distance from an end of the edge.
   * @param offset - The distance, 0 or more.
   * @param from - `"start"` (the default) or `"end"`.
   */
  offset(offset: number, from?: 'start' | 'end'): this;

  /**
   * Along edges: leaves a distance at each end of the edge; the contour
   * flange takes what remains.
   * @param fromStart - The distance from the edge's start.
   * @param fromEnd - The distance from the edge's end.
   */
  inset(fromStart: number, fromEnd: number): this;

  /**
   * Along several edges: whether the walls of two edges meeting at an
   * outside corner are mitred (on, the default) or end square.
   * @param on - `false` for square ends.
   */
  miter(on?: boolean): this;

  /**
   * Along several edges: the gap left between two walls that meet at a
   * corner, instead of the rules' minimal gap.
   * @param gap - Greater than 0.
   */
  gap(gap: number): this;

  /**
   * Along edges: the corner relief where the first bend meets a
   * neighbouring bend at a corner of the wall, instead of the rules'.
   * @param type - `"square"`, `"round"` or `"closed"`.
   */
  cornerRelief(type: 'square' | 'round' | 'closed'): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Fuses the contour flange with the bodies it touches, or along edges
   * joins it to the part they are on (the default).
   */
  add(): this;

  /**
   * Keeps the contour flange as a body of its own.
   */
  'new'(): this;

  /**
   * Selects the walls' faces on the profile's side: the faces the drawn
   * segments lie on (for `"center"`, the side `"left"` would put there).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the walls' faces on the other side of the sheet.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the narrow faces round the thickness: the profile's two ends
   * and the sweep's two ends.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the faces of the bends, both sides of the sheet.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the start faces, except those at the profile's far end.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the two long edges of the profile's far end, where a flange or
   * a hem goes next: `endEdges(0)` on the profile's side, `endEdges(1)` on
   * the other. Along n edges, `endEdges(0)` to `endEdges(n - 1)` are on the
   * profile's side, in the order of the edges, and `endEdges(n)` to
   * `endEdges(2n - 1)` on the other.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the other edges of the narrow faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A `bend(line)` statement: a flat wall of a sheet metal part folded along
 * a straight line drawn on it. Material is folded, not added: the part's
 * flat pattern is the same before and after.
 */
export interface IBend extends ISceneObject {
  /**
   * Sets how far the side that moves turns. 90 (the default) folds it
   * square to the wall.
   * @param degrees - More than 0 and less than 180.
   */
  angle(degrees: number): this;

  /**
   * Folds away from the face the line is drawn on instead of towards it.
   */
  flip(): this;

  /**
   * Sets which side of the line stays where it is. `"larger"` (the default)
   * keeps the side with more material; `"other"` keeps the other one.
   * @param side - `"larger"` or `"other"`.
   */
  keep(side: 'larger' | 'other'): this;

  /**
   * Sets where the bend sits on the line. `"center"` (the default) centres
   * the bend on it; `"start"` starts the bend at the line, on the side that
   * moves; `"end"` ends it at the line, on the side that stays.
   * @param alignment - `"center"`, `"start"` or `"end"`.
   */
  align(alignment: 'center' | 'start' | 'end'): this;

  /**
   * Sets the inside radius of the bend, instead of the rules'.
   * @param radius - Greater than 0.
   */
  radius(radius: number): this;

  /**
   * Sets the K-factor of the bend, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Selects the faces of the bends the statement made, both sides of the sheet.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the faces of the sheet's two sides that moved: the walls and
   * bends beyond each line, in their folded place.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  movedFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the wall on the side of the line that stayed, as one face of
   * the sheet: the skin on the side the line was drawn on, or the other
   * with `"back"`. After a bend the face the line was drawn on is several
   * faces on different planes; this names one of them, e.g. to sketch on.
   * A bend of several lines takes the line first, counted from 0:
   * `fixedWall(1)`, `fixedWall(1, "back")`.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  fixedWall(side?: 'back'): ISelection;

  /**
   * Selects the wall that stayed at one line of a bend of several lines,
   * as the whole statement leaves it: in a channel folded by two lines,
   * `fixedWall(0)` and `fixedWall(1)` are both the base.
   * @param line - Which line, counted from 0 in the order written.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  fixedWall(line: number, side?: 'back'): ISelection;

  /**
   * Selects the wall beyond the line, in its folded place, as one face of
   * the sheet: the skin on the side the line was drawn on, or the other
   * with `"back"`. A bend of several lines takes the line first, counted
   * from 0: `farWall(1)`, `farWall(1, "back")`.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  farWall(side?: 'back'): ISelection;

  /**
   * Selects the wall folded at one line of a bend of several lines, in
   * its folded place.
   * @param line - Which line, counted from 0 in the order written.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  farWall(line: number, side?: 'back'): ISelection;
}

/**
 * A `jog(line, offset)` statement: a step in a flat wall of a sheet metal
 * part along a straight line drawn on it — two opposite bends with a short
 * wall between them, so the far side ends up parallel to where it was,
 * shifted by the offset.
 */
export interface IJog extends ISceneObject {
  /**
   * Sets the angle of both bends. 90 (the default) makes a square step; a
   * smaller angle slopes the wall between them.
   * @param degrees - More than 0 and at most 90.
   */
  angle(degrees: number): this;

  /**
   * Steps away from the face the line is drawn on instead of towards it.
   */
  flip(): this;

  /**
   * Sets which side of the line stays where it is. `"larger"` (the default)
   * keeps the side with more material; `"other"` keeps the other one.
   * @param side - `"larger"` or `"other"`.
   */
  keep(side: 'larger' | 'other'): this;

  /**
   * Sets what the offset is measured between. `"inside"` (the default):
   * the two skins that face each other across the step; `"outside"`: the
   * skins on the same side of the sheet, so the offset is how far the sheet
   * moves; `"overall"`: the two outermost skins.
   * @param measure - `"inside"`, `"outside"` or `"overall"`.
   */
  measure(measure: 'inside' | 'outside' | 'overall'): this;

  /**
   * Keeps the far side where it is seen square to the walls: material is
   * added and the flat pattern gets longer. By default material is
   * preserved: the flat pattern is unchanged and the far side comes closer.
   */
  fixedLength(): this;

  /**
   * Sets the inside radius of both bends, instead of the rules'.
   * @param radius - Greater than 0.
   */
  radius(radius: number): this;

  /**
   * Sets the K-factor of both bends, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Selects the faces of the jog's two bends, both sides of the sheet: four faces.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the wall on the side of the line that stayed, as one face of
   * the sheet: the skin on the side the line was drawn on, or the other
   * with `"back"`. After a jog the face the line was drawn on is three
   * faces on different planes; this names one of them, e.g. to sketch on.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  fixedWall(side?: 'back'): ISelection;

  /**
   * Selects the wall between the jog's two bends: the skin on the side the
   * line was drawn on, or the other with `"back"`.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  middleWall(side?: 'back'): ISelection;

  /**
   * Selects the wall beyond the jog, where it stepped to: the skin on the
   * side the line was drawn on, or the other with `"back"`.
   * @param side - `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on.
   */
  farWall(side?: 'back'): ISelection;
}

/**
 * The border of a wall folded back on itself along a straight edge: what
 * `hem()` makes. Its fold and, but for a roll, the flat it brings back over
 * the wall are swept along the edge as a flange's section is: the wall is
 * trimmed back so the fold stays inside the part (`.position("inside")`),
 * a hem narrower than its edge gets bend reliefs, and neighbouring edges
 * are mitred.
 */
export interface IHem extends ISceneObject {
  /**
   * Sets the shape of the fold. `"closed"` (the default) lies flat against
   * the wall, the rules' minimal gap from it; `"open"` keeps a gap (the
   * thickness, unless `.gap()` says); `"teardrop"` curls round a radius and
   * brings the flat back down to the wall; `"rolled"` is a curl with a
   * radius and an angle and no flat.
   * @param type - `"closed"`, `"open"`, `"teardrop"` or `"rolled"`.
   */
  type(type: 'closed' | 'open' | 'teardrop' | 'rolled'): this;

  /**
   * Sets the distance between the wall and the returning flat — for a
   * teardrop, between the wall and the flat's end. Defaults to the rules'
   * minimal gap for a closed hem and a teardrop, the thickness for an open
   * hem. A closed or open hem folds round half the gap.
   * @param gap - Greater than 0.
   */
  gap(gap: number): this;

  /**
   * Sets the inside radius of a teardrop's or a roll's curl. A teardrop
   * defaults to the rules' bend radius; a rolled hem needs one.
   * @param radius - Greater than 0.
   */
  radius(radius: number): this;

  /**
   * Sets how far a rolled hem turns.
   * @param degrees - More than 180 and less than 360; 270 by default.
   */
  angle(degrees: number): this;

  /**
   * Folds to the other side of the sheet. Without it the hem folds towards
   * the face the picked edge belongs to: the top edge folds over the top.
   */
  flip(): this;

  /**
   * Sets where the hem sits against the plane of the wall's edge.
   * `"inside"` (the default) keeps the part's size: the wall is shortened
   * so the outside of the fold lies on that plane. `"outside"` starts the
   * fold on the edge and adds it beyond.
   * @param position - `"inside"` or `"outside"`.
   */
  position(position: 'inside' | 'outside'): this;

  /**
   * Sets the K-factor of this hem's bend, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Makes the hem narrower than its edge. Alone, it is centred on the
   * edge; chain `.offset()` to place it from one end.
   * @param width - The hem's width along the edge.
   */
  width(width: number): this;

  /**
   * With `.width()`: the distance from an end of the edge to the hem. The
   * start of the edge is the end that keeps the wall on the left, seen from
   * the side the hem folds to.
   * @param offset - The distance, 0 or more.
   * @param from - `"start"` (the default) or `"end"`.
   */
  offset(offset: number, from?: 'start' | 'end'): this;

  /**
   * Leaves a distance at each end of the edge; the hem takes what remains.
   * Used instead of `.width()` and `.offset()`.
   * @param fromStart - The distance from the edge's start.
   * @param fromEnd - The distance from the edge's end.
   */
  inset(fromStart: number, fromEnd: number): this;

  /**
   * Sets the bend relief of this hem, instead of the rules': the cut at
   * each end of the fold that stops inside the wall.
   * @param type - `"rectangle"`, `"obround"` or `"tear"`.
   * @param size - How far it runs past the fold (`depth`) and how wide it is (`width`); a tear has neither.
   */
  relief(type: 'rectangle' | 'obround' | 'tear', size?: { depth?: number; width?: number }): this;

  /**
   * With several edges: whether the hems of two edges meeting at an outside
   * corner are trimmed to meet on the corner's bisector (on, the default)
   * or end square, the rules' minimal gap apart.
   * @param on - `false` for square ends.
   */
  miter(on?: boolean): this;

  /**
   * Follows these rules instead of the nearest `sheetMetal()` before the
   * statement.
   * @param rules - What `sheetMetal()` returned.
   */
  rules(rules: ISheetMetalRules): this;

  /**
   * Selects the returning flat's face towards the wall.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the returning flat's face away from the wall.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the narrow faces round the thickness: the far end and the two sides.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the two faces of the fold: inside, then outside.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges of the start face, except the one at the far end.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the two long edges of the hem's far end: `endEdges(0)` on the
   * inside of the fold, `endEdges(1)` on the outside. With n edges,
   * `endEdges(0)` to `endEdges(n - 1)` are the inside ones, in the order of
   * the edges, and `endEdges(n)` to `endEdges(2n - 1)` the outside ones.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the other edges of the narrow faces.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * A closed profile cut through the walls of a sheet metal part square to
 * the sheet: what `cutout()` makes. The profile is projected along its
 * sketch's normal onto each wall it meets, and the footprint is cut through
 * that wall along the wall's own normal, as a laser or a punch cuts it in
 * the flat.
 */
export interface ICutout extends ISceneObject {
  /**
   * Chooses which footprint is cut where the sketch is tilted to the wall:
   * the profile then lands differently on the wall's two faces. A sketch
   * parallel to the wall lands the same on both, and the choice changes
   * nothing.
   * @param extent - `"union"` (the default): everything a straight cut along
   * the sketch's normal would touch. `"near"`: the footprint on the face
   * nearer the sketch. `"far"`: the footprint on the other face.
   * `"middle"`: the footprint half way through the sheet.
   */
  extent(extent: 'union' | 'near' | 'far' | 'middle'): this;

  /**
   * Chooses which walls along the projection are cut.
   * @param through - `"all"` (the default): every wall the projection
   * meets, on both sides of the sketch. `"first"`: only the wall nearest
   * the sketch.
   */
  through(through: 'all' | 'first'): this;

  /**
   * Limits the parts the cut-out goes through.
   * @param objects - The bodies it may cut.
   */
  scope(...objects: ISceneObject[]): this;

  /**
   * Selects the faces the cut-out made round each hole, through the
   * thickness: the new rim of the sheet, square to it.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the edges the cut-out made: round each hole on both faces of
   * the sheet, and where the faces round a hole meet.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}

/**
 * Bends of a sheet metal part laid flat: what `unbend()` makes. Each bend
 * becomes a flat strip as wide as its allowance, and the side beyond it
 * lies flat beside the strip, as in the flat pattern. `rebend()` folds the
 * bends back.
 */
export interface IUnbend extends ISceneObject {
  /**
   * Keeps another wall in place: the side of each bend holding this face
   * stays where it is, and the other side moves. By default the side
   * holding the part's first wall stays.
   * @param face - A face of a wall of the part.
   */
  fixed(face: ISceneObject): this;
}

/**
 * The bends of an `unbend()` folded back: what `rebend()` makes. It folds
 * them back as the unbend recorded them — the same axis, radius, angle,
 * direction and K-factor — with what was cut through the strips between.
 */
export interface IRebend extends ISceneObject {}

/**
 * A lofted flange: a sheet metal transition between two profiles on
 * parallel planes, made of flat walls and bends so that it unfolds.
 */
export interface ILoftedFlange extends ISceneObject {
  /**
   * Sets how many bends each curved region is made with, instead of taking
   * them from the tolerance: a circle facing a circle becomes that many
   * flat facets, a corner facing a quarter circle fans out along that many
   * bend lines.
   * @param count - A whole number, 1 or more.
   */
  facets(count: number): this;

  /**
   * Sets how far a flat facet may stand off the curve it replaces; the
   * number of bends follows from it (the default is 0.1 mm).
   * @param tolerance - Greater than 0.
   */
  tolerance(tolerance: number): this;

  /**
   * Keeps a curved region smooth where it is a cone or a cylinder: two
   * arcs on one axis (round to round). A region that is neither stays
   * faceted, with a warning.
   */
  rolled(): this;

  /**
   * Sets where closed profiles are split so the part can unfold: the point
   * of the first profile nearest the given one. The split crosses a flat
   * wall, or a round-to-round transition anywhere. By default it is the
   * middle of the longest straight side.
   * @param point - A point on the first profile, e.g. `[50, 0, 0]`.
   */
  rip(point: PointLike): this;

  /**
   * Sets which side of the profiles the sheet's thickness goes to:
   * `"outside"` (the default) keeps the profiles as the inside of the part,
   * `"inside"` as its outside, `"center"` puts half the thickness each way.
   * @param side - `"outside"`, `"inside"` or `"center"`.
   */
  side(side: 'outside' | 'inside' | 'center'): this;

  /**
   * Sets the K-factor of every bend of the statement, instead of the rules'.
   * @param kFactor - Between 0 and 1.
   */
  kFactor(kFactor: number): this;

  /**
   * Follows the given rules instead of the nearest `sheetMetal()` before
   * the statement.
   * @param rules - A `sheetMetal()` statement.
   */
  rules(rules: ISheetMetalRules): this;

  /** Joins the transition to the bodies it touches (the default). */
  add(): this;

  /** Keeps the transition as a body of its own. */
  'new'(): this;

  /**
   * Selects the walls' faces on the profiles' side.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  startFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the walls' faces on the other side of the sheet.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  endFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the narrow faces round the thickness: along both profiles, and
   * the two sides of the rip (or the ends of open profiles).
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  sideFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the faces of the bends, both sides of the sheet.
   * @param args - Numeric indices or {@link FaceFilterBuilder} instances to filter the selection.
   */
  bendFaces(...args: (number | FaceFilterBuilder)[]): ISelection;

  /**
   * Selects the sheet's long edges along the first profile, where a flange
   * or a hem goes on: those of the profiles' side in the order the profile
   * runs from the rip, one per wall and one per bend, then those of the
   * other side.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  startEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the sheet's long edges along the second profile, in the same order.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  endEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;

  /**
   * Selects the other edges of the sheet.
   * @param args - Numeric indices or {@link EdgeFilterBuilder} instances to filter the selection.
   */
  sideEdges(...args: (number | EdgeFilterBuilder)[]): ISelection;
}
