import { captureSourceLocation } from "../../index.js";
import { AngularDimensionObject } from "../../features/drawing/angular-dimension.js";
import type { ViewReference } from "../../features/drawing/view-reference.js";
import { getUnitRegistry } from "../../units/registry.js";
import { drawingSceneFor } from "./scope.js";

/**
 * Dimensions the angle between two straight things of a view's model.
 *
 *     angle(front.feature('Base').startFaces(), front.feature('Ramp').endFaces());
 *     angle(top.feature('Chamfer').faces(0), top.edges(edge().line().onPlane('xz'))).labelAt(25, 0);
 *
 * Each reference is a straight line of the view: a straight edge, a flat
 * face seen edge-on, or a cylinder seen from the side, which stands for
 * its axis. The angle is the one the view shows between them, worked out
 * from the model, in degrees; of the sectors the two lines make, the one
 * that holds both — from the corner towards the middle of each.
 * `.supplement()` measures the one beside it instead, what is left of a
 * half turn: the 45° of a ramp that meets a floor at 135°.
 *
 *     angle(front.feature('Body').sideFaces(0), front.feature('Ramp').sideFaces()).supplement();
 *
 * `.labelAt(u, v)` places the value as it does in a sketch: `u`
 * millimetres of paper out along the bisector from the corner, `v` to its
 * side, and the arc is drawn through it. `.precision(decimals)`,
 * `.prefix(text)`, `.suffix(text)` and `.name(label)` as on `dimension()`.
 * Two lines that are parallel in the view, and a reference that names
 * nothing, leave the row dangling.
 *
 * @param a - One of the two lines.
 * @param b - The other.
 */
function angle(a: ViewReference, b: ViewReference): AngularDimensionObject {
  const scene = drawingSceneFor("angle()");
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error("angle(): a dimension goes on a sheet, with the view it measures — start one first, e.g. sheet('A3').");
  }
  const location = captureSourceLocation();
  const object = new AngularDimensionObject(scene, sheet, a, b, getUnitRegistry().resolve(location?.filePath));
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addAnnotation(object);
  return object;
}

export default angle;
