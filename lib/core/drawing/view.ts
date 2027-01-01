import { captureSourceLocation } from "../../index.js";
import type { PartDefinition } from "../../features/part-definition.js";
import { DrawingViewObject } from "../../features/drawing/view.js";
import type { ViewOrientation, ViewSide } from "../../features/drawing/view-frames.js";
import type { DrawingScene } from "../../rendering/drawing-scene.js";
import { drawingSceneFor } from "./scope.js";

function place(scene: DrawingScene, statement: string, make: (sheet: NonNullable<ReturnType<DrawingScene['getCurrentSheet']>>) => DrawingViewObject): DrawingViewObject {
  const sheet = scene.getCurrentSheet();
  if (!sheet) {
    throw new Error(`${statement}: a view goes on a sheet — start one first, e.g. sheet('A3').`);
  }
  const object = make(sheet);
  const location = captureSourceLocation();
  if (location) {
    object.setSourceLocation(location);
  }
  scene.addView(object);
  return object;
}

/**
 * Places a view of a part on the current sheet.
 *
 *     const front = view(bracket, 'front').at(120, 170).scale(1, 2);
 *     view(bracket, 'iso').hiddenLines(false);
 *     view(bracket, { direction: [-1, 2, -1], up: [0, 0, 1] });
 *     view(bracket, 'xz');                       // a plane's axis name: the front view
 *     view(bar, 'top').configuration('Long');    // a row of the part's configurations()
 *
 * The view draws the part's solids, in the part's own unit; surfaces are
 * left out, with a warning on the view's row. Chain `.at(x, y)` (where the
 * model's origin lands, paper millimetres), `.scale(paper, model)`,
 * `.hiddenLines(bool)`, `.tangentEdges('solid' | 'phantom' | 'hidden')`,
 * `.centerlines(bool)`, `.rotate(degrees)`, `.configuration(name)` and
 * `.name(label)`.
 *
 * The view draws the center mark of every whole cylinder it sees along its
 * axis — a hole, a boss — and a centerline along every one it sees from
 * the side; `.centerlines(false)` leaves them out.
 *
 * The view is also how a dimension names the part's geometry:
 * `.feature('Name')` answers the feature's buckets
 * (`front.feature('Boss').endEdges()`), `.edges(filter)` and
 * `.faces(filter)` filter the whole model, and `.exposed('name')` reads an
 * `expose()` of the part — see `dimension()`.
 *
 * @param model - A `part()` definition, usually imported from its part file.
 * @param orientation - `'front'` (the default), `'back'`, `'top'`, `'bottom'`, `'left'`, `'right'`, `'iso'`, a plane's axis name (`'xy'` is the top view, `'-xy'` the bottom, `'xz'` the front, `'-xz'` the back, `'yz'` the right, `'-yz'` the left), or `{ direction, up }`: the line of sight into the model and the model direction drawn upright.
 */
export function view(model: PartDefinition, orientation: ViewOrientation = 'front'): DrawingViewObject {
  const scene = drawingSceneFor("view()");
  return place(scene, "view()", sheet => new DrawingViewObject(sheet, { kind: 'model', model, orientation }));
}

/**
 * Places a view projected from another: the same model, seen from one side
 * of the parent, drawn on the `side` of it this statement names and lined
 * up with it.
 *
 *     const front = view(bracket, 'front').at(120, 170);
 *     projectedView(front, 'right');
 *     projectedView(front, 'below').at(0, 60);
 *
 * Which face of the model the view shows follows from the sheet's
 * projection: on a first angle sheet (`standard: 'iso'`) the view below the
 * front view is the top view; on a third angle sheet (`'asme'`) it is the
 * bottom view. The view takes its parent's scale, hidden lines, tangent
 * edges and centerlines unless it sets its own, and sits 20 mm from the parent's edge
 * unless `.at(x, y)` moves it — along the line between the two only: `x`
 * counts for a view on the left or the right, `y` for one above or below,
 * and the other coordinate is ignored. `.aligned(false)` frees it from its
 * parent: `.at(x, y)` then places it anywhere, and it still shows the same
 * face at its parent's scale.
 *
 * @param parent - The view this one is projected from: a `view()` or another `projectedView()`, on the same sheet.
 * @param side - `'above'`, `'below'`, `'left'` or `'right'`: where it sits beside its parent.
 */
export function projectedView(parent: DrawingViewObject, side: ViewSide): DrawingViewObject {
  const scene = drawingSceneFor("projectedView()");
  if (!(parent instanceof DrawingViewObject)) {
    throw new Error("projectedView(): the first argument is the parent view — const front = view(bracket, 'front'); projectedView(front, 'right').");
  }
  return place(scene, "projectedView()", sheet => new DrawingViewObject(sheet, { kind: 'projected', parent, side }));
}
