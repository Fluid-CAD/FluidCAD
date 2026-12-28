import { Edge } from "../../common/edge.js";
import { Wire } from "../../common/wire.js";
import { Extrudable } from "../../helpers/types.js";
import { GeometrySceneObject } from "./geometry.js";
import { Plane } from "../../math/plane.js";
import { IExtrudableGeometry } from "../../core/interfaces.js";

/** The edges `owner` holds, each mapped to it: what an extrudable geometry answers `getGeometriesWithOwner` with. */
export function edgesOwnedBy(owner: GeometrySceneObject): Map<Wire | Edge, GeometrySceneObject> {
  const geometries = new Map<Wire | Edge, GeometrySceneObject>();
  for (const shape of owner.getShapes()) {
    if (shape instanceof Edge) {
      geometries.set(shape, owner);
    }
  }
  return geometries;
}

export abstract class ExtrudableGeometryBase extends GeometrySceneObject implements Extrudable, IExtrudableGeometry {

  isExtrudable(): boolean {
    return true;
  }

  getGeometries(): Edge[] {
    return this.getShapes() as Edge[];
  }

  getGeometriesWithOwner(): Map<Wire | Edge, GeometrySceneObject> {
    return edgesOwnedBy(this);
  }

  getPlane(): Plane {
    return this.sketch.getPlane();
  }
}
