import { Edge } from "../../../common/edge.js";
import { Wire } from "../../../common/wire.js";
import { Extrudable } from "../../../helpers/types.js";
import { Plane } from "../../../math/plane.js";
import { edgesOwnedBy } from "../extrudable-base.js";
import { GeometrySceneObject } from "../geometry.js";
import { SolvedGeometryBase } from "./solved-base.js";

/**
 * A solved entity that closes on itself — a circle, an ellipse — and so can
 * be extruded on its own: the solved counterpart of `ExtrudableGeometryBase`.
 */
export abstract class SolvedExtrudableBase extends SolvedGeometryBase implements Extrudable {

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
