---
id: concepts/drawings
title: "Drawings — a *.drawing.js file, dimensioning it, checking it, exporting its sheets, and what it cannot do yet"
summary: "A *.drawing.js file is a technical drawing of a part: it imports drawing, sheet, view, projectedView, sectionView, detailView, auxiliaryView and the annotation statements (dimension, diameter, radius, angle, centerline, centerMark, note) from fluidcad/drawing and the part from its own file, and renders as sheets with a border and a title block instead of a model. Views are placed with .at(x, y); a section cuts a view along a line and is hatched, a detail enlarges a circle of one, an auxiliary view looks square at a slanted face, and any view can be cropped or broken; dimensions measure the part through references such as front.feature('Body').startFaces() and follow it when it changes. Writing the file renders it; each sheet, view, dimension and annotation is a row that reports its own error, and a dimension whose reference names nothing is a dangling row. export with format svg or dxf writes the sheets (sheet, strict). No tolerances or symbols; parts only, solids only; no PDF. Unrelated to the view export of a part (export svg|dxf with plane) and to the <part>.drawing.json inventory of the fluidcad-from-drawing skill."
tags: [concept, drawing, technical drawing, sheet, view, section view, detail view, auxiliary view, crop, break, hatch, dimension, annotation, centerline, note, dangling, title block, svg, dxf, export, first angle, third angle]
seeAlso: [api/drawing, api/sheet, api/view, api/section-view, api/detail-view, api/auxiliary-view, api/view-reference, api/drawing-dimension, api/centerline, api/note, api/part, concepts/assemblies]
---

# Drawings

A drawing is a file of its own, `<name>.drawing.js`, beside the part it
draws. It holds one exported `drawing()` ([[api/drawing]]) whose body starts
sheets ([[api/sheet]]), places views of a part on them ([[api/view]];
sections, details and auxiliary views: [[api/section-view]],
[[api/detail-view]], [[api/auxiliary-view]]), and
dimensions and annotates those views ([[api/drawing-dimension]],
[[api/centerline]], [[api/note]]).

```js
// bracket.drawing.js
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const bracketDrawing = drawing('Bracket', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(bracket, 'front').at(120, 170).scale(1, 1);
  projectedView(front, 'below');
  projectedView(front, 'right');
  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);
});
```

The part must be a `part()` definition exported from a `*.part.js` file
(`export const bracket = part('Bracket', () => { … })`). Give it a
`.material(id)` if the title block should state a material and a mass.

Several sheets: write `sheet()` again. Each has its own size and standard,
and takes the views written after it.

```js
sheet('A3', { standard: 'iso' }).name('Overview');
const front = view(bracket, 'front').at(120, 170);
projectedView(front, 'below');

sheet('A4', { orientation: 'portrait' }).name('Details');
const plan = view(bracket, 'top').at(50, 190).scale(2, 1).name('Plan');
projectedView(plan, 'below');
```

## Dimensions and annotations

A dimension does not carry a number: it **measures the part** through a
reference to the part's geometry, made from the view that shows it
([[api/view-reference]]). The sheet states what the part is, and states it
again when the part changes.

The part, with every feature a drawing dimensions named, and one piece of
geometry published for the drawing with `expose()`:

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

Its drawing:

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

That sheet states 90, 10, 24 and 45° in the front view, Ø10 H7, 2× Ø6, 54
and 30 in the top view and 50 in the side view, each read from the part.

- **Name the features first.** `extrude(50).name('Body')` in the part file,
  `front.feature('Body')` in the drawing. Prefer a named feature's bucket,
  then `view.exposed('name')` of an `expose()` in the part, then
  `view.edges(filter)` / `view.faces(filter)`: [[api/view-reference]] says
  why.
- **Dimension each thing in the view that shows it as a line, a point or a
  circle.** A flat face is a line in a view that sees it edge-on; a hole is
  a circle in the view that looks along it, and two outline lines in a view
  from the side.
- **Leave placement to the engine at first.** A dimension with no
  `.labelAt()` stands outside its view, clear of the other views, the
  other dimensions, notes, labels and letters; on one side the shorter
  takes the row nearer the view, whatever order they are written in. A
  note with a leader and no `.at()` is put outside the view it points
  into. All of this is worked out again on every render: an unplaced
  value moves out when the part grows and may move when a dimension is
  added beside it.
- **`.labelAt()` and a note's `.at()` pin.** A pinned thing never moves,
  and everything automatic keeps clear of it. Nothing moves it off a part
  that has grown, so a pinned dimension can end up across a view: change
  its `.labelAt()`, or take it away.
- **The view draws centerlines and center marks of holes and bosses by
  itself.** `centerline()` and `centerMark()` are for what that leaves out.
  A view leaves its own one out where a `centerMark()`, a `centerline()`
  or a cutting line draws at the same place.
- **Values are stated in the drawing's unit**, the project's `"unit"`
  (`mm` without one), with a comma before the decimals on an `'iso'` sheet
  and a point on an `'asme'` one.

### Dangling rows

A dimension, centerline, center mark or note leader whose reference names
nothing any more — the feature was renamed or removed in the part file,
the index is past the bucket's end, the view no longer shows the geometry
— is **dangling**: its row is a `build-error` with the reason, nothing is
drawn for it, and the rest of the sheet renders. After any edit to a part
that has a drawing, render the drawing again and look for them:
`get_scene_summary` marks each with `dangling: true` and a `message`.
[[api/view-reference]] lists the messages and their fixes.

Editing a part file does not update the drawings that reference it. Only
the app's timeline **Rename** of a feature rewrites the `feature('…')`
strings of the drawings; a name changed by `write_file` is yours to carry
into every drawing.

## Sections, details, auxiliary views, crops and breaks

Four more ways to show the part, each made **from a view already on the
sheet** and each a view itself, dimensioned like any other:

| Statement | Shows | Page |
|---|---|---|
| `sectionView(parent).through(…)` | the part cut along a line drawn on `parent`, seen square to the cut, the cut faces hatched | [[api/section-view]] |
| `detailView(parent).circle(center, radius)` / `.rectangle(from, to)` | what `parent` draws inside the boundary, at twice its scale unless `.scale()` | [[api/detail-view]] |
| `auxiliaryView(parent, edge)` | the part seen square to a straight edge of `parent`: a slanted face at its true size | [[api/auxiliary-view]] |
| `anyView.crop({ center, radius } \| { from, to })` | only what lies inside a circle or a rectangle of that view | [[api/view]] |
| `anyView.break({ from, to })` | the view with a strip left out and the sides closed up: a long part drawn short | [[api/view]] |

The `mount` part above, sectioned (rendered: it states Ø10, 24, Ø6, Ø10
and 50, under the labels A–A, B–B and C (2 : 1)):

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

- **Points are in the parent's plane, in the part's unit**, from where the
  part's origin is seen in the parent: X right, Y up. Not paper
  millimetres. So `.through([18, 0])` on a top view is the part's X = 18,
  Y = 0 wherever the view is and whatever its scale.
- **Prefer a reference to a number** for a cut or a detail that is about a
  feature: `.through(top.feature('Bore').internalFaces())` follows the bore
  when the part moves it. The reference is made from the **parent** view
  and stands for one point (a circle's centre, a cylinder's axis, the
  middle of an edge).
- **Kinds of section**: one point with `.vertical()` / `.horizontal()`, or
  two points, is a full section; four or more points are the corners of a
  stepped line (offset); `.stepped()` works the corners out from points the
  cut passes through; `.half()` cuts half; `.unfolded()` is the aligned
  section (every stretch of a bent line cuts, laid side by side);
  `.section('Name')` cuts where the part's own top-level
  `section('Name', plane)` cuts, when that plane is seen edge-on in the
  parent.
- **Which way it looks**: to the left of the line from its first point to
  its second; a vertical line through one point is seen from the right, a
  horizontal one from above. `.flip()` turns it round. Read the result: the
  view's `sight` in `get_scene_summary` is the direction on the paper.
- **Where it lands**: lined up with its parent across the cutting line, on
  the side the sheet's projection gives (first angle: where the arrows
  point; third angle: behind them), 20 mm off. `.at(x, y)` slides it along
  that line; `.aligned(false)` frees it. A section, detail, projected or
  auxiliary view with no `.at()` takes the next free place along its
  rule, clear of the other views and the title block: a second section of
  one parent that looks the same way lands beyond the first. A detail is
  free: `.at(x, y)` is where the middle of its boundary lands, and
  unplaced it sits to the right of its parent, further right past a view
  in the way.
- **The cutting line's length**: a line through one point, or a
  `.stepped()` one, states no ends and is lengthened until its arrow and
  letter are clear of what is on the sheet. A line through two stated
  points is not.
- **Letters and labels**: each section and detail takes the next letter of
  the drawing in file order (A, B, C, … without I, O, Q) unless
  `.label('A')`. Under a section: `A–A`, `SECTION A–A` on an `'asme'`
  sheet; under a detail: `B (2 : 1)`, `DETAIL B  SCALE 2 : 1`. The parent
  shows the cutting line with arrows and letters, or the detail's boundary
  with its letter. An auxiliary view draws nothing on its parent. The
  label under a section or a detail sits below the automatic dimension
  rows there and moves to clear a detail's circle or a placed dimension.
- **Hatch**: 45°, 3 mm of paper; `.hatch({ angle, spacing })` or
  `.hatch(false)` on the section, or `style.section` on the sheet. One
  pattern for every body. A detail of a section is hatched like it. Hatch
  lines are left out round a text that lies on them.
- **Dimension a section through the part's features**, as in any view. A
  through hole cut along its axis is two outline lines and
  `diameter(a.feature('Bore').internalFaces())` states its diameter. The
  faces the cut makes are not features: nothing can name them. Geometry
  the cut, a detail's boundary, a crop or a break took away is not in the
  view, and a reference to it is dangling.
- **A dimension across a `.break()` states the part's true length**, and a
  dimension in a detail the part's true size.
- **Coordinates inside a section or an auxiliary view are that view's
  own**: for a `.crop()`, a `[x, y]` detail centre or a `.labelAt()` there,
  read the view's extents from the exported SVG instead of guessing which
  way the part's axes run, or use a reference.

## What renders

A drawing file renders as a drawing scene (`sceneKind: 'drawing'`), not a
model: it has rows — one per sheet, and under it one per view (sections,
details and auxiliary views included), dimension, centerline, center mark
and note — and no shapes. A row that cannot be built is a `build-error` on that row with the
reason; the rest of the drawing still renders. The drawing follows its part:
a change to the part's file draws its views again.

Through the MCP server:

- `write_file` of a `*.drawing.js` renders it and reports row errors like
  any feature's.
- `get_scene_summary` adds a `drawing` block: `name`, and per sheet its
  `number` (from 1), `name`, `size`, `format`, `standard`, `projection` and
  `views` — each with `id`, `name`, `kind` (`view`, `projected-view`,
  `section-view`, `detail-view`, `auxiliary-view`), `at`, `scale`, `status`,
  `message` and `warnings`; a section, detail or auxiliary view also has
  `parent` (its parent's `id`), a section or detail its `label`, a section
  or auxiliary view its `line` (the cutting line's or the edge's ends in
  the parent's plane) and `sight` (the direction it is seen in, on the
  paper), a section that is not a plain full one `section` (`offset`,
  `half`, `unfolded`) and, for a line with corners, `path`, a detail its
  `circle` or `rectangle`, a cropped view its `crop` and a broken one its
  `breaks` — its `dimensions` — each with `id`, `name`,
  `kind` (`linear`, `diameter`, `radius`, `angle`), `view` (the view's
  `id`), `text` (the value as the sheet states it, such as `"Ø10 H7"`;
  absent when it did not build), `dangling`, `status`, `message` and
  `warnings` — and its `annotations` — centerlines, center marks and notes,
  each with `id`, `name`, `kind` (`centerline`, `center-mark`, `note`),
  `view`, a note's `text`, `dangling`, `status`, `message` and `warnings`
  — plus the drawing's own `warnings`. Compare every dimension's `text`
  with the number you expect from the part.
- `export` with `format: "svg"` returns each sheet's SVG (below). Read it to
  check the layout: views overlapping each other or the title block, and
  dimensions or notes lying over one another, are not reported as errors.
- A drawing has no shapes: measuring, screenshots of the model, `validate`
  and STEP or STL export do not apply to it. Use them on the part's file.

## Exporting the sheets

The file's kind decides what `svg` means. With a drawing file open, an SVG
export writes its **sheets**: each as the page shows it, border, title block
and every view at its place and scale, in millimetres on the paper. With a
part or an assembly open, `svg` and `dxf` with a `plane` are a **view
export**, one view of the model with no sheet; that is unchanged.

MCP `export`:

```
{ "format": "svg" }                                   // every sheet, SVG text in the result
{ "format": "svg", "sheet": 2, "saveAsPath": "out/bracket.svg" }
{ "format": "svg", "sheet": "Details", "strict": true }
{ "format": "dxf", "saveAsPath": "out/bracket.dxf" }  // every sheet as DXF
{ "format": "dxf", "sheet": 1, "text": "outlines" }
```

- `sheet`: one sheet by its number from 1 or its name; every sheet without it.
- `strict: true`: fail when a row of the sheet did not build — a view, or
  a dangling dimension, centerline or note. Without it the sheet is written
  with the rows that built, a dangling annotation is left off, and each
  failure is a warning that names the row and says why
  (`Bore position: 'Block' has no feature 'Gone'. Hint: …`).
- `strokeWidth`: one width for every line, in place of the sheet's own.
- `text` (DXF only): `"text"` (default) writes `TEXT` entities in the
  sheet's font, `"outlines"` each letter's outline as curves.
- Result: `{ format, mimeType, sheets }`, one entry per sheet with `sheet`,
  `name`, `of`, and `text` (or `savedTo` and `bytesWritten`), plus
  `warnings`. Several sheets saved with `saveAsPath` are numbered:
  `bracket-1.svg`, `bracket-2.svg` (`.dxf` for a DXF).
- Refused on a drawing, with the reason: `plane`, `hiddenLines`,
  `tangentEdges`, `margin`, `shapeIds`, `assembly`, `configuration`, `flat`,
  `output`; `format` `step`, `stl`.
- In the SVG each view is a `<g class="view" data-view data-scale data-at>`,
  and each curve one element with `data-layer` (`sharp`, `outline`,
  `tangent`, `hidden-sharp`, `hidden-outline`, `hidden-tangent`) and
  `data-sources` (the edge or face of the part it came from). Dimensions,
  centerlines and notes are in the groups `sheet-dimensions`,
  `sheet-centerlines` and `sheet-notes`, hatches in `sheet-hatch` (one
  `<path data-hatch="angle spacing">` of strokes per cut face), cutting
  lines, arrows, detail boundaries, letters and view labels in
  `sheet-section-lines`, break lines and crop boundaries in
  `sheet-break-lines`; each of their elements has
  `data-source`, its row's `id`, and a text its `data-text` (`"90"`,
  `"Ø10 H7"`), the letters themselves being outlines.
- The DXF is in millimetres of paper, origin at the sheet's bottom-left
  corner, Y up, every view at its scale and place as native `LINE`, `ARC`,
  `CIRCLE`, `ELLIPSE` and `SPLINE` entities. Layers, shared by all views:
  `VISIBLE` (colour 7, continuous, the sheet's wide lineweight), `HIDDEN`
  (8, line type `HIDDEN`, narrow), `TANGENT` (9, continuous or `PHANTOM` by
  the view's tangent edge mode, narrow), `HIDDEN-TANGENT` (8, `HIDDEN`),
  `BORDER`, `TITLE-BLOCK` (7, wide) and `TEXT`. Entities are by layer; one
  drawn unlike its layer's first states its own line type and lineweight.
  Text is `TEXT` in Liberation Sans by capital height, or outlines with
  `text: "outlines"`. Dimensions are written exploded — lines and
  arcs, each arrowhead a closed polyline, on the layer `DIMENSIONS`, the
  value a `TEXT` on the layer `TEXT` — with no `DIMENSION` entity, so a
  program that opens the file cannot re-measure them; centerlines and
  center marks are on `CENTERLINES`, a note's leader on `NOTES` and its
  text on `TEXT`. A section's hatch is written exploded too: each hatch
  line a `LINE` on the layer `HATCH`, cut to the face, with no `HATCH`
  entity, so a program that opens the file cannot change the pattern.
  Cutting lines, their arrows, a detail's boundary and its circle on the
  parent are on `SECTION-LINES` (their letters and the view labels on
  `TEXT`), break lines and a crop's boundary on `BREAK-LINES`. No blocks
  or source data.

Command line:

```
fluidcad export svg -e bracket.drawing.js             → bracket.svg, or bracket-1.svg, bracket-2.svg
fluidcad export svg -e bracket.drawing.js --sheet 2 -o details.svg
fluidcad export svg -e bracket.drawing.js --sheet Details --strict
fluidcad export dxf -e bracket.drawing.js             → bracket.dxf, or bracket-1.dxf, bracket-2.dxf
fluidcad export dxf -e bracket.drawing.js --text-outlines
fluidcad export svg -e bracket.part.js --plane front  → bracket-front.svg (a view export)
```

`--plane`, `--hidden-lines`, `--tangent-edges`, `--margin`, `--shapes`,
`--configuration` and `--flat` are refused on a drawing file; `--sheet`,
`--strict` and `--text-outlines` (DXF) are refused on a part or an
assembly. `--stroke-width` is `export svg`'s. HTTP: `POST /api/export`
with `{ format: "svg" | "dxf", sheet?, strict?, strokeWidth?, text? }`
(`text` for a DXF), one sheet a request; a drawing of several sheets with no
`sheet` answers 400 with the list in `sheets`.

In the app, a drawing's tab shows the sheet with a Sheets list and a
timeline, and its Export dialog writes SVG, PNG or DXF. The user can also
edit the drawing there with the mouse: insert and project views, drag them,
change a view's properties, delete views, add and change sheets, make a
laid out drawing of a part from the part tab's **Create drawing…**, cut
sections, take details and fold auxiliary views with the **Section view**,
**Detail view** and **Auxiliary view** tools, crop and break a view from
its properties, and dimension it with the **Dimension**, **Centerline** and **Note** tools,
drag a value, and re-attach a dangling annotation. Each of these rewrites
the file's statements (`.at()`, `.scale()`, `.aligned(false)`,
`.labelAt()`, new `view()` / `projectedView()` / `sectionView()` /
`detailView()` / `auxiliaryView()` / `sheet()` / `dimension()` lines,
`.crop()`, `.break()`; a section or detail made there gets an explicit
`.label('A')` and a `.name()`), and a pick on a feature with no name writes a `.name()` on it in
the part file, so read both files again before editing them after the user
worked on the sheet.

## Limits

State these to the user up front when the request needs them:

- **Dimensions are linear, diameter, radius and angle only**: no ordinate,
  baseline or chain dimensions, no tolerance or fit statements (write one
  as a `.suffix()`), no geometric tolerances, datums, surface finish or
  weld symbols, no tables or balloons.
- **A dimension reads, it never drives**: it cannot change the part, and
  its value cannot be typed over.
- **No overlap is reported**: what the engine places keeps clear of the
  rest, but a dimension placed with `.labelAt()`, or a note with `.at()`,
  goes where it says, and two such are not kept apart. Read the SVG.
- **Parts only**: an assembly as a view's model is a row error.
- **Solids only**: surfaces are left out with a warning; a part of surfaces
  alone is a row error.
- **Sections**: full, offset, half, unfolded (aligned) and from the
  part's `section()`. No removed, revolved or broken-out sections. A
  section of a section cuts the whole model again. One hatch pattern for
  every body. An unfolded section can leave out, or draw twice, what lies
  in the wedge behind a corner of its line. The faces a cut makes cannot
  be referenced: dimensions go through the part's features.
- **A part's `section()` as a cut** must be written at the top level of
  the part and be square to the parent view.
- **A cutting line through two stated points is not lengthened**: its
  letters stand at the ends given and can land on something placed there.
  A detail's letter stands on the part when no place beside its boundary
  is free. Read the SVG and move a view or a cut.
- **An auxiliary view** draws the whole part (crop it) and puts no arrow
  or letter on its parent.
- **A broken view**: a centerline along the part runs across the blank.
- **Views placed with `.at()` are not kept apart**: a `view()` needs its
  `.at(x, y)`, and two placed views can overlap. Only a projected,
  section, detail or auxiliary view with no `.at()` takes a free place
  (the app's Create drawing… lays out a new drawing's views).
- **One drawing per file.**
- **The title block is fixed**: its cells are filled in by FluidCAD and
  cannot be edited, added to or moved.
- **SVG and DXF** from the engine (PNG from the app's dialog): no PDF of
  a sheet; a DXF's dimensions are lines and text, not `DIMENSION`
  entities, and its hatch is lines, not `HATCH` entities.
- **No claim of conformance**: line widths, text heights, margins, the
  title block, the way dimensions are drawn (arrowheads, gaps, where a
  value sits, the decimal mark) and the way sections are shown (cutting
  lines, arrows, labels, hatch) are FluidCAD's presets, not checked against
  ISO or ASME.

Not to be confused with `<part>.drawing.json`, the dimension inventory the
fluidcad-from-drawing skill writes while reading a drawing someone supplied:
that is a note file for modelling from a drawing, not a drawing file.
