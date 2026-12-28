import { PlaneLike } from "../../math/plane.js";
import { normalizePlane } from "../../helpers/normalize.js";
import { Edge, Face } from "../../common/shapes.js";
import { materializePartArgs } from "../../features/part-args.js";
import { FilterBuilderBase } from "../filter-builder-base.js";
import { CircleFilter, NotCircleFilter } from "./circle-filter.js";
import { ArcFilter, NotArcFilter } from "./curve-filter.js";
import { LineFilter, NotLineFilter } from "./line-filter.js";
import { EllipseFilter, NotEllipseFilter } from "./ellipse-filter.js";
import { SplineFilter, NotSplineFilter } from "./spline-filter.js";
import { ClosedFilter, NotClosedFilter } from "./closed-filter.js";
import { OpenFilter, NotOpenFilter } from "./open-filter.js";
import { PlanarCurveFilter, NotPlanarCurveFilter } from "./planar-filter.js";
import { NotOnPlaneFilter, OnPlaneFilter } from "./on-plane.js";
import { ParallelPlaneFilter, NotParallelPlaneFilter } from "./parallel.js";
import { NotVerticalFilter, VerticalFilter } from "./vertical-plane.js";
import { PlaneObject } from "../../features/plane.js";
import { PlaneObjectBase } from "../../features/plane-renderable-base.js";
import { AtIndexFilter, NotAtIndexFilter } from "../at-index.js";
import { MirrorIndex } from "../mirror-index.js";
import { BelongsToFaceFilter, NotBelongsToFaceFilter } from "./belongs-to-face.js";
import { BelongsToFaceFromSceneObjectFilter, NotBelongsToFaceFromSceneObjectFilter } from "./belongs-to-object.js";
import { WireMembershipFilter, WireMembershipFromSceneObjectFilter } from "./wire-membership.js";
import { WireRole } from "../../common/face.js";
import { FromSceneObjectFilter } from "../from-object.js";
import { IntersectsWithFilter, NotIntersectsWithFilter } from "./intersects-with.js";
import { AbovePlaneFilter, BelowPlaneFilter } from "./above-below.js";
import { SceneObject } from "../../common/scene-object.js";
import { ISceneObject } from "../../core/interfaces.js";
import { PlaneRefSource } from "../plane-ref.js";
import { DirectionLike, checkDirection } from "../direction.js";
import { ConvexityFilter } from "./convexity.js";
import { ExtremalFilter } from "../rank/extremal.js";
import { MeasureExtremeFilter, SizeMeasure } from "../rank/measure.js";
import { BodyKindFilter } from "../body-kind.js";
import { BoundaryFilter } from "./boundary.js";
import { BetweenFilter } from "./between.js";
import { BoundaryOfFilter } from "./boundary-of.js";
import { GroupArg, ShapeGroup } from "../shape-group.js";

/**
 * A group of faces a topology predicate takes: face filter builders, or a
 * face reference — a bucket accessor like `wall.sideFaces()`, or a
 * select().
 */
export type FaceGroupArg = FilterBuilderBase<Face> | ISceneObject;


export class EdgeFilterBuilder extends FilterBuilderBase<Edge> {
  constructor() {
    super();
  }

  /**
   * Selects the edge at the given index.
   * @param index - Zero-based edge index.
   * @param shapes - The edge array to index into.
   * @param originalShapes - Optional original edge array before filtering.
   * @internal
   */
  atIndex(index: number, shapes: Edge[], originalShapes?: Edge[]) {
    const filter = new AtIndexFilter(MirrorIndex.EDGES, index, shapes, originalShapes);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes the edge at the given index.
   * @param index - Zero-based edge index to exclude.
   * @param shapes - The edge array to index into.
   * @param originalShapes - Optional original edge array before filtering.
   * @internal
   */
  notAtIndex(index: number, shapes: Edge[], originalShapes?: Edge[]) {
    const filter = new NotAtIndexFilter(MirrorIndex.EDGES, index, shapes, originalShapes);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects edges that lie on the given plane. Besides a standard plane or a
   * plane feature, any scene object whose first shape is a face works as the
   * reference — a bucket accessor like `e.endFaces()`, or a select(). The
   * face is only read to derive its plane (no plane feature is created, and
   * the referenced geometry is not consumed), so the reference stays valid
   * even when a later feature reshaped or consumed the face.
   *
   * A line, a circle or an arc is checked at its ends and its middle. Any
   * other curve — an ellipse, a spline — is on the plane when the one plane
   * it lies in is that plane; a curve that winds through space, such as a
   * helix, is on none. With `partial`, an edge is kept when either of its
   * ends is on the plane.
   * @param plane - The reference plane, plane feature, or face selection.
   * @param offsetOrOptions - Offset distance, or an options object with `offset`, `bothDirections`, and `partial` (offsets apply to standard planes only).
   */
  onPlane(plane: PlaneLike | PlaneObjectBase | ISceneObject, offsetOrOptions?: number | { offset?: number; bothDirections?: boolean; partial?: boolean }) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    const opts = typeof offsetOrOptions === 'number' ? { offset: offsetOrOptions } : (offsetOrOptions ?? {});
    const { offset = 0, bothDirections = false, partial = false } = opts;
    let planeObj: PlaneObjectBase | SceneObject;
    let planeObj2: PlaneObjectBase | undefined;

    if (plane instanceof PlaneObjectBase || plane instanceof SceneObject) {
      planeObj = plane;
    }
    else {
      let normalized = normalizePlane(plane as PlaneLike);

      if (offset) {
        planeObj = new PlaneObject(normalized.offset(offset));
        if (bothDirections) {
          planeObj2 = new PlaneObject(normalized.offset(-offset));
        }
      }
      else {
        planeObj = new PlaneObject(normalized);
      }
    }

    const filter = new OnPlaneFilter(planeObj, planeObj2, partial);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes edges that lie on the given plane.
   * @param plane - The reference plane.
   * @param offsetOrOptions - Offset distance, or an options object with `offset`, `bothDirections`, and `partial`.
   */
  notOnPlane(plane: PlaneLike | PlaneObjectBase | ISceneObject, offsetOrOptions?: number | { offset?: number; bothDirections?: boolean; partial?: boolean }) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    const opts = typeof offsetOrOptions === 'number' ? { offset: offsetOrOptions } : (offsetOrOptions ?? {});
    const { offset = 0, bothDirections = false, partial = false } = opts;
    let planeObj: PlaneObjectBase | SceneObject;
    let planeObj2: PlaneObjectBase | undefined;

    if (plane instanceof PlaneObjectBase || plane instanceof SceneObject) {
      planeObj = plane;
    }
    else {
      let normalized = normalizePlane(plane as PlaneLike);

      if (offset) {
        planeObj = new PlaneObject(normalized.offset(offset));
        if (bothDirections) {
          planeObj2 = new PlaneObject(normalized.offset(-offset));
        }
      }
      else {
        planeObj = new PlaneObject(normalized);
      }
    }

    const filter = new NotOnPlaneFilter(planeObj, planeObj2, partial);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects edges that are parallel to the given plane. A line is parallel
   * when it runs along the plane, and a circle or an arc when its tangent
   * at its middle does. Any other curve — an ellipse, a spline — is
   * parallel when it lies in a plane parallel to the given one; a curve
   * that winds through space lies in no plane and is parallel to none.
   * @param plane - The reference plane.
   */
  parallelTo(plane: PlaneLike | PlaneObjectBase) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    let planeObj: PlaneObjectBase;

    if (plane instanceof PlaneObjectBase) {
      planeObj = plane;
    }
    else {
      planeObj = new PlaneObject(normalizePlane(plane));
    }

    const filter = new ParallelPlaneFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes edges that are parallel to the given plane.
   * @param plane - The reference plane.
   */
  notParallelTo(plane: PlaneLike | PlaneObjectBase) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    let planeObj: PlaneObjectBase;

    if (plane instanceof PlaneObjectBase) {
      planeObj = plane;
    }
    else {
      planeObj = new PlaneObject(normalizePlane(plane));
    }

    const filter = new NotParallelPlaneFilter(planeObj);
    this.filters.push(filter);
    return this;
  }


  /**
   * Selects edges that are perpendicular (vertical) to the given plane: a
   * line that runs along the plane's normal. An arc is judged by the
   * straight line between its ends. No other curve can be perpendicular to
   * a plane, so an ellipse or a spline never matches.
   * @param plane - The reference plane.
   */
  verticalTo(plane: PlaneLike | PlaneObjectBase) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    let planeObj: PlaneObjectBase;

    if (plane instanceof PlaneObjectBase) {
      planeObj = plane;
    }
    else {
      planeObj = new PlaneObject(normalizePlane(plane));
    }

    const filter = new VerticalFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes edges that are perpendicular (vertical) to the given plane.
   * @param plane - The reference plane.
   */
  notVerticalTo(plane: PlaneLike | PlaneObjectBase) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    let planeObj: PlaneObjectBase;

    if (plane instanceof PlaneObjectBase) {
      planeObj = plane;
    }
    else {
      planeObj = new PlaneObject(normalizePlane(plane));
    }

    const filter = new NotVerticalFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects full circular edges (a hole rim, a boss rim), optionally matching
   * a specific diameter. Geometry decides, not the kernel's storage: a
   * B-spline edge that traces a circle — a lofted or swept section, an
   * imported STEP edge — counts as one.
   * @param diameter - Optional diameter to match.
   */
  circle(diameter?: number) {
    const filter = new CircleFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes circular edges, optionally matching a specific diameter.
   * @param diameter - Optional diameter to exclude.
   */
  notCircle(diameter?: number) {
    const filter = new NotCircleFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects circular arcs (a fillet's edge, a rounded corner), optionally
   * matching a specific radius. Geometry decides, not the kernel's storage:
   * a B-spline edge that traces an arc — a lofted or swept section, an
   * imported STEP edge — counts as one.
   * @param radius - Optional radius to match.
   */
  arc(radius?: number) {
    const filter = new ArcFilter(radius);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes arc edges, optionally matching a specific radius.
   * @param radius - Optional radius to exclude.
   */
  notArc(radius?: number) {
    const filter = new NotArcFilter(radius);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects straight edges, optionally matching a specific length. Geometry
   * decides, not the kernel's storage: a B-spline edge that runs straight —
   * a lofted or swept section, an imported STEP edge — counts as one.
   * @param length - Optional length to match.
   */
  line(length?: number) {
    const filter = new LineFilter(length);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes straight-line edges, optionally matching a specific length.
   * @param length - Optional length to exclude.
   */
  notLine(length?: number) {
    const filter = new NotLineFilter(length);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects elliptical edges — a full ellipse or an arc of one, such as the
   * rim of a cylinder cut at a slant. Combine with {@link closed} or
   * {@link open} to tell the two apart. Geometry decides, not the kernel's
   * storage: a B-spline edge that traces an ellipse counts as one.
   */
  ellipse() {
    this.filters.push(new EllipseFilter());
    return this;
  }

  /** Excludes elliptical edges, full or arcs. */
  notEllipse() {
    this.filters.push(new NotEllipseFilter());
    return this;
  }

  /**
   * Selects free-form edges — the curve of a sketch spline, a loft's or a
   * sweep's free-form rim, a helix — that are no line, arc, circle or
   * ellipse. A B-spline edge that traces one of those is that kind, not a
   * spline.
   */
  spline() {
    this.filters.push(new SplineFilter());
    return this;
  }

  /** Excludes free-form (spline) edges. */
  notSpline() {
    this.filters.push(new NotSplineFilter());
    return this;
  }

  /**
   * Selects closed edges — ones that return to their start: a full circle,
   * a full ellipse, a closed spline. The complement of {@link open}.
   */
  closed() {
    this.filters.push(new ClosedFilter());
    return this;
  }

  /** Excludes closed edges; the same as {@link open}. */
  notClosed() {
    this.filters.push(new NotClosedFilter());
    return this;
  }

  /**
   * Selects open edges — ones whose ends are apart: every line, every arc,
   * an open spline. The complement of {@link closed}.
   */
  open() {
    this.filters.push(new OpenFilter());
    return this;
  }

  /** Excludes open edges; the same as {@link closed}. */
  notOpen() {
    this.filters.push(new NotOpenFilter());
    return this;
  }

  /**
   * Selects edges that lie in one plane. Every line, arc, circle and ellipse
   * does, so it earns its keep next to {@link spline}: `edge().spline().planar()`
   * keeps the splines drawn in a sketch and leaves out a helix or a curve
   * that winds through space. A spline counts as lying in a plane when no
   * point of it strays more than a millionth of a millimetre from it.
   */
  planar() {
    this.filters.push(new PlanarCurveFilter());
    return this;
  }

  /** Excludes edges that lie in one plane, keeping the curves that wind through space. */
  notPlanar() {
    this.filters.push(new NotPlanarCurveFilter());
    return this;
  }

  /**
   * Selects edges that belong to a face from the given scene object.
   * @param sceneObject - A scene object whose faces are matched against.
   */
  belongsToFace(sceneObject: ISceneObject): this;
  /**
   * Selects edges that belong to a face matching the given face filters.
   * @param faceFilters - One or more face filter builders to match against.
   */
  belongsToFace(...faceFilters: FilterBuilderBase<Face>[]): this;
  belongsToFace(...args: any[]): this {
    const filterBuilders: FilterBuilderBase<Face>[] = [];
    for (const arg of args) {
      if (arg instanceof SceneObject) {
        this.filters.push(new BelongsToFaceFromSceneObjectFilter(arg));
      } else {
        filterBuilders.push(arg as FilterBuilderBase<Face>);
      }
    }
    if (filterBuilders.length > 0) {
      this.filters.push(new BelongsToFaceFilter(filterBuilders));
    }
    return this;
  }

  /**
   * Excludes edges that belong to a face from the given scene object.
   * @param sceneObject - A scene object whose faces are matched against.
   */
  notBelongsToFace(sceneObject: ISceneObject): this;
  /**
   * Excludes edges that belong to a face matching the given face filters.
   * @param faceFilters - One or more face filter builders to match against.
   */
  notBelongsToFace(...faceFilters: FilterBuilderBase<Face>[]): this;
  notBelongsToFace(...args: any[]): this {
    const filterBuilders: FilterBuilderBase<Face>[] = [];
    for (const arg of args) {
      if (arg instanceof SceneObject) {
        this.filters.push(new NotBelongsToFaceFromSceneObjectFilter(arg));
      } else {
        filterBuilders.push(arg as FilterBuilderBase<Face>);
      }
    }
    if (filterBuilders.length > 0) {
      this.filters.push(new NotBelongsToFaceFilter(filterBuilders));
    }
    return this;
  }

  /**
   * Selects edges on the outer loop of a face — the rim of a plate's top
   * face, leaving its bore rims out; the top rim of a thin loft, leaving the
   * wall's inner rim out. The face is given as face filters
   * (`face().onPlane('xy', 80)`) or as a face reference — a bucket accessor
   * like `lf.endFaces()`, or a select(). A reference is read for its
   * surface: the face lying on that surface *now* is the one whose loop is
   * taken, so the selection stays valid when a fillet or a boolean reshaped
   * the rim after the referenced feature built it. Loop membership is pure
   * topology — no tolerance, no radius, no length — so it survives dimension
   * edits.
   * @param faces - Face filter builders, or a scene object whose faces are the reference.
   */
  outerOf(...faces: (FilterBuilderBase<Face> | ISceneObject)[]): this {
    return this.wireMembership('outer', false, faces);
  }

  /**
   * Excludes edges on the outer loop of a face given as face filters or as a
   * face reference. An edge bounding no such face survives.
   * @param faces - Face filter builders, or a scene object whose faces are the reference.
   */
  notOuterOf(...faces: (FilterBuilderBase<Face> | ISceneObject)[]): this {
    return this.wireMembership('outer', true, faces);
  }

  /**
   * Selects edges on a hole loop of a face — a bore's rim on the plate's top
   * face, the inner rim of a thin loft's end face. Takes the same face
   * filters or face reference as `outerOf()`, and reads a reference by its
   * surface the same way, so the loop is the face's current one. An edge
   * belongs to two faces, and a bore rim is a hole of the top face but the
   * outer loop of the bore's wall: the face decides.
   * @param faces - Face filter builders, or a scene object whose faces are the reference.
   */
  holeOf(...faces: (FilterBuilderBase<Face> | ISceneObject)[]): this {
    return this.wireMembership('hole', false, faces);
  }

  /**
   * Excludes edges on a hole loop of a face given as face filters or as a
   * face reference. An edge bounding no such face survives.
   * @param faces - Face filter builders, or a scene object whose faces are the reference.
   */
  notHoleOf(...faces: (FilterBuilderBase<Face> | ISceneObject)[]): this {
    return this.wireMembership('hole', true, faces);
  }

  private wireMembership(role: WireRole, negate: boolean, args: (FilterBuilderBase<Face> | ISceneObject)[]): this {
    const filterBuilders: FilterBuilderBase<Face>[] = [];
    for (const arg of args) {
      if (arg instanceof SceneObject) {
        this.filters.push(new WireMembershipFromSceneObjectFilter(arg, role, negate));
      } else {
        filterBuilders.push(arg as FilterBuilderBase<Face>);
      }
    }
    if (filterBuilders.length > 0) {
      this.filters.push(new WireMembershipFilter(filterBuilders, role, negate));
    }
    return this;
  }

  /**
   * Selects the open rim of a surface: edges that bound exactly one face of
   * their body. A solid has none, and a seam is never one. The same rule
   * as a surface's `boundaryEdges()` bucket and the rim the viewport draws,
   * asked of every body in scope: `select(edge().boundary())` is every open
   * rim in the model. Pure topology — no size, no position — so it holds
   * through any edit.
   */
  boundary() {
    this.filters.push(new BoundaryFilter());
    return this;
  }

  /** Excludes the open rim of a surface, keeping the edges between two faces (and every edge of a solid). */
  notBoundary() {
    this.filters.push(new BoundaryFilter(true));
    return this;
  }

  /**
   * Selects edges shared by a face of `a` and a different face of `b` — the
   * seam where two groups of faces meet. Order does not matter, and the two
   * faces must be distinct, so `between(face(), face())` is every interior
   * edge and never a seam.
   *
   * ```js
   * edge().between(face().planar(), face().freeform())  // by description
   * edge().between(wall.sideFaces(), cap.faces())        // by reference
   * edge().between(fl.faces(), face())                   // where the fill meets anything
   * ```
   *
   * Each group is face filter builders or a face reference, as `outerOf()`
   * takes them, or an array of them (a face of any one counts). A builder
   * names the faces `select(builder)` would name among the bodies in scope.
   * A reference is read from the faces as they are now, by identity or by
   * the surface it lies on, so a later fillet that rebuilt the face does not
   * break the selection (a free-form face has no surface to match and is
   * matched by identity only).
   * @param a - The faces on one side: face filters, a face reference, or an array of them.
   * @param b - The faces on the other side.
   */
  between(a: FaceGroupArg | FaceGroupArg[], b: FaceGroupArg | FaceGroupArg[]): this {
    this.filters.push(new BetweenFilter(...EdgeFilterBuilder.betweenGroups('between(a, b)', arguments.length, a, b)));
    return this;
  }

  /**
   * Excludes edges shared by a face of `a` and a different face of `b`. An
   * edge bounding fewer than two faces (a surface's open rim) survives.
   * @param a - The faces on one side: face filters, a face reference, or an array of them.
   * @param b - The faces on the other side.
   */
  notBetween(a: FaceGroupArg | FaceGroupArg[], b: FaceGroupArg | FaceGroupArg[]): this {
    this.filters.push(new BetweenFilter(...EdgeFilterBuilder.betweenGroups('notBetween(a, b)', arguments.length, a, b), true));
    return this;
  }

  private static betweenGroups(call: string, count: number, a: FaceGroupArg | FaceGroupArg[], b: FaceGroupArg | FaceGroupArg[]): [ShapeGroup<Face>, ShapeGroup<Face>] {
    if (count !== 2 || a == null || b == null) {
      throw new Error(`${call}: takes two face groups — face filters or face references — one for each side (got ${count})`);
    }
    return [EdgeFilterBuilder.faceGroup(call, a), EdgeFilterBuilder.faceGroup(call, b)];
  }

  /**
   * Selects the perimeter of a group of faces: edges that bound exactly one
   * face of the group. For one face that is all of its loops (use
   * `outerOf()` / `holeOf()` to tell them apart); for connected faces it is
   * their outline — what a fill is built from; for
   * groups apart from each other, the outline of each.
   *
   * ```js
   * edge().boundaryOf(pocket.internalFaces())  // the mouth of a pocket
   * edge().boundaryOf(face().cylinder())       // the rims of every cylindrical face group
   * ```
   *
   * The faces are given as for `between()`: face filter builders or face
   * references, read from the faces as they are now. Several arguments
   * make one group.
   * @param faces - Face filter builders, or scene objects whose faces make the group.
   */
  boundaryOf(...faces: FaceGroupArg[]): this {
    this.filters.push(new BoundaryOfFilter(EdgeFilterBuilder.faceGroup('boundaryOf(...faces)', faces, true)));
    return this;
  }

  /**
   * Excludes the perimeter of a group of faces given as for `boundaryOf()`.
   * @param faces - Face filter builders, or scene objects whose faces make the group.
   */
  notBoundaryOf(...faces: FaceGroupArg[]): this {
    this.filters.push(new BoundaryOfFilter(EdgeFilterBuilder.faceGroup('notBoundaryOf(...faces)', faces, true), true));
    return this;
  }

  private static faceGroup(call: string, arg: FaceGroupArg | FaceGroupArg[], requireOne = false): ShapeGroup<Face> {
    const args = (Array.isArray(arg) ? arg : [arg]) as GroupArg<Face>[];
    if (requireOne && args.length === 0) {
      throw new Error(`${call}: name the faces — face filters or a face reference`);
    }
    try {
      return ShapeGroup.of<Face>('face', args);
    } catch (e) {
      throw new Error(`${call}: ${(e as Error).message}`);
    }
  }

  /**
   * Selects edges that geometrically intersect with edges of the given scene object.
   * @param sceneObject - A scene object whose edges are tested for intersection.
   */
  intersectsWith(sceneObject: ISceneObject) {
    const filter = new IntersectsWithFilter(sceneObject as SceneObject);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes edges that geometrically intersect with edges of the given scene object.
   * @param sceneObject - A scene object whose edges are tested for intersection.
   */
  notIntersectsWith(sceneObject: ISceneObject) {
    const filter = new NotIntersectsWithFilter(sceneObject as SceneObject);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects edges that are entirely above the given plane (in the direction of its normal). Besides a
   * standard plane or a plane feature, any scene object whose first shape is
   * a face works as the reference — a bucket accessor like `base.endFaces()`
   * — so the half-space follows the referenced feature through edits. The
   * offset runs along the resolved plane's normal.
   *
   * A line, a circle or an arc is judged by its two end vertices. Any other
   * curve — an ellipse, a spline — is judged by how far it reaches along
   * the plane's normal, so a spline that sags below the plane between its
   * ends is not above it. An edge that lies in the plane is on neither
   * side. With `partial`, an edge is kept when any of it is above.
   * @param plane - The reference plane, plane feature, or face selection.
   * @param offsetOrOptions - Offset distance, or an options object with `offset` and `partial`.
   */
  above(plane: PlaneLike | PlaneObjectBase | ISceneObject, offsetOrOptions?: number | { offset?: number; partial?: boolean }) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    const opts = typeof offsetOrOptions === 'number' ? { offset: offsetOrOptions } : (offsetOrOptions ?? {});
    const { offset = 0, partial = false } = opts;
    const planeRef: PlaneRefSource = plane instanceof PlaneObjectBase || plane instanceof SceneObject
      ? plane
      : new PlaneObject(normalizePlane(plane as PlaneLike));

    const filter = new AbovePlaneFilter(planeRef, partial, offset);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects edges that are entirely below the given plane (opposite to its normal direction). Besides a
   * standard plane or a plane feature, any scene object whose first shape is
   * a face works as the reference — a bucket accessor like `base.endFaces()`
   * — so the half-space follows the referenced feature through edits. The
   * offset runs along the resolved plane's normal. Edges are judged as for
   * {@link above}: a line, a circle or an arc by its two end vertices, any
   * other curve by how far it reaches along the plane's normal.
   * @param plane - The reference plane, plane feature, or face selection.
   * @param offsetOrOptions - Offset distance, or an options object with `offset` and `partial`.
   */
  below(plane: PlaneLike | PlaneObjectBase | ISceneObject, offsetOrOptions?: number | { offset?: number; partial?: boolean }) {
    if (!plane) {
      throw new Error('Plane is required');
    }

    const opts = typeof offsetOrOptions === 'number' ? { offset: offsetOrOptions } : (offsetOrOptions ?? {});
    const { offset = 0, partial = false } = opts;
    const planeRef: PlaneRefSource = plane instanceof PlaneObjectBase || plane instanceof SceneObject
      ? plane
      : new PlaneObject(normalizePlane(plane as PlaneLike));

    const filter = new BelowPlaneFilter(planeRef, partial, offset);
    this.filters.push(filter);
    return this;
  }

  /**
   * Restricts the selection to edges originating from the given scene objects.
   * Recursive: passing a container picks up edges from its descendants.
   * @param sceneObjects - Scene objects whose edges (and edges of their sub-shapes) are matched against.
   */
  from(...sceneObjects: ISceneObject[]): this {
    // Part definitions coerce to their built default variant at argument
    // time, so the donor's geometry precedes the consuming select().
    const filter = new FromSceneObjectFilter<Edge>(materializePartArgs(sceneObjects) as SceneObject[], "edge");
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects convex edges — outer corners, where the solid's two faces meet
   * at an angle opening outward. The classic fillet target: `e.sideEdges(edge().convex())`
   * rounds every outer vertical corner of a profile and leaves its inner
   * corners sharp.
   */
  convex() {
    this.filters.push(new ConvexityFilter('convex'));
    return this;
  }

  /** Excludes convex edges (outer corners). */
  notConvex() {
    this.filters.push(new ConvexityFilter('convex', true));
    return this;
  }

  /**
   * Selects concave edges — inner corners, where a boss meets its base or a
   * pocket wall meets its floor.
   */
  concave() {
    this.filters.push(new ConvexityFilter('concave'));
    return this;
  }

  /** Excludes concave edges (inner corners). */
  notConcave() {
    this.filters.push(new ConvexityFilter('concave', true));
    return this;
  }

  /**
   * Selects smooth edges — no corner at all, the two faces being tangent
   * there, as along a fillet's boundary.
   */
  smooth() {
    this.filters.push(new ConvexityFilter('smooth'));
    return this;
  }

  /** Excludes smooth (tangent-transition) edges. */
  notSmooth() {
    this.filters.push(new ConvexityFilter('smooth', true));
    return this;
  }

  /**
   * Selects edges of solids only, leaving out the edges of surfaces — what
   * a solid-only tool needs in a model that also holds a surface:
   * `fillet(2, select(edge().ofSolid()))`. The complement of {@link ofSurface}.
   */
  ofSolid() {
    this.filters.push(new BodyKindFilter<Edge>('solid'));
    return this;
  }

  /**
   * Selects edges of surfaces only — their open rims and the edges between
   * their faces — leaving out the edges of solids. A curve's edges, reached
   * through `.from()`, belong to no body and are of neither kind. The
   * complement of {@link ofSolid}.
   */
  ofSurface() {
    this.filters.push(new BodyKindFilter<Edge>('surface'));
    return this;
  }

  /**
   * Keeps the layer of edges farthest along a direction — every edge whose
   * center of mass lies at the maximum (within tolerance) along it. A box's
   * `farthest('z')` is its four top rim edges; chain order is evaluation
   * order, so `edge().line().farthest('z')` ranks only the lines.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  farthest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Edge>(checkDirection(direction, 'farthest(direction)'), { kind: 'farthest' }));
    return this;
  }

  /**
   * Excludes the layer of edges farthest along a direction.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  notFarthest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Edge>(checkDirection(direction, 'notFarthest(direction)'), { kind: 'farthest' }, true));
    return this;
  }

  /**
   * Keeps the layer of edges nearest along a direction — the minimum of the
   * center of mass along it (`nearest('z')` is the same as `farthest('-z')`).
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  nearest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Edge>(checkDirection(direction, 'nearest(direction)'), { kind: 'nearest' }));
    return this;
  }

  /**
   * Excludes the layer of edges nearest along a direction.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  notNearest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Edge>(checkDirection(direction, 'notNearest(direction)'), { kind: 'nearest' }, true));
    return this;
  }

  /**
   * Keeps the k-th layer of edges along a direction, counting layers of
   * equal center position from the near end (0-based); a negative index
   * counts from the far end, so `nth('z', -1)` is `farthest('z')`.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   * @param index - Layer index; out-of-range indices match nothing.
   */
  nth(direction: DirectionLike, index: number) {
    if (!Number.isInteger(index)) {
      throw new Error(`nth(direction, index): index must be an integer (got ${index})`);
    }
    this.filters.push(new ExtremalFilter<Edge>(checkDirection(direction, 'nth(direction, index)'), { kind: 'nth', index }));
    return this;
  }

  /**
   * Keeps the largest edges — by length unless a measure is given — including
   * every edge that ties with the largest.
   * @param measure - `'length'` (default) or `'radius'` for circular edges.
   */
  largest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Edge>('largest', measure));
    return this;
  }

  /**
   * Excludes the largest edges (and their ties).
   * @param measure - `'length'` (default) or `'radius'`.
   */
  notLargest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Edge>('largest', measure, true));
    return this;
  }

  /**
   * Keeps the smallest edges — by length unless a measure is given — including
   * every edge that ties with the smallest.
   * @param measure - `'length'` (default) or `'radius'` for circular edges.
   */
  smallest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Edge>('smallest', measure));
    return this;
  }

  /**
   * Excludes the smallest edges (and their ties).
   * @param measure - `'length'` (default) or `'radius'`.
   */
  notSmallest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Edge>('smallest', measure, true));
    return this;
  }

  static build() {
    return new EdgeFilterBuilder();
  }
}
