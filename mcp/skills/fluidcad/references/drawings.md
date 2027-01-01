# Drawing files: sheets, views, sections and dimensions of a part

Read with the **Drawing files** section of `SKILL.md`, before writing a `*.drawing.js` file. The pages are `read_doc concepts/drawings` (the whole picture and the limits), `read_doc api/drawing`, `read_doc api/sheet`, `read_doc api/view` (with `.crop()` and `.break()`), `read_doc api/section-view`, `read_doc api/detail-view`, `read_doc api/auxiliary-view`, and for dimensions and annotations `read_doc api/view-reference` (how a dimension names the part's geometry, and every dangling message), `read_doc api/drawing-dimension`, `read_doc api/centerline` and `read_doc api/note`; this file says how to write one, how to check it and what bites.

A drawing file is a technical drawing of a part: sheets of paper with a border and a title block, views of the part placed on them, and dimensions, centerlines and notes written about those views. It is a file of its own beside the part's, and it renders as sheets, not as a model. Its statements come from `fluidcad/drawing`:

```js
// bracket.drawing.js
import { drawing, sheet, view, projectedView } from "fluidcad/drawing";
import { bracket } from "./bracket.part.js";

export const bracketDrawing = drawing("Bracket", () => {
  sheet("A3", { standard: "iso" });                       // landscape, first angle
  const front = view(bracket, "front").at(120, 170).scale(1, 1);
  projectedView(front, "below");                          // the top view, lined up under it
  projectedView(front, "right");                          // the left view
  view(bracket, "iso").at(330, 230).scale(1, 2).hiddenLines(false);
});
```

## Before writing it

- **The part comes first.** Build and verify the part in its own `*.part.js` file as usual. The drawing imports its `part()` definition, so the part must be `export const <name> = part("Name", () => { … })`. A bare part file with top-level statements has nothing to import: wrap it first.
- **Name the features the drawing will dimension.** A dimension finds a feature by its name, so give each one a `.name("Body")` in the part file before writing the drawing (see Dimensions below).
- **Say what it will not have.** Dimensions are linear, diameter, radius and angle; there are centerlines, center marks and notes with leaders. Views can be sectioned (full, offset, half, unfolded), detailed, folded into an auxiliary view, cropped and broken. No tolerance or fit statements (a suffix is the only way to write one), no geometric tolerances, datums, surface finish or weld symbols, no ordinate or chain dimensions, no tables; no removed, revolved or broken-out sections; parts only (not an assembly); solids only. If the user asked for one of these, tell them before writing.
- **Never say a sheet conforms to ISO or ASME.** `standard` picks first or third angle and FluidCAD's own line widths, margins, title block and way of drawing dimensions; none of it was checked against the standards.

## Writing it

- One exported `drawing(name, () => { … })` per file. Inside it only the statements of `fluidcad/drawing` (`sheet()`, `view()`, `projectedView()`, `sectionView()`, `detailView()`, `auxiliaryView()`, `dimension()`, `diameter()`, `radius()`, `angle()`, `centerline()`, `centerMark()`, `note()`), the filters of `fluidcad/filters`, and plain JavaScript. No modelling statements and no `unit()`. `diameter`, `radius` and `angle` here are the drawing's, from `fluidcad/drawing`: never import the sketch constraints of the same names into a drawing file.
- `sheet(size, options)` starts a sheet; the views after it are on it. Sizes `"A0"` to `"A4"`, `"A"` to `"E"`, or `{ width, height }` in millimetres. `standard: "iso"` is first angle, `"asme"` third angle; the default is `"asme"` for `"A"` to `"E"` and `"iso"` otherwise. `orientation: "portrait"` stands the paper up.
- `view(part, orientation)`: `"front"` (default), `"back"`, `"top"`, `"bottom"`, `"left"`, `"right"`, `"iso"`, a plane's axis name (`"xy"` = top, `"-xy"` = bottom, `"xz"` = front, `"-xz"` = back, `"yz"` = right, `"-yz"` = left), or `{ direction, up }`.
- `projectedView(parent, side)` with `side` `"above"`, `"below"`, `"left"` or `"right"`: lined up with its parent, 20 mm from its edge, at its parent's scale. On an `"iso"` sheet the view below the front view is the top view and the one on the right is the left view; on an `"asme"` sheet they are the bottom and the right views. Pick the standard the user's region uses, or ask; do not swap the sides to imitate the other angle.
- Chain `.at(x, y)`, `.scale(paper, model)` (`.scale(1, 2)` is 1:2), `.hiddenLines(false)`, `.tangentEdges("solid" | "phantom" | "hidden")`, `.centerlines(false)`, `.rotate(degrees)`, `.configuration(name)`, `.name(label)`.
- On a `projectedView()`, `.at(x, y)` moves it along the line to its parent only; `.aligned(false)` frees it, and `.at(x, y)` then places it anywhere while it keeps its face and its parent's scale.

The user can do all of this on the sheet with the mouse too (insert, project, drag and delete views, change their properties, add sheets, cut sections and take details and auxiliary views with the Section view, Detail view and Auxiliary view tools, crop and break a view from its properties, dimension with the Dimension, Centerline and Note tools, drag a value, re-attach a dangling dimension): the app rewrites these statements, and a pick on an unnamed feature writes a `.name()` on it in the part file, so read both files again before editing them after they worked on the sheet.

### Laying the sheet out

`.at(x, y)` is where the **part's origin** lands, in paper millimetres from the sheet's bottom-left corner, Y up. It is not the centre of the view. A `view()` goes where its `.at()` says and nothing reports an overlap, so work the layout out from numbers. A projected, section, detail or auxiliary view with no `.at()` takes the next free place along its rule, clear of the other views and the title block (a second section looking the same way lands beyond the first):

1. Read the part's extents about its origin while the part's file is open: `get_shape_properties` with the solid's `shapeId` gives its exact `boundingBox`.
2. For each view, the box on paper is those extents in the view's two axes, times the scale, from `.at()`. A front view shows X across and Z up; a top view X across and Y up.
3. Keep every box inside the border (`"iso"`: 20 mm from the left edge, 10 mm from the others; `"asme"`: 12.7 mm all round) and clear of the title block, 180 × 28 mm in the border's bottom-right corner.
4. Place the front view, then let `projectedView()` place the others; give one an `.at()` only to widen the gap. Choose a scale that fits the sheet rather than a larger sheet first: 1:1, 1:2, 1:5, 2:1, 5:1.

## Sections, details, auxiliary views, crops and breaks

Each is made from a view already on the sheet and is a view itself: keep it in a variable and dimension it like any other. `read_doc api/section-view`, `api/detail-view`, `api/auxiliary-view` and `api/view` have every option and error; this is what to write and what bites. The example uses the `mount` part of the next section (rendered: it states Ø10, 24, Ø6, Ø10 and 50 under the labels A–A, B–B and C (2 : 1)):

```js
// mount-sections.drawing.js
import { drawing, sheet, view, sectionView, detailView, auxiliaryView, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { mount } from './mount.part.js';

export const mountSections = drawing('Mount sections', () => {
  sheet('A3', { standard: 'iso' });
  const top = view(mount, 'top').at(110, 160).name('Top');

  // A full section across the part, through the bore: one point, the line runs up the paper.
  const a = sectionView(top).through(top.feature('Bore').internalFaces());
  diameter(a.feature('Bore').internalFaces()).name('Bore');
  dimension(a.feature('Body').sideFaces(face().onPlane('xy')), a.feature('Body').sideFaces(face().onPlane('xy', 24))).name('Pad height');

  // An offset section: through the bore and one hole, the step worked out between them.
  const b = sectionView(top).through(top.feature('Bore').internalFaces(), top.feature('Holes').internalFaces(0)).stepped().horizontal().flip();
  diameter(b.feature('Holes').internalFaces(0)).name('Hole');

  // A detail of section A round the bore, at 2:1.
  const c = detailView(a).circle(a.feature('Bore').internalFaces(), 14).at(70, 245);
  diameter(c.feature('Bore').internalFaces()).name('Bore in detail');

  // The ramp at its true size, cropped to it.
  const front = view(mount, 'front').at(290, 170).name('Front');
  const ramp = auxiliaryView(front, front.exposed('ramp')).crop({ center: [16.5, -16.5], radius: 30 }, { boundary: true });
  dimension(ramp.feature('Body').startFaces(), ramp.feature('Body').endFaces()).name('Ramp width');
});
```

| Statement | Writes |
|---|---|
| `sectionView(parent).through(p)` + `.vertical()` (default) / `.horizontal()` | a full section along the line up / across the paper through `p`, seen from the right / from above |
| `sectionView(parent).through(a, b)` | a full section along the line from `a` to `b`, seen to its left |
| `.through(a, b, c, d)` (4, 6, … corners) | an offset section along a stepped line: cutting stretches parallel, steps square to them |
| `.through(p, q, …).stepped()` + `.vertical()` / `.horizontal()` | an offset section that passes through each point and steps halfway between |
| `.through(…).half()` / `.half('start')` | a half section: cut from the line's middle to its end (or start) |
| `.through(a, b, c).unfolded()` | the aligned section: every stretch of a bent line cuts, laid side by side |
| `sectionView(parent).section('Name')` | a cut where the part's top-level `section('Name', plane)` cuts; the plane must be seen edge-on in `parent` |
| `.flip()`, `.label('A')`, `.hatch({ angle, spacing })`, `.hatch(false)` | look the other way; state the letter; the hatch (default 45°, 3 mm of paper) or none |
| `detailView(parent).circle(center, radius)` / `.rectangle(from, to)` | what `parent` draws inside the boundary, at twice its scale unless `.scale()`; `.at(x, y)` is where the boundary's middle lands |
| `auxiliaryView(parent, edgeRef)` / `auxiliaryView(parent, a, b)` | the part seen square to a straight edge of `parent`; `.flip()` for the other side |
| `anyView.crop({ center, radius })` / `.crop({ from, to })`, `{ boundary: true }` | only what lies inside, in that view's own plane |
| `anyView.break({ from, to, direction, gap })` | a strip left out and the sides closed up; `direction` `'horizontal'` (default) or `'vertical'`, `gap` in paper millimetres |

- **A point is `[x, y]` in the parent's plane, in the part's unit**, from where the part's origin is seen there (X right, Y up), not paper millimetres. Better, **a reference of the parent view**: `.through(top.feature('Bore').internalFaces())` cuts through the bore wherever the part puts it. The reference must come from the parent (`top.…` for `sectionView(top)`), and stands for one point: a circle's centre, a cylinder's axis, the middle of an edge.
- **Read which way a section looks, do not assume it.** `get_scene_summary` gives each section's `line` and `sight` (the viewing direction on the paper) and its `label`. If it shows the wrong half, add `.flip()`. A half section whose cutting half lies off the part fails with "the cutting line does not pass through the model": use `.half('start')` or move the point.
- **Placement.** A section or an auxiliary view is lined up with its parent, 20 mm off, on the side the sheet's projection gives (first angle: where the arrows point; third angle: behind them); `.at(x, y)` slides it along that line, `.aligned(false)` frees it. One with no `.at()` takes the next free place along that line: a second section of one parent that looks the same way lands beyond the first. A detail is free, and unplaced sits to the right of its parent, further right past a view in the way.
- **Letters** are handed out in file order to sections and details together (A, B, C, … without I, O, Q); state one with `.label()` when the user wants a particular letter. The labels are `A–A` and `B (2 : 1)` on an `"iso"` sheet, `SECTION A–A` and `DETAIL B  SCALE 2 : 1` on an `"asme"` one.
- **Dimension a section through the part's features**, as in any view: `diameter(a.feature('Bore').internalFaces())` on a bore cut along its axis. The faces the cut makes are not features and cannot be named. What the cut, a detail's boundary, a crop or a break took away is not in the view: a reference to it is dangling ("… is not visible in this view. Hint: The cut took it away, or the view does not draw it …").
- **A dimension across a `.break()` states the part's true length, and one in a detail the part's true size.** Never correct them by hand.
- **Coordinates inside a section, a detail of one or an auxiliary view are that view's own**, and which way the part's axes run there is not obvious (an auxiliary view is slanted on the paper; a section from a top view can draw the part's Z downward). For a `.crop()` or a numeric detail centre there, read the view's extents from the exported SVG, or use a reference.
- **Limits to tell the user**: a section of a section cuts the whole model again; one hatch pattern for every body; a cutting line through two stated points is not lengthened, so its letters can land on something placed at its ends (one through a single point, or `.stepped()`, is lengthened until its arrow and letter are clear); an unfolded section can leave out or draw twice what lies in the wedge behind a corner; an auxiliary view puts no arrow or letter on its parent; a centerline along a broken shaft runs across the blank.

## Dimensions, centerlines and notes

A dimension carries no number. It **measures the part** through a reference made from the view that shows the geometry, so the sheet follows the part. The part, with its features named and one face published with `expose()`:

```js
// mount.part.js
import { circle, cut, expose, extrude, line, part, select, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';
import { face } from 'fluidcad/filters';

// A mount drawn in the front plane and 50 deep (Y, 25 either side of the
// origin): a base 90 long (X) and 10 thick, a pad 36 long standing 24 high
// at its left end, and a ramp at 45° from the pad's top down to the base.
// A 10 mm bore through the pad at (18, 0), two 6 mm holes through the base
// at (72, ±15). Every feature a drawing dimensions has a name.
export const mount = part('Mount', () => {
  sketch('front', () => {
    const corners = [[0, 0], [90, 0], [90, 10], [50, 10], [36, 24], [0, 24]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  extrude(50).symmetric().name('Body');

  sketch('top', () => {
    circle([18, 0], 10);
  });
  cut(-24).name('Bore');

  sketch('top', () => {
    circle([72, 15], 6);
    circle([72, -15], 6);
  });
  cut(-10).name('Holes');

  // Geometry no feature bucket names by itself, published for the drawing.
  expose('ramp', select(face().planar().facing([1, 0, 1], 10)));
});
```

Its drawing (rendered: it states 90, 10, 24, 45°, Ø10 H7, 2× Ø6, 54, 30 and 50):

```js
// mount.drawing.js
import { drawing, sheet, view, projectedView, dimension, diameter, angle, centerline, note } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { mount } from './mount.part.js';

export const mountDrawing = drawing('Mount', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(mount, 'front').at(90, 200);
  const top = projectedView(front, 'below').at(0, 95);
  const side = projectedView(front, 'right').at(270, 0);

  // Front view: the faces of Body seen edge-on are lines.
  const underside = front.feature('Body').sideFaces(face().onPlane('xy'));
  const step = front.feature('Body').sideFaces(face().onPlane('xy', 10));
  dimension(underside).name('Length');
  dimension(underside, step).name('Thickness');
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 24))).name('Height');
  angle(step, front.exposed('ramp')).supplement().name('Ramp');

  // Top view: the holes are circles.
  const bore = top.feature('Bore').internalFaces();
  const hole = top.feature('Holes').internalFaces(0);
  diameter(bore).suffix(' H7').name('Bore');
  diameter(hole).prefix('2× ').name('Holes');
  dimension(bore.center(), hole.center()).horizontal().name('Hole position');
  dimension(hole.center(), top.feature('Holes').internalFaces(1).center()).vertical().name('Hole spacing');
  centerline(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Symmetry');

  // Side view: the depth.
  dimension(side.feature('Body').startFaces(), side.feature('Body').endFaces()).name('Depth');

  note('RAMP MACHINED').leader(top.exposed('ramp')).name('Finish');
  note('BREAK ALL EDGES\n0.5 MAX').at(30, 40).name('General');
});
```

### References: how a dimension names geometry

Prefer them in this order:

1. **`view.feature("Name").<bucket>(…)`** with a name the part file gives the feature. Buckets are the feature's own, with the indices and filters they take in a part file: `startFaces`, `endFaces`, `sideFaces`, `capFaces`, `internalFaces`, `startEdges`, `endEdges`, `sideEdges`, `capEdges`, `internalEdges`, `faces`, `edges`. A name survives features being added around it, and the app's timeline Rename of the feature rewrites the drawing's `feature("…")` strings. An unnamed feature is found by its numbered label (`"Extrude 1"`), which shifts when a feature of its type is added above it: name it instead. Once named, the label no longer finds it.
2. **`view.exposed("name")`** for geometry no bucket names: add `expose("ramp", select(face()…))` to the part body and read it in the drawing.
3. **`view.edges(filter)` / `view.faces(filter)`** over the whole part, for what is left (a `fillet()` has no buckets: `top.edges(edge().arc(10).nearest("y"))`) and for a part with no features. The least durable: a later feature that matches the filter changes what it names.

`.start()`, `.end()` and `.center()` take one point of a reference: an edge's ends, a circle's centre, a point on a cylinder's axis.

**A reference is what it looks like in the view.** Everything it names must fall on one point, one straight line, or be one circle, in the view the statement is written about. A flat face is a line only in a view that sees it edge-on; a hole is a circle in the view along its axis and two outline lines from the side. Pick the view for each dimension accordingly, and keep both references of a dimension in one view.

### The statements

| Statement | Takes | States |
|---|---|---|
| `dimension(a, b)` | two points; a point and a line; two parallel lines | the distance. Two points: `.aligned()` (default), `.horizontal()` or `.vertical()` |
| `dimension(a)` | one straight edge or line; one cylinder seen from the side | its length; its diameter with a Ø |
| `diameter(ref)` | a circular edge or cylindrical face, along its axis or from the side | `Ø…` |
| `radius(ref)` | a circular edge or cylindrical face, along its axis | `R…` |
| `angle(a, b)` | two straight lines (edges, faces seen edge-on, a cylinder's axis) | degrees, of the sector that holds both lines; `.supplement()` for 180° minus it |
| `centerline(a, b?)` | one cylinder seen from the side; two points; two parallel lines | a chain line along the axis, through the points, or midway between the lines |
| `centerMark(ref)` | a circular edge or cylindrical face, along its axis | a cross at its centre |
| `note(text)` | text, `\n` between lines | `.at(x, y)` in sheet millimetres; `.leader(ref)` points it at geometry |

- All four dimensions chain `.labelAt(u, v)`, `.precision(decimals)` (0 to 8), `.prefix(text)`, `.suffix(text)`, `.name(label)`. Centerlines and notes chain `.name(label)`.
- **Leave `.labelAt()` and a leader note's `.at()` out at first.** An unplaced dimension stands outside its view, clear of the other views, dimensions, notes, labels and letters; on one side the shorter takes the row nearer the view, whatever order they are written in. Placement is worked out again on every render: an unplaced value moves out when the part grows and may move when a dimension is added beside it. `.labelAt()` (and a note's `.at()`) pins: a pinned thing never moves, everything automatic keeps clear of it, and nothing moves it off a part that has grown, so a pinned dimension can end up across a view. Add `.labelAt()` only where the automatic place is not the one wanted. The label under a section or a detail sits below the automatic dimension rows, hatch lines are left out round text that lies on them, and a view leaves out its own center mark or centerline where `centerMark()`, `centerline()` or a cutting line draws there. `u`, `v` are paper millimetres in the dimension's own frame: for a linear one `u` slides the value along its line and `v` is how far the line stands off (positive above, or to the left); for a radius or a diameter on its circle they are across and up from the centre; for an angle, out along the bisector and to its side.
- **Do not mark holes.** A view draws a center mark on every whole cylinder it sees along its axis and a centerline along every one it sees from the side, by itself; `.centerlines(false)` on the view turns that off. `centerline()` and `centerMark()` are for the rest: a line of symmetry, a fillet's centre.
- **Values** are measured on the part and stated in the project's unit (`"unit"` in `fluidcad.json`, else `mm`), with a comma before the decimals on an `"iso"` sheet and a point on an `"asme"` one. No trailing zeros unless `.precision()` asks. A count or a fit is a prefix or a suffix: `.prefix("2× ")`, `.suffix(" H7")`.
- **`angle()` picks a sector.** Read the value back: if it is 135 where the drawing should say 45, add `.supplement()`.
- **Never type a measured size into a `note()`.** A note's text does not follow the part.
- **The sheet's look** (text height, arrowheads, gaps, whether a value lies along its line, the decimal mark) comes from its standard; `sheet("A3", { style: { dimension: { textHeight: 5, decimalSeparator: "." } } })` states any of it. `read_doc api/sheet` has the keys.

### Dangling rows

A dimension, centerline, center mark or leader whose reference names nothing is **dangling**: a `build-error` on its own row with the reason, nothing drawn for it, the rest of the sheet rendered. In `get_scene_summary` it has `dangling: true`, `status: "error"` and a `message` with a `Hint:` line.

| The row says | Fix |
|---|---|
| "'Mount' has no feature 'Gone'." | The name is not in the part: read the part file and use the name the feature has now |
| "feature('Body') is ambiguous: 2 rows … are called 'Body'." | Give each feature its own `.name()` in the part |
| "feature('Round') has no sideFaces()." | The hint lists the buckets it answers; with none (a fillet), use `view.edges()` / `view.faces()` |
| "… names no geometry in 'Mount'." | The index is past the bucket's end or the filter matches nothing |
| "… is 2 faces or edges that are not on one line in this view" | The bucket holds more than one thing now (a bore that stops short has a floor beside its cylinder): narrow it, e.g. `internalFaces(face().cylinder())` |
| "'Mount' exposes no 'ramp'." | Add the `expose()` to the part, or fix the name |
| "… is not visible in this view." | Dimension it in a view that draws it, or turn `.hiddenLines()` on |
| "… is a face seen from the front in this view: a dimension is drawn to a point or a straight line." | Narrow it with an index or a filter, take `.center()`, or use the view that sees it edge-on |
| "… are not parallel in this view: a linear dimension measures between parallel lines." | Take a point of one with `.center()`, or use `angle()` |
| "… are parallel in this view: there is no angle between them." | Use `dimension()` |
| "… is one point in this view: it takes a circular edge or a cylindrical face, seen along its axis." | Drop the `.center()`: `diameter()`, `radius()` and `centerMark()` take the round thing itself |
| "… is a cylinder seen from the side in this view: a radius is drawn to a circle or an arc." | Use `diameter()` there, or the view along its axis |
| "… is a circle in this view: a centerline is drawn along a cylinder seen from the side." | Use `centerMark()` |
| ".horizontal() measures nothing between them." | The two points are level that way: use the other orientation, or none |

**Editing the part breaks nothing silently, but it does not fix the drawing either.** `write_file` on a part file follows no reference: after renaming or removing a named feature, or changing what a filter or an index picks, open each drawing of that part, fix its references, and render it. Do this every time you edit a part that has a drawing.

## Checking it

A drawing has no shapes: `measure`, `validate`, `interfere`, `get_shape_properties` and a model screenshot say nothing about it. Check it this way:

1. `write_file` renders it. `render.state` must be `rendered`; a sheet or view that could not be built is a `build-error` on its own row in `objectErrors`, and the other rows still render, so read every entry.
2. `get_scene_summary` has a `drawing` block: each sheet with its `number`, `name`, `size`, `standard` and `projection`, each view with its `status`, `message`, `warnings`, and the `at` and `scale` it was placed with, its `dimensions` (each with `kind`, `view`, `text`: the value as the sheet states it, `dangling`, `status`, `message`); a section, detail or auxiliary view also has its `parent`, a section or detail its `label`, a section its `line` and `sight` and its `annotations` (centerlines, center marks and notes, with the same `dangling`, `status` and `message`). Check every view is `ok`, that no row is `dangling`, and that every dimension's `text` is the number the part should give: a dimension that builds can still measure the wrong thing. Read the warnings: "The view reaches beyond the edge of its sheet." and "1 surface left out: a view draws solids." are warnings, not errors.
3. `export` with `format: "svg"` and no `saveAsPath` returns each sheet's SVG source in `sheets[].text`. Each view is a `<g class="view">` with `data-scale` and `data-at`, and its curves are in paper millimetres with Y down the page: read them to confirm no view overlaps another or the title block, since nothing else will tell you. Dimensions, centerlines and notes are in the groups `sheet-dimensions`, `sheet-centerlines` and `sheet-notes`, each text with its `data-text`; hatches are in `sheet-hatch`, cutting lines, arrows, detail boundaries, letters and view labels in `sheet-section-lines`, break lines and crop boundaries in `sheet-break-lines`. Check no value, letter or label sits on another or on a view.

Row errors and their fixes:

| The row says | Fix |
|---|---|
| "the first argument is the part to draw" | Pass the imported `part()` definition, not a shape, a number or a view |
| "an assembly cannot be drawn yet" | Draw one of its parts |
| "Unknown drawing view …" | Use one of the seven names, a plane's axis name such as `"xz"`, or `{ direction, up }` |
| "the part … did not build" | Open the part's file and repair it there |
| "has only surfaces — a view draws solids" | `thicken()` the surfaces in the part |
| "has no configuration …" | Name a row of the part's `configurations()`, or drop `.configuration()` |
| "the parent view did not build" | Fix the parent's row first |
| "the parent view is on another sheet" | Write a `view()` on that sheet instead |
| "unknown sheet size …" | A size from the list, or `{ width, height }` |
| "sectionView(): nothing says where it cuts." | Add `.through(…)` or `.section('Name')` |
| "the cutting line does not pass through the model." | Move the point to where the part is (parent-plane coordinates, part's unit); for a half section try `.half('start')` |
| "two points already say which way the line runs" | Drop `.vertical()` / `.horizontal()`, or add `.stepped()` |
| "the N points are no stepped line" | Give the corners of a line that cuts and steps at right angles, or add `.stepped()` or `.unfolded()` |
| "the part '…' has no section('…')." | The hint lists the part's top-level `section()` names |
| "section('…') is not square to this view" | Cut one of the views the hint names |
| "detailView(): the circle holds nothing of the parent view." | Move the circle onto the part, in the parent's plane |
| "auxiliaryView(): … is one point in the parent view" | Name a straight edge or a flat face the parent sees edge-on, or give two points |
| "the crop holds nothing of the view." | Move the crop onto the part, in that view's own plane |
| "a reference names geometry of the parent view — it was made from another view." | Make the reference from the view the statement is given as parent |

File errors (`compileError`): a drawing that is not exported, a second `drawing()` in the file, a view before the first `sheet()`, a modelling statement or `unit()` in the file.

## Handing it over

`export` with `format: "svg"` (or `"dxf"`, for a CAD program) and `saveAsPath` writes the sheets: one file for a drawing of one sheet, numbered files for several (`bracket-1.svg`, `bracket-2.svg`). `sheet` picks one by number or name; `strict: true` fails the export when a row did not build, a dangling dimension included, which is what a file for someone else should use: without it a dangling dimension is left off the sheet and only a warning says so. Pass the result's `warnings` on. `plane`, `shapeIds`, `assembly`, `hiddenLines`, `tangentEdges`, `margin`, `configuration`, `flat` and `output` are refused on a drawing file, and so are `step` and `stl`. A DXF takes `text: "outlines"` to write its text as curves for a program without the sheet's font; its dimensions are lines, arrowheads and text on the layer `DIMENSIONS`, not `DIMENSION` entities, so tell the user they cannot be re-measured or edited as dimensions there. A section's hatch is likewise plain lines on the layer `HATCH`, not a `HATCH` entity; cutting lines are on `SECTION-LINES`, break lines and crop boundaries on `BREAK-LINES`. There is no PDF of a sheet. See `references/handoff.md`.
