import { captureSourceLocation } from "../../index.js";
import { CenterlineObject } from "../../features/drawing/centerline.js";
import type { ViewReference } from "../../features/drawing/view-reference.js";
import { drawingSceneFor } from "./scope.js";

function place(kind: 'centerline' | 'center-mark', statement: string, given: unknown[]): CenterlineObject {
  const scene = drawingSceneFor(statement);
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error(`${statement}: it goes on a sheet, with the view it is drawn on — start one first, e.g. sheet('A3').`);
  }
  const object = new CenterlineObject(scene, sheet, kind, given);
  const location = captureSourceLocation();
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addAnnotation(object);
  return object;
}

/**
 * Draws a centerline on a view: a narrow chain line.
 *
 *     centerline(front.feature('Slot').sideFaces(0));                                  // along a cylinder's axis, seen from the side
 *     centerline(top.feature('Slot').sideFaces(0).center(), top.feature('Slot').sideFaces(1).center());
 *     centerline(top.edges(edge().line().onPlane('xz')), top.edges(edge().line().onPlane('xz', -50)));  // midway between two parallel lines
 *
 * A view draws the centerline of every whole cylinder it sees from the
 * side by itself (`view.centerlines(false)` turns that off); this is for
 * what that leaves out. One reference: a cylindrical face seen from the
 * side — the line runs along its axis and past both its ends. Two
 * references: through two points, or midway between two parallel lines
 * over the stretch both cover. `.name(label)` names the row; a reference
 * that names nothing leaves it dangling.
 */
export function centerline(a: ViewReference, b?: ViewReference): CenterlineObject {
  return place('centerline', "centerline()", b === undefined ? [a] : [a, b]);
}

/**
 * Draws a center mark on a circle of a view: a small cross at its centre
 * and four arms running past it.
 *
 *     centerMark(top.edges(edge().arc(10).nearest('y')));  // a rounded corner's centre
 *     centerMark(top.edges(edge().arc(8)));
 *
 * A view marks every whole cylinder it sees along its axis by itself
 * (`view.centerlines(false)` turns that off); this is for what that leaves
 * out — an arc, a fillet. The reference is a circular edge or a
 * cylindrical face, in a view that looks along its axis. A dimension to
 * the `.center()` of what is marked starts its extension line where the
 * mark's arm ends.
 */
export function centerMark(reference: ViewReference): CenterlineObject {
  return place('center-mark', "centerMark()", [reference]);
}
