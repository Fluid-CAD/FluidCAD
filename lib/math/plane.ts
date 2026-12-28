import { Point, Point2D } from "./point.js";
import { Vector3d } from "./vector3d.js";
import { Axis, AxisLike } from "./axis.js";
import { Matrix4 } from "./matrix4.js";
import { Quaternion } from "./quaternion.js";
import { rad } from "../helpers/math-helpers.js";
import type { PlaneObjectBase } from "../features/plane-renderable-base.js";
import { SceneKinds } from "./scene-kinds.js";
import { IConnector, IPlane, ISceneObject } from "../core/interfaces.js";
import { mmTol } from "../units/tolerance.js";
import type { StandardPlane } from "./standard-plane.js";

/**
 * Which axes a plane's rotations turn around: the plane's own X, Y and normal
 * (`'local'`, the default) or the fixed world X, Y and Z (`'world'`).
 */
export type PlaneRotationAxes = 'local' | 'world';

export function isPlaneRotationAxes(value: unknown): value is PlaneRotationAxes {
  return value === 'local' || value === 'world';
}

export interface PlaneTransformOptions {
  /** Distance to move the plane along its normal. Applied before any rotation. */
  offset?: number;
  /** Rotation in degrees around the X axis — the plane's own, or the world's under `rotationAxes: 'world'`. */
  rotateX?: number;
  /** Rotation in degrees around the Y axis — the plane's own, or the world's under `rotationAxes: 'world'`. */
  rotateY?: number;
  /** Rotation in degrees around the Z axis — the plane's normal, or the world Z under `rotationAxes: 'world'`. */
  rotateZ?: number;
  /**
   * The axes the rotations turn around. `'local'` (the default) is the plane's
   * own X, Y and normal: X first, then Y as the X turn left it, then the
   * normal as both turns left it. They pass through the plane's origin (after
   * the offset), so the plane tilts in place. `'world'` is the fixed world X,
   * Y and Z, in that order. They pass through the world origin, so an offset
   * plane orbits it rather than tilting in place.
   */
  rotationAxes?: PlaneRotationAxes;
}

export class Plane {
  /** Authored station from plane(path, position), before local profile offsets/rotations. */
  pathStation?: { point: Point; tangent: Vector3d };
  public readonly yDirection: Vector3d;
  public readonly xAxis: Axis;
  public readonly yAxis: Axis;
  public readonly zAxis: Axis;

  constructor(
    public readonly origin: Point,
    public readonly xDirection: Vector3d,
    public readonly normal: Vector3d,
    yDirection?: Vector3d
  ) {
    this.yDirection = yDirection ?? this.xDirection.cross(this.normal).normalize().multiply(-1);
    this.xAxis = new Axis(this.origin, this.xDirection);
    this.yAxis = new Axis(this.origin, this.yDirection);
    this.zAxis = new Axis(this.origin, this.normal);
  }

  worldToLocal(point: Point): Point2D {
    const v = this.origin.vectorTo(point);
    return new Point2D(v.dot(this.xDirection), v.dot(this.yDirection));
  }

  localToWorld(point: Point2D): Point {
    return this.origin
      .add(this.xDirection.multiply(point.x))
      .add(this.yDirection.multiply(point.y));
  }

  offset(distance: number): Plane {
    const newOrigin = this.origin.add(this.normal.multiply(distance));
    const plane = new Plane(newOrigin, this.xDirection, this.normal);
    plane.pathStation = this.pathStation;
    return plane;
  }

  transform(options: PlaneTransformOptions): Plane {
    const plane = this.applyMatrix(this.getTransformMatrix(options));
    plane.pathStation = this.pathStation;
    return plane;
  }

  getTransformMatrix(options: PlaneTransformOptions): Matrix4 {
    const offset = options.offset || 0;
    const offsetVec = this.normal.multiply(offset);
    const offsetMatrix = offset
      ? Matrix4.fromTranslation(offsetVec.x, offsetVec.y, offsetVec.z)
      : Matrix4.identity();

    if (options.rotationAxes !== undefined && !isPlaneRotationAxes(options.rotationAxes)) {
      throw new Error(`plane: rotationAxes must be 'local' or 'world', got ${JSON.stringify(options.rotationAxes)}`);
    }

    const hasRotation = options.rotateX || options.rotateY || options.rotateZ;
    if (!hasRotation) {
      return offsetMatrix;
    }

    // Compose the three turns into one quaternion. The offset doesn't change
    // the orientation, so the local axes are read off this plane as it is.
    //
    // Local axes are intrinsic: X first, then Y as the X turn left it, then
    // the normal as both left it — which is the product qx·qy·qz over the
    // plane's untouched axes. World axes are extrinsic: X, then Y, then Z,
    // all fixed — the product qz·qy·qx. The multiplication order and the
    // pivot differ, nothing else.
    const world = options.rotationAxes === 'world';
    const turns: [number | undefined, Vector3d, Vector3d][] = [
      [options.rotateX, this.xDirection, Vector3d.unitX()],
      [options.rotateY, this.yDirection, Vector3d.unitY()],
      [options.rotateZ, this.normal, Vector3d.unitZ()],
    ];
    let q = Quaternion.identity();
    for (const [angle, localAxis, worldAxis] of turns) {
      if (!angle) {
        continue;
      }
      const turn = Quaternion.fromAxisAngle(world ? worldAxis : localAxis, rad(angle));
      q = world ? turn.multiply(q) : q.multiply(turn);
    }

    // Each turn is around its axis LINE: the local axes pass through the
    // plane's origin after the offset, so the plane tilts in place; the world
    // axes pass through the world origin, so an offset plane orbits it.
    const pivot = world ? Point.origin() : this.origin.add(offsetVec);
    const toOrigin = Matrix4.fromTranslation(-pivot.x, -pivot.y, -pivot.z);
    const rotation = Matrix4.fromQuaternion(q);
    const fromOrigin = Matrix4.fromTranslation(pivot.x, pivot.y, pivot.z);
    const rotationMatrix = fromOrigin.multiply(rotation).multiply(toOrigin);

    return rotationMatrix.multiply(offsetMatrix);
  }

  applyMatrix(matrix: Matrix4): Plane {
    const plane = new Plane(
      matrix.transformPoint(this.origin),
      matrix.transformDirection(this.xDirection),
      matrix.transformDirection(this.normal),
      matrix.transformDirection(this.yDirection)
    );
    if (this.pathStation) plane.pathStation = {
      point: matrix.transformPoint(this.pathStation.point),
      tangent: matrix.transformDirection(this.pathStation.tangent),
    };
    return plane;
  }

  translateAlongNormal(distance: number): Plane {
    return this.offset(distance);
  }

  translate(dx: number, dy: number, dz: number): Plane {
    return new Plane(
      this.origin.translate(dx, dy, dz),
      this.xDirection,
      this.normal
    );
  }

  translateVector(v: Vector3d): Plane {
    return this.translate(v.x, v.y, v.z);
  }

  rotateAroundAxis(axis: Axis, angle: number): Plane {
    const toOrigin = Matrix4.fromTranslation(-axis.origin.x, -axis.origin.y, -axis.origin.z);
    const rotate = Matrix4.fromAxisAngle(axis.direction, angle);
    const fromOrigin = Matrix4.fromTranslation(axis.origin.x, axis.origin.y, axis.origin.z);
    const matrix = fromOrigin.multiply(rotate).multiply(toOrigin);

    return this.applyMatrix(matrix);
  }

  normalizeAxis(axis: AxisLike): Axis | null {
    if (typeof axis === "string") {
      switch (axis) {
        case "x":
          return this.xAxis;
        case "y":
          return this.yAxis;
        case "z":
          return this.zAxis;
      }
    }
    if (axis instanceof Axis) {
      return axis;
    }
    return null;
  }

  normalizeAxisSafe(axis: AxisLike): Axis | null {
    try {
      return this.normalizeAxis(axis);
    } catch {
      return null;
    }
  }

  projectPoint(point: Point): Point {
    const v = this.origin.vectorTo(point);
    const distance = v.dot(this.normal);
    return point.subtract(this.normal.multiply(distance));
  }

  distanceToPoint(point: Point): number {
    const v = this.origin.vectorTo(point);
    return Math.abs(v.dot(this.normal));
  }

  distanceToPlane(other: Plane): number {
    return Math.abs(this.signedDistanceToPoint(other.origin));
  }

  signedDistanceToPoint(point: Point): number {
    const v = this.origin.vectorTo(point);
    return v.dot(this.normal);
  }

  /** `tolerance` is a distance; the default is 1e-10 mm in the active unit. */
  containsPoint(point: Point, tolerance: number = mmTol(1e-10)): boolean {
    return Math.abs(this.signedDistanceToPoint(point)) <= tolerance;
  }

  isParallelTo(other: Plane, tolerance: number = 1e-10): boolean {
    return this.normal.isParallelTo(other.normal, tolerance);
  }

  isCoplanarWith(other: Plane, linearTolerance: number = mmTol(1e-10), angularTolerance: number = 1e-10): boolean {
    if (!this.isParallelTo(other, angularTolerance)) {
      return false;
    }
    return this.containsPoint(other.origin, linearTolerance);
  }

  reverse(): Plane {
    return new Plane(this.origin, this.xDirection.negate(), this.normal.negate());
  }

  withReversedNormal(): Plane {
    return new Plane(this.origin, this.xDirection.negate(), this.normal.negate());
  }

  mirrorAroundPoint(point: Point): Plane {
    const matrix = Matrix4.mirrorPoint(point);
    return this.applyMatrix(matrix);
  }

  mirrorAroundPlane(planeNormal: Vector3d, pointOnPlane: Point): Plane {
    const matrix = Matrix4.mirrorPlane(planeNormal, pointOnPlane);
    return this.applyMatrix(matrix);
  }

  mirrorAroundAxis(axis: Axis): Plane {
    const matrix = Matrix4.mirrorAxis(axis.origin, axis.direction);
    return this.applyMatrix(matrix);
  }

  compareTo(other: Plane, tolerance: number = 0): boolean {
    return (
      this.origin.equals(other.origin, tolerance) &&
      this.xDirection.equals(other.xDirection, tolerance) &&
      this.normal.equals(other.normal, tolerance)
    );
  }

  clone(): Plane {
    return new Plane(
      this.origin.clone(),
      this.xDirection.clone(),
      this.normal.clone(),
    );
  }

  toString(): string {
    return `Plane(origin: ${this.origin.toString()}, xDirection: ${this.xDirection.toString()}, normal: ${this.normal.toString()})`;
  }

  static XY(): Plane {
    return new Plane(Point.origin(), Vector3d.unitX(), Vector3d.unitZ());
  }

  static XZ(): Plane {
    return new Plane(Point.origin(), Vector3d.unitX(), Vector3d.unitY().negate());
  }

  static YZ(): Plane {
    return new Plane(Point.origin(), Vector3d.unitY(), Vector3d.unitX());
  }

  /**
   * The canonical in-plane X direction for a face normal. World up (+Z) is
   * projected onto the plane to give Y, so a sketch on any non-horizontal
   * face reads upright and X = Y × normal is the same predictable
   * horizontal vector whatever operation built the face. A near-horizontal
   * face has no meaningful uphill direction, so it falls back to +Y.
   *
   * The rule reproduces all six standard planes exactly: a face lying in the
   * XZ plane gets the frame `sketch('xz', …)` would have given it. It is
   * also the convention connectors already use (see `buildOrthonormalFrame`),
   * so a connector and a sketch on the same face now agree.
   */
  static uprightXDirection(normal: Vector3d): Vector3d {
    const z = normal.normalize();
    const worldUp = Vector3d.unitZ();
    const upRef = Math.abs(z.dot(worldUp)) > 0.9 ? Vector3d.unitY() : worldUp;
    const y = upRef.subtract(z.multiply(upRef.dot(z))).normalize();
    return y.cross(z).normalize();
  }

  /**
   * A plane through `origin` with the given `normal`, oriented by
   * {@link uprightXDirection}. Unlike {@link fromPointAndNormal}, whose
   * in-plane axes are an arbitrary basis, this frame is stable and upright.
   */
  static upright(origin: Point, normal: Vector3d): Plane {
    return new Plane(origin, Plane.uprightXDirection(normal), normal.normalize());
  }

  static fromPointAndNormal(point: Point, normal: Vector3d): Plane {
    const n = normal.normalize();
    let xDir: Vector3d;
    if (Math.abs(n.x) < 0.9) {
      xDir = n.cross(Vector3d.unitX()).normalize();
    } else {
      xDir = n.cross(Vector3d.unitY()).normalize();
    }
    return new Plane(point, xDir, n);
  }

  static fromThreePoints(p1: Point, p2: Point, p3: Point): Plane {
    const v1 = p1.vectorTo(p2);
    const v2 = p1.vectorTo(p3);
    const normal = v1.cross(v2).normalize();
    const xDir = v1.normalize();
    return new Plane(p1, xDir, normal);
  }

  static projectPoint(point: Point, planeOrigin: Point, planeNormal: Vector3d): Point {
    const v = planeOrigin.vectorTo(point);
    const distance = v.dot(planeNormal);
    return point.subtract(planeNormal.multiply(distance));
  }
}

export type { StandardPlane };

/** Every standard plane name: six planes, each under its axis name and its view name. */
export const STANDARD_PLANES: readonly StandardPlane[] = [
  "xy", "xz", "yz", "-xy", "-xz", "-yz",
  "top", "bottom", "front", "back", "left", "right",
];

export function isStandardPlane(value: unknown): value is StandardPlane {
  return typeof value === "string" && (STANDARD_PLANES as readonly string[]).includes(value);
}

/** The six views a standard plane is looked at from. */
export type StandardView = "top" | "bottom" | "front" | "back" | "right" | "left";

/**
 * The view a standard plane shows — where the viewer stands, on the side its
 * normal points to: `'xy'` and `'top'` are both the top view, `'-xz'` and
 * `'back'` the back view.
 */
export function standardPlaneView(plane: StandardPlane): StandardView {
  switch (plane) {
    case "xy":
    case "top":
      return "top";
    case "-xy":
    case "bottom":
      return "bottom";
    case "xz":
    case "front":
      return "front";
    case "-xz":
    case "back":
      return "back";
    case "yz":
    case "right":
      return "right";
    case "-yz":
    case "left":
      return "left";
  }
}

export type PlaneLike = StandardPlane | Plane | IPlane | PlaneObjectBase;

/**
 * What a tool takes as a direction (`.direction(…)`): an axis the way an
 * axis is given everywhere else (a world axis name, an `axis()`, a connector
 * for its Z axis, a straight edge), or a plane (a plane name, a `plane()`, a
 * planar face), which stands for its normal. Read by `DirectionInput`.
 *
 * Not the `DirectionLike` of the rank filters (`nearest('-z')`), which takes
 * signed axis names and vectors and refuses plane names on purpose.
 */
export type DirectionInputLike = AxisLike | PlaneLike | IConnector | ISceneObject;

export function isPlaneLike(value: unknown): value is PlaneLike {
  return value instanceof Plane || SceneKinds.is('plane', value) || isStandardPlane(value);
}

export function toPlane(value: PlaneLike): Plane {
  if (value instanceof Plane) {
    return value;
  }
  switch (value) {
    case "xy":
    case "top":
      return Plane.XY();
    case "-xy":
    case "bottom":
      return Plane.XY().reverse();
    case "xz":
    case "front":
      return Plane.XZ();
    case "-xz":
    case "back":
      return Plane.XZ().reverse();
    case "yz":
    case "right":
      return Plane.YZ();
    case "-yz":
    case "left":
      return Plane.YZ().reverse();
  }
}
