import { PlaneLike } from "../../math/plane.js";
import { normalizePlane } from "../../helpers/normalize.js";
import { Edge, Face } from "../../common/shapes.js";
import { materializePartArgs } from "../../features/part-args.js";
import { FilterBuilderBase } from "../filter-builder-base.js";
import { CircleFilter, NotCircleFilter } from "./circle-filter.js";
import { ConeFilter, NotConeFilter } from "./cone-filter.js";
import { CylinderCurveFilter, NotCylinderCurveFilter } from "./cylinder-curve.js";
import { CylinderFilter, NotCylinderFilter } from "./cylinder.js";
import { TorusFilter, NotTorusFilter } from "./torus-filter.js";
import { PlanarFilter, NotPlanarFilter } from "./planar-filter.js";
import { SphereFilter, NotSphereFilter } from "./sphere-filter.js";
import { FreeformFilter, NotFreeformFilter } from "./freeform-filter.js";
import { RevolvedFilter, NotRevolvedFilter } from "./revolved-filter.js";
import { ExtrudedFilter, NotExtrudedFilter } from "./extruded-filter.js";
import { FacingFilter, NotFacingFilter } from "./facing.js";
import { NotOnPlaneFilter, OnPlaneFilter } from "./on-plane.js";
import { NotParallelFilter, ParallelFilter } from "./parallel.js";
import { PlaneObject } from "../../features/plane.js";
import { PlaneObjectBase } from "../../features/plane-renderable-base.js";
import { AtIndexFilter, NotAtIndexFilter } from "../at-index.js";
import { MirrorIndex } from "../mirror-index.js";
import { HasEdgeFilter, NotHasEdgeFilter } from "./has-edge.js";
import { HasEdgeFromSceneObjectFilter, NotHasEdgeFromSceneObjectFilter } from "./has-object.js";
import { FromSceneObjectFilter } from "../from-object.js";
import { EdgeCountFilter, NotEdgeCountFilter } from "./edge-count.js";
import { IntersectsWithFilter, NotIntersectsWithFilter } from "./intersects-with.js";
import { AboveFacePlaneFilter, BelowFacePlaneFilter } from "./above-below.js";
import { EdgeFilterBuilder } from "../edge/edge-filter.js";
import { SceneObject } from "../../common/scene-object.js";
import { ISceneObject } from "../../core/interfaces.js";
import { PlaneRefSource } from "../plane-ref.js";
import { DirectionLike, checkDirection } from "../direction.js";
import { ExtremalFilter } from "../rank/extremal.js";
import { MeasureExtremeFilter, SizeMeasure } from "../rank/measure.js";
import { BodyKindFilter } from "../body-kind.js";
import { AdjacentToFilter } from "./adjacent-to.js";
import { ShapeGroup } from "../shape-group.js";

/**
 * What `adjacentTo()` takes: face or edge filter builders, or a reference to
 * faces or edges — a bucket accessor like `fl.faces()`, or a select().
 */
export type AdjacentArg = FilterBuilderBase<Face> | EdgeFilterBuilder | ISceneObject;

export class FaceFilterBuilder extends FilterBuilderBase<Face> {
  constructor() {
    super();
  }

  /**
   * Selects the face at the given index.
   * @param index - Zero-based face index.
   * @param shapes - The face array to index into.
   * @param originalShapes - Optional original face array before filtering.
   * @internal
   */
  atIndex(index: number, shapes: Face[], originalShapes?: Face[]) {
    const filter = new AtIndexFilter(MirrorIndex.FACES, index, shapes, originalShapes);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes the face at the given index.
   * @param index - Zero-based face index to exclude.
   * @param shapes - The face array to index into.
   * @param originalShapes - Optional original face array before filtering.
   * @internal
   */
  notAtIndex(index: number, shapes: Face[], originalShapes?: Face[]) {
    const filter = new NotAtIndexFilter(MirrorIndex.FACES, index, shapes, originalShapes);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects faces that lie on the given plane. Besides a standard plane or a
   * plane feature, any scene object whose first shape is a face works as the
   * reference — a bucket accessor like `e.endFaces()`, or a select(). The
   * face is only read to derive its plane (no plane feature is created, and
   * the referenced geometry is not consumed), so the reference stays valid
   * even when a later feature reshaped or consumed the face.
   *
   * Only a flat face lies on a plane, and geometry decides what is flat,
   * as for {@link planar}: a flat wall a loft or an import stores as a
   * B-spline surface is kept. A curved face is on no plane.
   * @param plane - The reference plane, plane feature, or face selection.
   * @param offset - Optional distance to offset a standard plane before matching.
   */
  onPlane(plane: PlaneLike | PlaneObjectBase | ISceneObject, offset = 0) {
    this.filters.push(new OnPlaneFilter(this.resolvePlaneSource(plane, offset)));
    return this;
  }

  /**
   * Excludes faces that lie on the given plane. Accepts the same references
   * as {@link onPlane}, including a face selection to read the plane from.
   * @param plane - The reference plane, plane feature, or face selection.
   * @param offset - Optional distance to offset a standard plane before matching.
   */
  notOnPlane(plane: PlaneLike | PlaneObjectBase | ISceneObject, offset = 0) {
    this.filters.push(new NotOnPlaneFilter(this.resolvePlaneSource(plane, offset)));
    return this;
  }

  /**
   * Normalize an `onPlane` argument to a filter source: plane features and
   * face selections pass through (their plane resolves lazily at match
   * time), a plane-like gets the offset applied and wrapped.
   */
  private resolvePlaneSource(
    plane: PlaneLike | PlaneObjectBase | ISceneObject,
    offset: number,
  ): PlaneObjectBase | SceneObject {
    if (!plane) {
      throw new Error('Plane is required');
    }
    if (plane instanceof PlaneObjectBase || plane instanceof SceneObject) {
      return plane;
    }
    let normalized = normalizePlane(plane as PlaneLike);
    if (offset) {
      normalized = normalized.offset(offset);
    }
    return new PlaneObject(normalized);
  }

  /**
   * Selects round flat faces: flat faces whose outer boundary is one full
   * circle. Holes are ignored, so a washer and a disc with a square hole
   * are kept along with a plain disc, and the diameter matched is the
   * outer circle's. A half disc, or a disc whose rim a cut has split into
   * arcs, has no full circle around it and is left out.
   * Geometry decides, not the kernel's storage: a B-spline face that lies flat,
   * bounded by a B-spline edge that traces a circle, counts as one.
   * @param diameter - Optional diameter of the outer circle to match.
   */
  circle(diameter?: number) {
    const filter = new CircleFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes circular (flat, disc-shaped) faces, optionally matching a specific diameter.
   * @param diameter - Optional diameter to exclude.
   */
  notCircle(diameter?: number) {
    const filter = new NotCircleFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects full cylindrical faces — ones that wrap all the way around their
   * axis and so carry a circular rim: a hole's bore, a boss's wall.
   * A partial cylinder (a fillet face, a bore cut open by a slot) is a
   * {@link cylinderCurve}. Geometry decides, not the kernel's storage: a
   * B-spline face that traces a cylinder — a lofted or swept wall, an
   * imported STEP face — counts as one.
   * @param diameter - Optional diameter to match.
   */
  cylinder(diameter?: number) {
    const filter = new CylinderFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes full cylindrical faces (see {@link cylinder}), optionally
   * matching a specific diameter.
   * @param diameter - Optional diameter to exclude.
   */
  notCylinder(diameter?: number) {
    const filter = new NotCylinderFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects partial cylindrical faces — ones that do not wrap all the way
   * around their axis: a fillet along an edge, a rounded corner of a pad, a
   * bore cut open by a slot. A full bore is a {@link cylinder}. A B-spline
   * face that traces a cylinder counts, as for {@link cylinder}.
   * @param diameter - Optional diameter to match (a fillet of radius r has diameter 2r).
   */
  cylinderCurve(diameter?: number) {
    const filter = new CylinderCurveFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes partial cylindrical faces (see {@link cylinderCurve}),
   * optionally matching a specific diameter.
   * @param diameter - Optional diameter to exclude.
   */
  notCylinderCurve(diameter?: number) {
    const filter = new NotCylinderCurveFilter(diameter);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects flat faces that are parallel to the given plane. A B-spline
   * face that lies flat counts as flat, as for {@link planar}; a curved
   * face is parallel to no plane.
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

    const filter = new ParallelFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes faces whose normal is parallel to the given plane.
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

    const filter = new NotParallelFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects toroidal faces, optionally matching major and/or minor radius.
   * A B-spline face that traces a torus counts as one.
   * @param majorRadius - Optional radius from the torus axis to the tube center.
   * @param minorRadius - Optional radius of the tube itself.
   */
  torus(majorRadius?: number, minorRadius?: number) {
    const filter = new TorusFilter(majorRadius, minorRadius);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes toroidal faces, optionally matching major and/or minor radius.
   * @param majorRadius - Optional radius from the torus axis to the tube center.
   * @param minorRadius - Optional radius of the tube itself.
   */
  notTorus(majorRadius?: number, minorRadius?: number) {
    const filter = new NotTorusFilter(majorRadius, minorRadius);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects planar (flat) faces. Geometry decides, not the kernel's storage:
   * a B-spline face that lies flat — a lofted or swept wall, an imported
   * STEP face — counts as one.
   */
  planar() {
    const filter = new PlanarFilter();
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes planar (flat) faces.
   */
  notPlanar() {
    const filter = new NotPlanarFilter();
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects conical faces. A B-spline face that traces a cone counts as one.
   */
  cone() {
    const filter = new ConeFilter();
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes conical faces.
   */
  notCone() {
    const filter = new NotConeFilter();
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects spherical faces — a ball, a domed cap, a ball-end fillet's
   * corner — optionally matching a specific diameter. A B-spline face that
   * traces a sphere counts as one.
   * @param diameter - Optional diameter to match: exactly for a true sphere, and within 0.001 mm for one traced by a B-spline, as {@link cylinder} matches its diameter.
   */
  sphere(diameter?: number) {
    this.filters.push(new SphereFilter(diameter));
    return this;
  }

  /**
   * Excludes spherical faces, optionally matching a specific diameter.
   * @param diameter - Optional diameter to exclude.
   */
  notSphere(diameter?: number) {
    this.filters.push(new NotSphereFilter(diameter));
    return this;
  }

  /**
   * Selects free-form faces — a loft between unlike sections, a sweep along
   * a winding path, an imported sculpted surface — that are no plane,
   * cylinder, cone, sphere or torus, and no {@link revolved} or
   * {@link extruded} surface. A B-spline face that traces one of the
   * elementary shapes is that shape, not free-form.
   */
  freeform() {
    this.filters.push(new FreeformFilter());
    return this;
  }

  /** Excludes free-form faces. */
  notFreeform() {
    this.filters.push(new NotFreeformFilter());
    return this;
  }

  /**
   * Selects revolved faces — a spline profile turned around an axis, a
   * vase's wall — that are no plane, cylinder, cone, sphere or torus (those
   * have their own predicates).
   */
  revolved() {
    this.filters.push(new RevolvedFilter());
    return this;
  }

  /** Excludes revolved faces. */
  notRevolved() {
    this.filters.push(new NotRevolvedFilter());
    return this;
  }

  /**
   * Selects extruded faces — the wall a spline or an ellipse sweeps when
   * pushed along a straight line — that are no plane or cylinder (those
   * have their own predicates).
   */
  extruded() {
    this.filters.push(new ExtrudedFilter());
    return this;
  }

  /** Excludes extruded faces. */
  notExtruded() {
    this.filters.push(new NotExtrudedFilter());
    return this;
  }

  /**
   * Selects faces that face a direction. A face faces along its mean
   * outward normal — the average of its normals over its whole surface,
   * weighted by area — and is kept when that lies within `within` degrees
   * of the direction. A flat face faces along its normal, a half-round end
   * faces its middle, a dome faces straight out of its pole. It works on
   * every kind of face, so it is the way to say "the top of this free-form
   * shape": `face().facing('z')` keeps a box's top and a dome, and leaves
   * out the walls.
   *
   * A face whose normals cancel out faces nowhere and is never kept,
   * whatever the angle: a bore, the wall of a round boss, a whole sphere
   * or torus. A surface's faces face the way the surface is oriented. Under
   * a repeat or a mirror the direction moves with the copy.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis. A plane name such as `'xy'` is not a direction and throws.
   * @param within - The largest angle, in degrees, between the face's mean normal and the direction (default 45).
   */
  facing(direction: DirectionLike, within: number = 45) {
    this.filters.push(new FacingFilter(checkDirection(direction, 'facing(direction, within)'), FaceFilterBuilder.checkWithin(within)));
    return this;
  }

  /**
   * Excludes faces that face a direction (see {@link facing}). A face that
   * faces nowhere — a bore, a whole sphere — faces no direction, so it is
   * kept.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis. A plane name such as `'xy'` is not a direction and throws.
   * @param within - The largest angle, in degrees, between the face's mean normal and the direction (default 45).
   */
  notFacing(direction: DirectionLike, within: number = 45) {
    this.filters.push(new NotFacingFilter(checkDirection(direction, 'notFacing(direction, within)'), FaceFilterBuilder.checkWithin(within)));
    return this;
  }

  private static checkWithin(within: number): number {
    if (!Number.isFinite(within) || within < 0 || within > 180) {
      throw new Error(`facing(direction, within): within must be an angle from 0 to 180 degrees (got ${within})`);
    }
    return within;
  }

  /**
   * Selects faces that intersect with the given plane.
   * @param plane - The reference plane to test intersection against.
   */
  intersectsWith(plane: PlaneLike | PlaneObjectBase) {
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

    const filter = new IntersectsWithFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes faces that intersect with the given plane.
   * @param plane - The reference plane to test intersection against.
   */
  notIntersectsWith(plane: PlaneLike | PlaneObjectBase) {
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

    const filter = new NotIntersectsWithFilter(planeObj);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects faces next to the given faces or edges: a face that shares an
   * edge with a referenced face, or that a referenced edge bounds. The
   * referenced faces themselves do not match.
   *
   * ```js
   * face().adjacentTo(fl.faces())                 // the neighbours of a fill
   * face().adjacentTo(select(edge().boundary()))  // the faces along the rim
   * face().adjacentTo(face().freeform())          // by description
   * ```
   *
   * Takes face filter builders, edge filter builders, or references to faces
   * or edges — a bucket accessor or a select(); a face of any one counts.
   * A filter builder names what `select(builder)` would name among the
   * bodies in scope. A face reference is read from the faces as they are
   * now, by identity or by the surface it lies on, so a later fillet that
   * rebuilt the face does not break the selection; an edge reference names
   * the edge itself. Pure topology — no size, no position.
   * @param refs - Face or edge filter builders, or scene objects whose faces or edges are the reference.
   */
  adjacentTo(...refs: AdjacentArg[]): this {
    this.filters.push(new AdjacentToFilter(...FaceFilterBuilder.adjacentGroups('adjacentTo(...refs)', refs)));
    return this;
  }

  /**
   * Excludes faces next to the given faces or edges, taken as for
   * `adjacentTo()`. The referenced faces themselves survive.
   * @param refs - Face or edge filter builders, or scene objects whose faces or edges are the reference.
   */
  notAdjacentTo(...refs: AdjacentArg[]): this {
    this.filters.push(new AdjacentToFilter(...FaceFilterBuilder.adjacentGroups('notAdjacentTo(...refs)', refs), true));
    return this;
  }

  /**
   * The face and edge groups `adjacentTo()` reads: face builders to the
   * one, edge builders to the other, and a reference to both — it counts
   * where its shapes do, faces or edges, which only resolving it tells.
   */
  private static adjacentGroups(call: string, refs: AdjacentArg[]): [ShapeGroup<Face>, ShapeGroup<Edge>] {
    if (refs.length === 0) {
      throw new Error(`${call}: name the faces or edges — filters or a reference`);
    }
    const faceArgs: (FilterBuilderBase<Face> | SceneObject)[] = [];
    const edgeArgs: (FilterBuilderBase<Edge> | SceneObject)[] = [];
    for (const ref of refs) {
      if (ref instanceof EdgeFilterBuilder) {
        edgeArgs.push(ref);
      }
      else if (ref instanceof SceneObject) {
        faceArgs.push(ref);
        edgeArgs.push(ref);
      }
      else if (ref instanceof FilterBuilderBase) {
        faceArgs.push(ref as FilterBuilderBase<Face>);
      }
      else {
        throw new Error(`${call}: expected a face or edge filter, or a reference to faces or edges (a bucket accessor or a select()), got ${String(ref)}`);
      }
    }
    try {
      return [ShapeGroup.of<Face>('face', faceArgs), ShapeGroup.of<Edge>('edge', edgeArgs)];
    } catch (e) {
      throw new Error(`${call}: ${(e as Error).message}`);
    }
  }

  /**
   * Selects faces that share an edge with the given scene object.
   *
   * `adjacentTo()` with an edge reference covers this use and is the
   * predicate to reach for: `hasEdge()` is slated for removal.
   * @param sceneObject - A scene object whose edges are matched against.
   */
  hasEdge(sceneObject: ISceneObject): this;
  /**
   * Selects faces that have edges matching all of the given edge filters.
   * Each edge filter builder must match at least one edge of the face.
   * @param edgeFilters - One or more edge filter builders. All must be satisfied.
   */
  hasEdge(...edgeFilters: EdgeFilterBuilder[]): this;
  hasEdge(...args: any[]): this {
    const filterBuilders: EdgeFilterBuilder[] = [];
    for (const arg of args) {
      if (arg instanceof SceneObject) {
        this.filters.push(new HasEdgeFromSceneObjectFilter(arg));
      } else {
        filterBuilders.push(arg as EdgeFilterBuilder);
      }
    }
    if (filterBuilders.length > 0) {
      this.filters.push(new HasEdgeFilter(filterBuilders));
    }
    return this;
  }

  /**
   * Excludes faces that share an edge with the given scene object.
   * @param sceneObject - A scene object whose edges are matched against.
   */
  notHasEdge(sceneObject: ISceneObject): this;
  /**
   * Excludes faces that have edges matching all of the given edge filters.
   * @param edgeFilters - One or more edge filter builders. If all are satisfied, the face is excluded.
   */
  notHasEdge(...edgeFilters: EdgeFilterBuilder[]): this;
  notHasEdge(...args: any[]): this {
    const filterBuilders: EdgeFilterBuilder[] = [];
    for (const arg of args) {
      if (arg instanceof SceneObject) {
        this.filters.push(new NotHasEdgeFromSceneObjectFilter(arg));
      } else {
        filterBuilders.push(arg as EdgeFilterBuilder);
      }
    }
    if (filterBuilders.length > 0) {
      this.filters.push(new NotHasEdgeFilter(filterBuilders));
    }
    return this;
  }

  /**
   * Selects faces with exactly the given number of edges. Only model edges
   * count: a cylinder's seam and the degenerate apex of a cone or pole of a
   * sphere are neither drawn nor counted, so a cylinder's side face has 2.
   * @param count - The exact number of edges to match.
   */
  edgeCount(count: number) {
    const filter = new EdgeCountFilter(count);
    this.filters.push(filter);
    return this;
  }

  /**
   * Excludes faces with the given number of edges.
   * @param count - The number of edges to exclude.
   */
  notEdgeCount(count: number) {
    const filter = new NotEdgeCountFilter(count);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects faces that are entirely above the given plane (in the direction of its normal). Besides a
   * standard plane or a plane feature, any scene object whose first shape is
   * a face works as the reference — a bucket accessor like `base.endFaces()`
   * — so the half-space follows the referenced feature through edits. The
   * offset runs along the resolved plane's normal.
   *
   * A face on a plane, cylinder, cone, sphere or torus that is bounded by
   * lines and circular edges is judged by the vertices of its boundary.
   * Any other face — one bounded by a spline or an ellipse, or a free-form
   * one — is judged by how far it reaches along the plane's normal, so a
   * face that bulges below the plane between its corners is not above it.
   * A flat face lying in the plane is on neither side. With `partial`, a
   * face is kept when any of it is above.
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

    const filter = new AboveFacePlaneFilter(planeRef, partial, offset);
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects faces that are entirely below the given plane (opposite to its normal direction). Besides a
   * standard plane or a plane feature, any scene object whose first shape is
   * a face works as the reference — a bucket accessor like `base.endFaces()`
   * — so the half-space follows the referenced feature through edits. The
   * offset runs along the resolved plane's normal. Faces are judged as for
   * {@link above}: by their boundary's vertices when the surface is a
   * plane, cylinder, cone, sphere or torus bounded by lines and circular
   * edges, and by how far they reach along the plane's normal otherwise.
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

    const filter = new BelowFacePlaneFilter(planeRef, partial, offset);
    this.filters.push(filter);
    return this;
  }

  /**
   * Restricts the selection to faces originating from the given scene objects.
   * Recursive: passing a container picks up faces from its descendants.
   * @param sceneObjects - Scene objects whose faces (and faces of their sub-shapes) are matched against.
   */
  from(...sceneObjects: ISceneObject[]): this {
    // Part definitions coerce to their built default variant at argument
    // time, so the donor's geometry precedes the consuming select().
    const filter = new FromSceneObjectFilter<Face>(materializePartArgs(sceneObjects) as SceneObject[], "face");
    this.filters.push(filter);
    return this;
  }

  /**
   * Selects faces of solids only, leaving out the faces of surfaces —
   * `select(face().planar().ofSolid())` in a model that also holds an
   * imported surface. The complement of {@link ofSurface}.
   */
  ofSolid() {
    this.filters.push(new BodyKindFilter<Face>('solid'));
    return this;
  }

  /**
   * Selects faces of surfaces only — bodies of faces that enclose no
   * volume, such as an imported surface — leaving out the faces of solids.
   * The complement of {@link ofSolid}.
   */
  ofSurface() {
    this.filters.push(new BodyKindFilter<Face>('surface'));
    return this;
  }

  /**
   * Keeps the layer of faces farthest along a direction — every edge whose
   * center of mass lies at the maximum (within tolerance) along it. A box's
   * `farthest('z')` is its top face; chain order is evaluation
   * order, so `face().planar().farthest('z')` ranks only the planar faces.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  farthest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Face>(checkDirection(direction, 'farthest(direction)'), { kind: 'farthest' }));
    return this;
  }

  /**
   * Excludes the layer of faces farthest along a direction.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  notFarthest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Face>(checkDirection(direction, 'notFarthest(direction)'), { kind: 'farthest' }, true));
    return this;
  }

  /**
   * Keeps the layer of faces nearest along a direction — the minimum of the
   * center of mass along it (`nearest('z')` is the same as `farthest('-z')`).
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  nearest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Face>(checkDirection(direction, 'nearest(direction)'), { kind: 'nearest' }));
    return this;
  }

  /**
   * Excludes the layer of faces nearest along a direction.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   */
  notNearest(direction: DirectionLike) {
    this.filters.push(new ExtremalFilter<Face>(checkDirection(direction, 'notNearest(direction)'), { kind: 'nearest' }, true));
    return this;
  }

  /**
   * Keeps the k-th layer of faces along a direction, counting layers of
   * equal center position from the near end (0-based); a negative index
   * counts from the far end, so `nth('z', -1)` is `farthest('z')`.
   * @param direction - `'x'`, `'y'`, `'z'`, `'-x'`, `'-y'`, `'-z'`, a vector, or an axis.
   * @param index - Layer index; out-of-range indices match nothing.
   */
  nth(direction: DirectionLike, index: number) {
    if (!Number.isInteger(index)) {
      throw new Error(`nth(direction, index): index must be an integer (got ${index})`);
    }
    this.filters.push(new ExtremalFilter<Face>(checkDirection(direction, 'nth(direction, index)'), { kind: 'nth', index }));
    return this;
  }

  /**
   * Keeps the largest faces — by area unless a measure is given — including
   * every face that ties with the largest.
   * @param measure - `'area'` (default) or `'radius'` for circular faces.
   */
  largest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Face>('largest', measure));
    return this;
  }

  /**
   * Excludes the largest faces (and their ties).
   * @param measure - `'area'` (default) or `'radius'`.
   */
  notLargest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Face>('largest', measure, true));
    return this;
  }

  /**
   * Keeps the smallest faces — by area unless a measure is given — including
   * every face that ties with the smallest.
   * @param measure - `'area'` (default) or `'radius'` for circular faces.
   */
  smallest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Face>('smallest', measure));
    return this;
  }

  /**
   * Excludes the smallest faces (and their ties).
   * @param measure - `'area'` (default) or `'radius'`.
   */
  notSmallest(measure: SizeMeasure = 'size') {
    this.filters.push(new MeasureExtremeFilter<Face>('smallest', measure, true));
    return this;
  }
}
