---
id: concepts/drawings
title: "Drawings — a *.drawing.js file, checking it, exporting its sheets, and what it cannot do yet"
summary: "A *.drawing.js file is a technical drawing of a part: it imports drawing, sheet, view and projectedView from fluidcad/drawing and the part from its own file, and renders as sheets with a border and a title block instead of a model. Views are placed in code with .at(x, y). Writing the file renders it; each sheet and view is a row that reports its own error. export with format svg writes the sheets (sheet, strict); fluidcad export svg does the same from the command line. No dimensions, annotations, section or detail views yet; parts only, solids only; no DXF or PDF of a sheet. Unrelated to the view export of a part (export svg|dxf with plane) and to the <part>.drawing.json inventory of the fluidcad-from-drawing skill."
tags: [concept, drawing, technical drawing, sheet, view, title block, svg, export, first angle, third angle]
seeAlso: [api/drawing, api/sheet, api/view, api/part, concepts/assemblies]
---

# Drawings

A drawing is a file of its own, `<name>.drawing.js`, beside the part it
draws. It holds one exported `drawing()` ([[api/drawing]]) whose body starts
sheets ([[api/sheet]]) and places views of a part on them ([[api/view]]).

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

## What renders

A drawing file renders as a drawing scene (`sceneKind: 'drawing'`), not a
model: it has rows — one per sheet, and under it one per view — and no
shapes. A row that cannot be built is a `build-error` on that row with the
reason; the rest of the drawing still renders. The drawing follows its part:
a change to the part's file draws its views again.

Through the MCP server:

- `write_file` of a `*.drawing.js` renders it and reports row errors like
  any feature's.
- `get_scene_summary` adds a `drawing` block: `name`, and per sheet its
  `number` (from 1), `name`, `size`, `format`, `standard`, `projection` and
  `views` — each with `id`, `name`, `kind`, `at`, `scale`, `status`,
  `message` and `warnings` — plus the drawing's own `warnings`.
- `export` with `format: "svg"` returns each sheet's SVG (below). Read it to
  check the layout: views overlapping each other or the title block are not
  reported as errors.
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
- `strict: true`: fail when a row of the sheet did not build. Without it the
  sheet is written with the views that built, and each failure is a warning.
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
  `data-sources` (the edge or face of the part it came from).
- The DXF is in millimetres of paper, origin at the sheet's bottom-left
  corner, Y up, every view at its scale and place as native `LINE`, `ARC`,
  `CIRCLE`, `ELLIPSE` and `SPLINE` entities. Layers, shared by all views:
  `VISIBLE` (colour 7, continuous, the sheet's wide lineweight), `HIDDEN`
  (8, line type `HIDDEN`, narrow), `TANGENT` (9, continuous or `PHANTOM` by
  the view's tangent edge mode, narrow), `HIDDEN-TANGENT` (8, `HIDDEN`),
  `BORDER`, `TITLE-BLOCK` (7, wide) and `TEXT`. Entities are by layer; one
  drawn unlike its layer's first states its own line type and lineweight.
  Text is `TEXT` in Liberation Sans by capital height, or outlines with
  `text: "outlines"`. No dimensions, hatches, blocks or source data.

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
change a view's properties, delete views, add and change sheets, and make a
laid out drawing of a part from the part tab's **Create drawing…**. Each of
these rewrites the file's statements (`.at()`, `.scale()`, `.aligned(false)`,
new `view()` / `projectedView()` / `sheet()` lines), so read the file again
before editing it after the user worked on the sheet.

## Limits

State these to the user up front when the request needs them:

- **No dimensions or annotations**: no dimensions, notes, centre lines,
  tolerances or symbols. A sheet holds views, the border and the title block.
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
  a sheet, and no dimensions, hatches or blocks in the DXF.
- **No claim of conformance**: line widths, text heights, margins and the
  title block are FluidCAD's presets, not checked against ISO or ASME.

Not to be confused with `<part>.drawing.json`, the dimension inventory the
fluidcad-from-drawing skill writes while reading a drawing someone supplied:
that is a note file for modelling from a drawing, not a drawing file.
