import { captureSourceLocation } from "../../index.js";
import { RadialDimensionObject } from "../../features/drawing/radial-dimension.js";
import type { ViewReference } from "../../features/drawing/view-reference.js";
import { getUnitRegistry } from "../../units/registry.js";
import { drawingSceneFor } from "./scope.js";

function place(kind: 'diameter' | 'radius', reference: ViewReference): RadialDimensionObject {
  const scene = drawingSceneFor(`${kind}()`);
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error(`${kind}(): a dimension goes on a sheet, with the view it measures — start one first, e.g. sheet('A3').`);
  }
  const location = captureSourceLocation();
  const object = new RadialDimensionObject(scene, sheet, kind, reference, getUnitRegistry().resolve(location?.filePath));
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addAnnotation(object);
  return object;
}

/**
 * Dimensions the diameter of a circle or a cylinder of a view's model.
 *
 *     diameter(top.feature('Bore').internalFaces());                  // a hole seen along its axis: a leader through its centre
 *     diameter(top.edges(edge().circle(30))).labelAt(20, 20);
 *     diameter(front.feature('Boss').sideFaces());                    // a cylinder seen from the side: across its two outline lines
 *     diameter(top.feature('Bore').internalFaces()).prefix('2× ').suffix(' H7').precision(1);
 *
 * The reference is a circular edge or a cylindrical face. A view that
 * looks along its axis shows a circle (or an arc): the dimension is a
 * leader through the centre, the value from the model's own curve or
 * surface, stated with a ⌀ (Ø where the sheet's font has no ⌀).
 * `.labelAt(u, v)` puts the value `(u, v)` millimetres of paper from the
 * centre, as a sketch's diameter takes it, and the leader turns to pass
 * through it. A view that sees the cylinder from the side draws the
 * diameter between its two outline lines, as `dimension()` draws a length,
 * and `.labelAt(u, v)` reads as it does there.
 *
 * `.precision(decimals)`, `.prefix(text)`, `.suffix(text)` and
 * `.name(label)` as on `dimension()`. A reference that names nothing, or
 * nothing round, leaves the row dangling.
 *
 * @param reference - A circular edge or a cylindrical face of a view's model.
 */
export function diameter(reference: ViewReference): RadialDimensionObject {
  return place('diameter', reference);
}

/**
 * Dimensions the radius of a circle or an arc of a view's model.
 *
 *     radius(top.edges(edge().arc(10).nearest('y')));                 // a rounded corner seen along its axis
 *     radius(top.edges(edge().arc(8))).labelAt(12, 12);
 *
 * The reference is a circular edge or a cylindrical face, in a view that
 * looks along its axis. The dimension is a leader to the arc, pointing at
 * its centre, the value stated with an R. `.labelAt(u, v)` puts the value
 * `(u, v)` millimetres of paper from the centre, as a sketch's radius
 * takes it: inside the arc the leader starts at the centre, outside it
 * points at the rim. `.precision(decimals)`, `.prefix(text)`,
 * `.suffix(text)` and `.name(label)` as on `dimension()`.
 *
 * @param reference - A circular edge or a cylindrical face of a view's model.
 */
export function radius(reference: ViewReference): RadialDimensionObject {
  return place('radius', reference);
}
