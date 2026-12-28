import { SceneObject } from "../common/scene-object.js";
import { ShapeType } from "../common/shape-type.js";
import { Shape, ShapeFilter } from "../common/shape.js";
import { Vertex } from "../common/vertex.js";
import { Plane } from "../math/plane.js";
import { Point, Point2D } from "../math/point.js";
import { withUnit } from "../units/registry.js";
import { SceneKinds } from "../math/scene-kinds.js";

export class LazyVertex extends SceneObject {

  private _isBuilt: boolean = false;

  /**
   * `literal` is the point a plain coordinate was normalized from: the point
   * accessors answer from it directly, so a `line([0, 0], [10, 0])` never
   * builds kernel vertices it would only read the coordinates back from
   * (and, held outside the scene, could never free).
   */
  constructor(private uniqueName: string, private getShapesFn: () => Shape[], private literal: Point | null = null) {
    super();
  }

  build() {
    const shapes = this.getShapesFn();
    if (shapes.length === 0) {
      throw new Error(`LazyVertex::build - getShapesFn returned empty array for uniqueName: ${this.uniqueName}`);
    }

    if (shapes.length > 1) {
      throw new Error(`LazyVertex::build - getShapesFn returned more than one shape for uniqueName: ${this.uniqueName}`);
    }

    this.addShapes(shapes);
  }

  override isLazy(): boolean {
    return true;
  }

  override getShapes(filter?: ShapeFilter, type?: ShapeType): Shape[] {
    if (this._isBuilt) {
      return super.getShapes(filter, type);
    }

    withUnit(this.getUnit(), () => this.build());
    this._isBuilt = true;
    const shapes = super.getShapes(filter, type);
    return shapes;
  }

  asPoint() {
    if (this.literal) {
      return this.literal;
    }
    const vertex = this.getShapes({ excludeMeta: false }, 'vertex')[0] as Vertex;
    return vertex.toPoint();
  }

  asPoint2D() {
    if (this.literal) {
      return new Point2D(this.literal.x, this.literal.y);
    }
    const vertex = this.getShapes({ excludeMeta: false }, 'vertex')[0] as Vertex;
    return vertex.toPoint2D();
  }

  reverse() {
    return new LazyVertex(`${this.uniqueName}-reversed`, () => {
      const vertex = this.getShapes({ excludeMeta: false }, 'vertex')[0] as Vertex;
      const point = vertex.toPoint();
      const reversedPoint = point.negate()
      const reversedVertex = Vertex.fromPoint(reversedPoint);
      return [reversedVertex];
    });
  }

  compareTo(other: LazyVertex): boolean {
    return super.compareTo(other) && this.uniqueName === other.uniqueName;
  }

  override createCopy(_remap: Map<SceneObject, SceneObject>): SceneObject {
    return new LazyVertex(this.uniqueName, this.getShapesFn, this.literal);
  }

  getType(): string {
    return "lazy-vertex";
  }

  serialize() {
    return {
    }
  }

  static fromVertex(vertex: Vertex) {
    const point = vertex.toPoint();
    const uniqueName = `lazy-vertex-${point.x}-${point.y}-${point.z}`;
    return new LazyVertex(uniqueName, () => [vertex]);
  }
}

// Accepted wherever a point is: see `SceneKinds`.
SceneKinds.register('point', LazyVertex);
