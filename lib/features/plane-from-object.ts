import { BuildSceneObjectContext, SceneObject } from "../common/scene-object.js";
import { EdgePlanePosition, PlaneRenderableOptions } from "../core/plane.js";
import { PlaneObjectBase } from "./plane-renderable-base.js";
import { FaceOps } from "../oc/face-ops.js";
import { ShapeOps } from "../oc/shape-ops.js";
import { WireOps } from "../oc/wire-ops.js";
import { PathFrame, PathSampler } from "../oc/path-sampler.js";
import { SelectSceneObject } from "./select.js";
import { Edge } from "../common/edge.js";
import { Face } from "../common/face.js";
import { Point } from "../math/point.js";
import { Plane } from "../math/plane.js";
import { requireShapes } from "../common/operand-check.js";
import { BuildError } from "../common/build-error.js";
import { mmTol } from "../units/tolerance.js";
import { FoldWalls } from "./sheet-metal/fold-walls.js";

export class PlaneFromObject extends PlaneObjectBase {
  /** State key of the face the plane lies on. */
  private static readonly FACE_UNDER_KEY = 'face-under';

  constructor(
    public sourceObject: SceneObject,
    public optionsOrPosition?: PlaneRenderableOptions | EdgePlanePosition
  ) {
    super();
  }

  override validate() {
    // PlaneObjectBase sources expose the plane directly — no shapes required.
    if (this.sourceObject instanceof PlaneObjectBase) {
      return;
    }
    requireShapes(this.sourceObject, "source", "plane", { filter: { excludeGuide: false } });
  }

  build(context?: BuildSceneObjectContext) {
    // An edge source produces a plane normal to the edge at a position along
    // it. The face-vs-edge decision is deferred to here (rather than the
    // plane() builder) because the source shape type is only known once the
    // selection has been resolved.
    if (!(this.sourceObject instanceof PlaneObjectBase)) {
      const shapes = this.sourceObject.getShapes({ excludeGuide: false });
      if (shapes.length === 1 && shapes[0].isEdge()) {
        this.buildFromEdge(context, shapes[0] as Edge);
        return;
      }
    }

    let plane: Plane;
    let sourceFace: Face;
    let center: Point | undefined;

    if (this.sourceObject instanceof PlaneObjectBase) {
      plane = this.getFromPlaneObject(this.sourceObject);
      center = (this.sourceObject as PlaneObjectBase).getPlaneCenter();
    } else {
      const extract = this.getFromSceneObject(this.sourceObject, context?.getSceneObjects() ?? []);

      plane = extract.plane;
      sourceFace = extract.sourceFace;
    }

    this.sourceObject.removeShapes(this);

    if (sourceFace) {
      const bbox = ShapeOps.getBoundingBox(sourceFace.getShape());
      center = new Point(bbox.centerX, bbox.centerY, bbox.centerZ);
    }

    const options = this.faceOptions();
    // The plane lies on its face only while nothing moves it off: a feature
    // built on a sketch drawn there can then ask which face that was.
    this.setState(PlaneFromObject.FACE_UNDER_KEY, sourceFace && !options ? sourceFace : null);
    if (options) {
      // Apply the same transform to the center so the preview face stays on
      // the rotated plane instead of floating at its pre-rotation position.
      const matrix = plane.getTransformMatrix(options);
      const station = plane.pathStation;
      plane = plane.applyMatrix(matrix);
      plane.pathStation = station;
      if (center) {
        center = center.transform(matrix);
      }
    }

    const transform = context?.getTransform() ?? null;
    if (transform) {
      plane = plane.applyMatrix(transform);

      if (center) {
        center = center.transform(transform);
      }
    }

    if (center) {
      this.setState('plane-center', center);
    }

    this.setState('plane', plane);

    const face = FaceOps.planeToFace(plane, center);

    face.markAsMetaShape();
    this.addShape(face);
  }

  /**
   * Builds a plane normal to `edge` at the configured position. The edge
   * tangent at that point becomes the plane normal; the in-plane axes are
   * an arbitrary (but deterministic) basis around it. Transform options
   * post-transform the derived plane (position defaults to the start),
   * exactly like the face path.
   */
  private buildFromEdge(context: BuildSceneObjectContext | undefined, edge: Edge) {
    const t = normalizeEdgePosition(this.optionsOrPosition);
    const frame = sampleEdgeFrame(edge, t);

    // The forward tangent points *into* the edge at the start, so the plane
    // would face inward there. Flip it at the start endpoint so it faces
    // outward — like an extrude's start cap (the end already faces outward via
    // the forward tangent). Interior/end positions keep the forward tangent.
    const normal = t <= 0 ? frame.tangent.negate() : frame.tangent;

    let plane = Plane.fromPointAndNormal(frame.point, normal);
    let center: Point = frame.point;

    // Unlike the face path, an edge is only *referenced* to derive the plane —
    // it is not consumed, so it stays available to its owning solid and to
    // other features.

    const options = this.optionsOrPosition;
    if (typeof options === 'object' && options !== null) {
      const matrix = plane.getTransformMatrix(options);
      plane = plane.applyMatrix(matrix);
      center = center.transform(matrix);
    }

    plane.pathStation = { point: frame.point, tangent: frame.tangent };

    const transform = context?.getTransform() ?? null;
    if (transform) {
      plane = plane.applyMatrix(transform);
      center = center.transform(transform);
    }

    this.setState('plane-center', center);
    this.setState('plane', plane);

    const face = FaceOps.planeToFace(plane, center);
    face.markAsMetaShape();
    this.addShape(face);
  }

  /**
   * Resolves the second argument for a face/plane source. A bare number is a
   * normal-offset distance; a string position is only meaningful for edges
   * and is rejected here.
   */
  private faceOptions(): PlaneRenderableOptions | undefined {
    const value = this.optionsOrPosition;
    if (value == null) {
      return undefined;
    }
    if (typeof value === 'number') {
      return { offset: value };
    }
    if (typeof value === 'string') {
      throw new Error(`Plane: position '${value}' is only valid for an edge source`);
    }
    return value;
  }

  /**
   * The face the plane was taken from, as it stood when the plane built,
   * while the plane still lies on it: null for a plane given an offset or a
   * rotation, a plane from an edge or from another plane, and a copy's
   * plane (which wraps the original's).
   */
  getFaceUnder(): Face | null {
    return this.getState(PlaneFromObject.FACE_UNDER_KEY) ?? null;
  }

  /**
   * The plane of the selection: its first face's. A selection of several
   * faces names a plane only while they share one — the pieces a cut left
   * of a face do; the walls a fold left of one do not, and taking the first
   * would land the plane on whichever wall happens to come first. Those are
   * refused, naming what would name one plane: `sceneObjects` is where the
   * folds whose walls the faces are are looked for.
   */
  getFromSceneObject(sceneObject: SceneObject, sceneObjects: SceneObject[] = []) {
    const shapes = sceneObject.getShapes();

    if (shapes.length === 0) {
      throw new Error("Plane: Selected object has no shapes to extract plane from");
    }

    let sourceFace: Face = shapes[0] as Face;

    if (!sourceFace.isFace()) {
      throw new Error("Plane: Selected shape is not a face; cannot extract plane: " + sourceFace.getType());
    }

    const faces = shapes.filter((shape): shape is Face => shape.isFace());
    if (faces.length > 1 && !PlaneFromObject.shareOnePlane(faces)) {
      throw PlaneFromObject.severalPlanes(faces, sceneObjects);
    }

    let plane = sourceFace.getPlane();

    return { plane, sourceFace };
  }

  /** Whether `faces` are all flat and lie on one plane, whichever way each looks. */
  private static shareOnePlane(faces: Face[]): boolean {
    const first = FaceOps.tryGetPlane(faces[0]);
    return faces.every(face => {
      const plane = FaceOps.tryGetPlane(face);
      return first !== null && plane !== null && first.isCoplanarWith(plane, mmTol(1e-6), 1e-6);
    });
  }

  /** The refusal of a selection whose faces share no plane, naming the fold walls that would each name one. */
  private static severalPlanes(faces: Face[], sceneObjects: SceneObject[]): BuildError {
    const diagnostic = `The selection names ${faces.length} faces that are not on one plane, so it gives no plane to build on.`;
    const calls = FoldWalls.naming(faces, sceneObjects);
    if (calls.length === 0) {
      return new BuildError(diagnostic, "Name one face of it: give the accessor an index or a filter, e.g. e.sideFaces(0).");
    }
    const folds = [...new Set(calls.map(call => call.fold))];
    const hint = folds.map(fold => {
      const v = FoldWalls.variableHint(fold);
      const own = calls.filter(call => call.fold === fold).map(call => `${v}.${call.call}`);
      const listed = own.length > 1 ? `${own.slice(0, -1).join(', ')} or ${own[own.length - 1]}` : own[0];
      const named = fold.hasCustomName() ? ` "${fold.getName()}"` : '';
      return `${listed}, with ${v} the ${fold.getType()}${named}`;
    }).join('; ');
    return new BuildError(diagnostic, `A fold left that face as walls on different planes. Name one wall through the fold: ${hint}.`);
  }

  getFromPlaneObject(sceneObject: PlaneObjectBase) {
    let plane = sceneObject.getPlane();

    return plane;
  }

  override getDependencies(): SceneObject[] {
    return [];
  }

  override createCopy(remap: Map<SceneObject, SceneObject>): SceneObject {
    // The copy wraps this (already-built) plane as its source and applies the
    // clone transform on top of the resolved plane. optionsOrPosition must NOT
    // be passed along: the resolved plane already includes the offset/rotation
    // (or edge position), so re-applying it would double it — e.g. a mirrored
    // clone of plane(face, 6.3) landing 6.3 below the mirrored source plane.
    return new PlaneFromObject(this);
  }

  compareTo(other: PlaneFromObject): boolean {
    if (!(other instanceof PlaneFromObject)) {
      return false;
    }

    if (!super.compareTo(other)) {
      return false;
    }

    if (!this.sourceObject.compareTo(other.sourceObject)) {
      return false;
    }

    if (JSON.stringify(this.optionsOrPosition) !== JSON.stringify(other.optionsOrPosition)) {
      return false;
    }

    return true;
  }

  getUniqueType(): string {
    return 'plane-from-face';
  }

  serialize() {
    const plane = this.getPlane()
    if (!plane) {
      // build() failed (e.g. a non-planar source face) and the render layer has
      // already captured the real error via setError. Emit a benign payload so
      // serialization doesn't mask that error with a null dereference — and so
      // one bad plane doesn't abort the whole scene render.
      return { options: this.optionsOrPosition };
    }
    return {
      origin: plane.origin,
      xDirection: plane.xDirection,
      yDirection: plane.yDirection,
      normal: plane.normal,
      options: this.optionsOrPosition,
      center: this.getState('plane-center') || plane.origin,
    }
  }
}

/**
 * Evaluates the point and unit (forward) tangent on `edge` at a normalized
 * position `t` (`0` = start, `1` = end), measured by arc length.
 *
 * Shared with the plane ghost, which samples the same frame per keystroke —
 * hence the wire built to carry the sampler is freed here rather than left to
 * the caller. It is a temporary over `edge`'s own handle, so `edge` itself is
 * untouched.
 */
export function sampleEdgeFrame(edge: Edge, t: number): PathFrame {
  const wire = WireOps.makeWireFromEdges([edge]);
  const sampler = new PathSampler(wire);
  try {
    return sampler.evalAt(t * sampler.length);
  } finally {
    sampler.dispose();
    wire.dispose();
  }
}

function normalizeEdgePosition(
  position: PlaneRenderableOptions | EdgePlanePosition | undefined
): number {
  if (position === undefined) {
    return 0;
  }
  if (typeof position === 'number') {
    return position;
  }
  // Transform options act on the derived plane, not the position — the
  // plane is taken at the edge start, then offset/rotated.
  if (typeof position === 'object') {
    return 0;
  }
  switch (position) {
    case 'start':
      return 0;
    case 'middle':
      return 0.5;
    case 'end':
      return 1;
    default:
      throw new Error(
        "Plane: an edge plane takes a 0–1 position, 'start'/'middle'/'end', or transform options"
      );
  }
}
