import { captureSourceLocation } from "../../index.js";
import type { PartDefinition } from "../../features/part-definition.js";
import { DrawingViewObject } from "../../features/drawing/view.js";
import { SectionViewObject } from "../../features/drawing/section-view.js";
import { DetailViewObject } from "../../features/drawing/detail-view.js";
import { AuxiliaryViewObject } from "../../features/drawing/auxiliary-view.js";
import type { ViewOrientation, ViewSide } from "../../features/drawing/view-frames.js";
import type { DrawingScene } from "../../rendering/drawing-scene.js";
import { drawingSceneFor } from "./scope.js";

function place<V extends DrawingViewObject>(scene: DrawingScene, statement: string, make: (sheet: NonNullable<ReturnType<DrawingScene['getCurrentSheet']>>) => V): V {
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
 * Any view can show less than the whole model: `.crop({ center, radius })`
 * or `.crop({ from, to })` keeps what lies inside a circle or a rectangle
 * of the view's plane, and `.break({ from, to, direction, gap })` leaves a
 * strip out and closes the two sides up, for a long part drawn short — a
 * dimension across the break still states the model's length.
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

/**
 * Places a section of a view: the model cut along a line drawn on the
 * parent, by the plane through that line along the parent's line of sight,
 * and seen square to the cut.
 *
 *     const front = view(block, 'front').at(120, 170);
 *     const a = sectionView(front).through([0, 0]).vertical();
 *     sectionView(front).through([-40, 10], [40, 10]);           // the line itself: two points
 *     sectionView(front).through(front.feature('Bore').internalFaces()).horizontal();
 *     diameter(a.feature('Bore').internalFaces());
 *
 * A point is `[x, y]` in the parent's plane, in the model's unit, from
 * where the model's origin is seen — so the cut stays put when the parent
 * moves or changes scale — or a reference of the parent view, and the cut
 * follows the model. The section is seen to the left of the line as it
 * runs from its first point to its second; a line through one point is
 * seen from the right when `.vertical()` (the default) and from above when
 * `.horizontal()`. `.flip()` looks the other way.
 *
 * The cut faces are hatched (`.hatch({ angle, spacing })`, `.hatch(false)`),
 * the parent shows the cutting line with an arrow and the section's letter
 * at each end, and the view is labelled under it: `A–A`, or `SECTION A–A`
 * on an American sheet. `.label('A')` states the letter; without it the
 * drawing hands out the next one no section or detail has.
 *
 * The view is lined up with its parent across the cutting line, on the side
 * the sheet's projection puts a view seen that way (first angle: where the
 * arrows point; third angle: behind them), 20 mm from the parent's edge
 * unless `.at(x, y)` moves it along that line; `.aligned(false)` frees it.
 * One never placed goes on along that line past a view in its way, so a
 * second section looking the same way lands beyond the first.
 * It takes its parent's scale, tangent edges and centerlines unless it sets
 * its own, and draws no hidden lines unless `.hiddenLines(true)` asks.
 *
 * Other kinds of section come from the same statement:
 *
 *     sectionView(top).through([-10, 18], [40, 18], [40, -18], [110, -18]);       // offset: a stepped line, its corners given
 *     sectionView(top).through(top.feature('Bore').internalFaces(), top.feature('Holes').internalFaces(0)).stepped().horizontal();
 *     sectionView(top).through([0, 0]).horizontal().half();                       // half: cut from the point on, the rest whole
 *     sectionView(front).through([0, 40], [0, 0], [28, -28]).unfolded();          // aligned: each stretch seen square, laid side by side
 *     sectionView(front).section('A-A');                                          // where a section() of the part cuts
 *
 * An offset section's stretches cut and step in turn; the steps are not
 * drawn in it. `.stepped()` works the corners out from points the cut is to
 * pass through — references, usually — along a line that runs up
 * (`.vertical()`) or across (`.horizontal()`) the paper. `.half()` cuts
 * from the line's middle to its end (`.half('start')`: the other half) and
 * draws a centerline where the cut ends. `.unfolded()` is the aligned
 * section of drafting practice — named so because `.aligned()` says
 * whether a view is lined up with its parent. `.section(name)` needs the
 * plane to be square to the parent view.
 *
 * @param parent - The view the cutting line is drawn on, on the same sheet.
 */
export function sectionView(parent: DrawingViewObject): SectionViewObject {
  const scene = drawingSceneFor("sectionView()");
  if (!(parent instanceof DrawingViewObject)) {
    throw new Error("sectionView(): the argument is the view to cut — const front = view(bracket, 'front'); sectionView(front).through([0, 0]).");
  }
  return place(scene, "sectionView()", sheet => new SectionViewObject(sheet, parent, scene, scene));
}

/**
 * Places a detail of a view: what the parent draws inside a circle, drawn
 * larger elsewhere on the sheet.
 *
 *     const b = detailView(front).circle([30, 12], 8).scale(2, 1).at(220, 60);
 *     detailView(front).circle(front.feature('Bore').internalFaces(), 10);
 *     diameter(b.feature('Bore').internalFaces());   // states the model's diameter, whatever the scale
 *
 * The circle's centre is `[x, y]` in the parent's plane, in the model's
 * unit, from where the model's origin is seen, or a reference of the parent
 * view; its radius is a model length. `.rectangle(from, to)` takes two
 * opposite corners instead and cuts the detail to a rectangle. `.at(x, y)` says where the circle's
 * centre lands on the sheet (a detail never placed sits to the right of
 * its parent). The scale is twice the parent's unless `.scale(paper, model)`
 * states one; hidden lines, tangent edges and centerlines are the parent's
 * unless set, and a detail of a section is hatched like it.
 *
 * The parent shows the circle with the detail's letter beside it, and the
 * view has its boundary circle and a label under it: `B (2 : 1)`, or
 * `DETAIL B  SCALE 2 : 1` on an American sheet. Sections and details share
 * the drawing's letters.
 *
 * @param parent - The view the detail enlarges a part of, on the same sheet.
 */
export function detailView(parent: DrawingViewObject): DetailViewObject {
  const scene = drawingSceneFor("detailView()");
  if (!(parent instanceof DrawingViewObject)) {
    throw new Error("detailView(): the argument is the view to take the detail from — const front = view(bracket, 'front'); detailView(front).circle([30, 12], 8).");
  }
  return place(scene, "detailView()", sheet => new DetailViewObject(sheet, parent, scene, scene));
}

/**
 * Places an auxiliary view: the model seen square to a straight edge of
 * the parent view, so a face the parent sees edge-on and at a slant is
 * seen here from the front, at its true size.
 *
 *     const front = view(block, 'front').at(120, 170);
 *     const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3));   // a flat face the parent sees edge-on
 *     auxiliaryView(front, [58, 12], [40, 30]);                                // or two points of the parent's plane
 *     dimension(ramp.feature('Body').startFaces(), ramp.feature('Body').endFaces());
 *
 * The edge is one reference of the parent view to something straight in it
 * — a straight edge, a flat face seen edge-on — or two points, each
 * `[x, y]` in the parent's plane (the model's unit, from where the model's
 * origin is seen) or a reference. The view is the parent's folded about
 * that edge, as a projected view is folded about a side of the paper: it
 * looks at the model from outside (for two points: to the left of the line
 * from the first to the second), `.flip()` looks the other way, and it
 * sits lined up with its parent square to the edge, on the side the
 * sheet's projection puts a view seen that way, 20 mm from the parent's
 * edge unless `.at(x, y)` moves it along that line; `.aligned(false)`
 * frees it. It takes its parent's scale, hidden lines, tangent edges and
 * centerlines unless it sets its own. The whole model is drawn: `.crop()`
 * keeps the part the view is for.
 *
 * @param parent - The view the edge is an edge of, on the same sheet.
 * @param edge - One reference to something straight in the parent, or two points.
 */
export function auxiliaryView(parent: DrawingViewObject, ...edge: unknown[]): AuxiliaryViewObject {
  const scene = drawingSceneFor("auxiliaryView()");
  if (!(parent instanceof DrawingViewObject)) {
    throw new Error("auxiliaryView(): the first argument is the parent view — const front = view(block, 'front'); auxiliaryView(front, front.feature('Body').sideFaces(3)).");
  }
  const read = AuxiliaryViewObject.read(edge);
  if (read === null || read.length === 0) {
    throw new Error("auxiliaryView(): after the parent view comes the edge to fold about — a reference to something straight in the parent, or two points, each [x, y] or a reference.");
  }
  return place(scene, "auxiliaryView()", sheet => new AuxiliaryViewObject(sheet, parent, read, scene));
}
