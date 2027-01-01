import { captureSourceLocation } from "../../index.js";
import { DimensionObject } from "../../features/drawing/dimension.js";
import type { ViewReference } from "../../features/drawing/view-reference.js";
import { getUnitRegistry } from "../../units/registry.js";
import { drawingSceneFor } from "./scope.js";

/**
 * Dimensions the model of a view: a linear dimension between two
 * references, or along one.
 *
 *     const front = view(bracket, 'front').at(120, 170);
 *
 *     dimension(front.feature('Foot').startEdges(), front.feature('Wall').endEdges());   // between two parallel lines
 *     dimension(front.feature('Bore').sideFaces().center(), front.edges(edge().line().onPlane('yz'))).horizontal();
 *     dimension(front.feature('Wall').sideEdges(0));                                    // the length of one edge
 *     dimension(front.feature('Bore').sideFaces());                                     // a cylinder seen from the side: its diameter
 *     dimension(front.feature('Foot').startEdges(0).start(), front.feature('Wall').endEdges(0).end())
 *       .vertical().labelAt(0, -12).name('Height');
 *
 * A reference names geometry of the part through the view that shows it:
 * `view.feature('Name')` with one of the feature's buckets (`startEdges`,
 * `endEdges`, `sideEdges`, `startFaces`, `endFaces`, `sideFaces`,
 * `capFaces`, `internalFaces`, …, with the indices and filters they take in
 * a part file), `view.edges(filter)` / `view.faces(filter)` over the whole
 * model, or `view.exposed('name')`. `.start()`, `.end()` and `.center()`
 * take one point of it. What counts is how the reference looks in the view:
 * everything it names seen as one point, or as one straight line — so a
 * face seen edge-on is a line, and so are the end edges of a boss seen from
 * the side.
 *
 * - **Two points**: the distance between them — `.aligned()` (the default)
 *   along the line between them, `.horizontal()` across the paper,
 *   `.vertical()` up it.
 * - **A point and a line, or two parallel lines**: the distance square to
 *   the line.
 * - **One straight edge**: its length. **One cylindrical face seen from the
 *   side**: its diameter, across its two outline lines, stated with its ⌀
 *   as `diameter()` states it.
 *
 * The value is measured on the model, in the model's unit, and stated in
 * the drawing's unit; it follows the part when the part changes.
 * `.labelAt(u, v)` places the value as it does in a sketch — `u` along the
 * dimension line from its middle, `v` how far the line stands off what it
 * measures — in millimetres of paper. `.precision(decimals)`,
 * `.prefix(text)` and `.suffix(text)` say how the value is stated; the mark
 * before its decimals is the sheet's style's. `.name(label)` names the row.
 *
 * A dimension nobody placed stands outside its view's outline, clear of
 * the other views, dimensions, notes, labels and letters, the shorter of
 * two on one side in the row nearer the view; what does not fit between
 * two views goes to the free side. It is placed again in every render, so
 * it moves out when the part grows and may move when a dimension is added
 * beside it. `.labelAt()` pins it: the value stays where it was put, and
 * what the sheet places keeps clear of it.
 *
 * A reference that names nothing any more — the feature was renamed or
 * removed, the edge is gone, the view no longer shows it — leaves the
 * dimension dangling: its row says why, nothing is drawn for it, and the
 * rest of the sheet renders.
 *
 * @param a - What the dimension starts at, or the one edge or cylinder it measures.
 * @param b - What it measures to.
 */
function dimension(a: ViewReference, b?: ViewReference): DimensionObject {
  const scene = drawingSceneFor("dimension()");
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error("dimension(): a dimension goes on a sheet, with the view it measures — start one first, e.g. sheet('A3').");
  }
  const location = captureSourceLocation();
  const object = new DimensionObject(scene, sheet, a, b, getUnitRegistry().resolve(location?.filePath));
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addAnnotation(object);
  return object;
}

export default dimension;
