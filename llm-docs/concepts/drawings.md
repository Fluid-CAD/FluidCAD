---
id: concepts/drawings
title: "Drawings — a *.drawing.js file, dimensioning it, checking it, exporting its sheets, and what it cannot do yet"
summary: "A *.drawing.js file is a technical drawing of a part: it imports drawing, sheet, view, projectedView and the annotation statements (dimension, diameter, radius, angle, centerline, centerMark, note) from fluidcad/drawing and the part from its own file, and renders as sheets with a border and a title block instead of a model. Views are placed with .at(x, y); dimensions measure the part through references such as front.feature('Body').startFaces() and follow it when it changes. Writing the file renders it; each sheet, view, dimension and annotation is a row that reports its own error, and a dimension whose reference names nothing is a dangling row. export with format svg or dxf writes the sheets (sheet, strict). No tolerances, symbols, section or detail views; parts only, solids only; no PDF. Unrelated to the view export of a part (export svg|dxf with plane) and to the <part>.drawing.json inventory of the fluidcad-from-drawing skill."
tags: [concept, drawing, technical drawing, sheet, view, dimension, annotation, centerline, note, dangling, title block, svg, dxf, export, first angle, third angle]
seeAlso: [api/drawing, api/sheet, api/view, api/view-reference, api/drawing-dimension, api/centerline, api/note, api/part, concepts/assemblies]
---

# Drawings

A drawing is a file of its own, `<name>.drawing.js`, beside the part it
draws. It holds one exported `drawing()` ([[api/drawing]]) whose body starts
sheets ([[api/sheet]]), places views of a part on them ([[api/view]]), and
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
  `.labelAt()` stands outside its view, clear of the other views; write the
  shorter of two on one side first. A note with a leader and no `.at()` is
  put outside the view it points into.
- **The view draws centerlines and center marks of holes and bosses by
  itself.** `centerline()` and `centerMark()` are for what that leaves out.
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

## What renders

A drawing file renders as a drawing scene (`sceneKind: 'drawing'`), not a
model: it has rows — one per sheet, and under it one per view, dimension,
centerline, center mark and note — and no shapes. A row that cannot be built is a `build-error` on that row with the
reason; the rest of the drawing still renders. The drawing follows its part:
a change to the part's file draws its views again.

Through the MCP server:

- `write_file` of a `*.drawing.js` renders it and reports row errors like
  any feature's.
- `get_scene_summary` adds a `drawing` block: `name`, and per sheet its
  `number` (from 1), `name`, `size`, `format`, `standard`, `projection` and
  `views` — each with `id`, `name`, `kind`, `at`, `scale`, `status`,
  `message` and `warnings` — its `dimensions` — each with `id`, `name`,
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
  `sheet-centerlines` and `sheet-notes`; each of their elements has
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
  text on `TEXT`. No hatches, blocks or
  source data.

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
laid out drawing of a part from the part tab's **Create drawing…**, and
dimension it with the **Dimension**, **Centerline** and **Note** tools,
drag a value, and re-attach a dangling annotation. Each of these rewrites
the file's statements (`.at()`, `.scale()`, `.aligned(false)`,
`.labelAt()`, new `view()` / `projectedView()` / `sheet()` / `dimension()`
lines), and a pick on a feature with no name writes a `.name()` on it in
the part file, so read both files again before editing them after the user
worked on the sheet.

## Limits

State these to the user up front when the request needs them:

- **Dimensions are linear, diameter, radius and angle only**: no ordinate,
  baseline or chain dimensions, no tolerance or fit statements (write one
  as a `.suffix()`), no geometric tolerances, datums, surface finish or
  weld symbols, no hatching, no tables or balloons.
- **A dimension reads, it never drives**: it cannot change the part, and
  its value cannot be typed over.
- **No overlap is reported**: an unplaced dimension is put clear of its
  view and of what is written beside it, but one placed with `.labelAt()`,
  or a note with `.at()`, goes where it says. Read the SVG.
- **Parts only**: an assembly as a view's model is a row error.
- **Solids only**: surfaces are left out with a warning; a part of surfaces
  alone is a row error.
- **No section, detail, auxiliary or broken views.**
- **Nothing lays views out in code**: a view written by hand is placed with
  `.at(x, y)`, and nothing keeps views from overlapping (the app's Create
  drawing… lays out a new drawing's views).
- **One drawing per file.**
- **The title block is fixed**: its cells are filled in by FluidCAD and
  cannot be edited, added to or moved.
- **SVG and DXF** from the engine (PNG from the app's dialog): no PDF of
  a sheet; a DXF's dimensions are lines and text, not `DIMENSION`
  entities.
- **No claim of conformance**: line widths, text heights, margins, the
  title block and the way dimensions are drawn (arrowheads, gaps, where a
  value sits, the decimal mark) are FluidCAD's presets, not checked against
  ISO or ASME.

Not to be confused with `<part>.drawing.json`, the dimension inventory the
fluidcad-from-drawing skill writes while reading a drawing someone supplied:
that is a note file for modelling from a drawing, not a drawing file.
