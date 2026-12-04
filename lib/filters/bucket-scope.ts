import type { TopoDS_Face } from "ocjs-fluidcad";
import type { Face } from "../common/face.js";
import { Shape } from "../common/shape.js";
import type { BodyShape } from "../common/body-shape.js";
import { SceneObject } from "../common/scene-object.js";
import { ShapeFilter } from "./filter.js";
import { FilterBuilderBase } from "./filter-builder-base.js";
import { injectFilterScope } from "./scope-injection.js";

/**
 * Run filter builders over a feature's classified bucket members
 * (`e.sideEdges(edge().convex())`), giving scope-aware filters the feature's
 * own as-built body to look up adjacency in. `getAddedShapes` deliberately
 * ignores removals: a bucket records its members as built, and the body
 * they belong to may since have been consumed by a later boolean — the
 * as-built body is still the one whose topology the members index.
 */
export function applyBucketFilters<T extends Shape>(
  shapes: T[],
  builders: FilterBuilderBase<T>[],
  owner: SceneObject,
): T[] {
  injectFilterScope(builders as unknown as FilterBuilderBase<Shape>[], () => ({
    bodies: owner.getAddedShapes().filter((s): s is BodyShape => s.isBody()),
    extraFaces: [],
  }));
  return new ShapeFilter(shapes, ...(builders as unknown as FilterBuilderBase<Shape>[])).apply() as T[];
}

/**
 * A face bucket without the members the feature's own fuse swallowed: a
 * side wall that ended up inside the stock has no image in the fused body,
 * yet keeps its slot in the bucket so index picks (`e.sideFaces(4)`) keep
 * their numbering. A read of the whole bucket, or a filter over it, names
 * faces to act on, and a face no body holds only ever fails downstream.
 * Judged against the feature's as-built bodies (`getAddedShapes`, removals
 * ignored): a bucket none of them holds a member of — a feature that added
 * no body, a moved copy — is answered as it is.
 */
export function liveBucketFaces(faces: Face[], owner: SceneObject): Face[] {
  const bodies = owner.getAddedShapes().filter((s): s is BodyShape => s.isBody());
  if (bodies.length === 0) {
    return faces;
  }
  const live = faces.filter(face => bodies.some(body => body.hasFace(face.getShape() as TopoDS_Face)));
  return live.length === 0 ? faces : live;
}
