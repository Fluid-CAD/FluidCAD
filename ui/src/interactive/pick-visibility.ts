import { type Camera, type Intersection, type Material, type Object3D, type Raycaster, Vector3 } from 'three';

/** Mirrors Three's material clipping so clipped faces cannot occlude a pick. */
export function clippedByMaterial(point: Vector3, material: Material): boolean {
  const planes = material.clippingPlanes;
  if (!planes?.length) {
    return false;
  }
  const clipped = planes.map(plane => plane.distanceToPoint(point) < 0);
  return material.clipIntersection ? clipped.every(Boolean) : clipped.some(Boolean);
}

/** The material a raycast hit landed on: the group's own for a multi-material mesh. */
export function hitMaterial(hit: Intersection): Material | null {
  const material = (hit.object as Object3D & { material?: Material | Material[] }).material;
  if (!material) {
    return null;
  }
  return Array.isArray(material) ? material[hit.face?.materialIndex ?? 0] ?? null : material;
}

/**
 * True when `point` of the hit (its own point by default, the closest point
 * on a fat line for an edge hit) lies on the half a section view removed:
 * the raycaster ignores material clipping, so a hit there is on geometry the
 * screen does not show and must neither pick nor occlude.
 */
export function hitIsClipped(hit: Intersection, point: Vector3 = hit.point): boolean {
  const material = hitMaterial(hit);
  return material !== null && clippedByMaterial(point, material);
}

/**
 * True when the hit landed on a surface body (`userData.isSurface` on an
 * ancestor): a surface has no inside, so either side of it is a front.
 */
export function hitIsOnSurface(hit: Intersection): boolean {
  for (let node: Object3D | null = hit.object; node; node = node.parent) {
    if (node.userData.isSurface) {
      return true;
    }
  }
  return false;
}

/** True when a section view clips the hit's material at all — its kept side is a cut-open view. */
export function hitIsSectioned(hit: Intersection): boolean {
  return (hitMaterial(hit)?.clippingPlanes?.length ?? 0) > 0;
}

/** One visible edge under the cursor: the line the raycast hit, and the closest point on it. */
export type VisibleEdgeHit = { hit: Intersection; point: Vector3 };

/**
 * The edge a click means among the visible edge hits under the cursor,
 * nearest first. The nearest wins — unless curves are being taken whole
 * (`curvesWhole`: a dialog has sketch wires armed) and a curve of its own
 * (`userData.curveEdge`: a helix, a composite curve) lies on that edge where
 * the cursor is. The curve is drawn over the edge, so it is what the click
 * means there, as a sketch's wire lying on a body's edge is: a composite
 * curve made of a body's edge is picked whole along that edge too. Any
 * other pick — a fillet's edge — keeps the body's.
 */
export function chooseEdgeHit(visible: VisibleEdgeHit[], curvesWhole: boolean, tolerance: number): VisibleEdgeHit | undefined {
  const nearest = visible[0];
  if (!nearest || !curvesWhole || nearest.hit.object.userData.curveEdge) {
    return nearest;
  }
  return visible.find(other => other.hit.object.userData.curveEdge && other.point.distanceTo(nearest.point) <= tolerance)
    ?? nearest;
}

/**
 * Visibility along the sight line through the point itself: an edge or axis
 * hit under the cursor. Vertex dots decide the same question on the GPU, for
 * all of them at once (see occluder-depth.ts).
 */
export function pointIsVisible(
  point: Vector3,
  occluders: Object3D[],
  tolerance: number,
  camera: Camera,
  createRaycaster: (x: number, y: number) => Raycaster,
): boolean {
  if (occluders.length === 0) {
    return true;
  }
  const ndc = point.clone().project(camera);
  const ray = createRaycaster(ndc.x, ndc.y);
  const pointDepth = ray.ray.direction.dot(point.clone().sub(ray.ray.origin));
  for (const hit of ray.intersectObjects(occluders, false)) {
    if (hitIsClipped(hit)) {
      continue;
    }
    return hit.distance >= pointDepth - tolerance;
  }
  return true;
}
