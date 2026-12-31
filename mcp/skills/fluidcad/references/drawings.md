# Drawing files: sheets and views of a part

Read with the **Drawing files** section of `SKILL.md`, before writing a `*.drawing.js` file. The pages are `read_doc concepts/drawings` (the whole picture and the limits), `read_doc api/drawing`, `read_doc api/sheet` and `read_doc api/view`; this file says how to write one, how to check it and what bites.

A drawing file is a technical drawing of a part: sheets of paper with a border and a title block, and views of the part placed on them. It is a file of its own beside the part's, and it renders as sheets, not as a model. Its statements come from `fluidcad/drawing`:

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
- **Say what it will not have.** No dimensions, notes, centre lines or tolerances; no section or detail views; parts only (not an assembly); solids only. If the user asked for a dimensioned drawing, tell them before writing that the sheet will show the views, the border and the title block only.
- **Never say a sheet conforms to ISO or ASME.** `standard` picks first or third angle and FluidCAD's own line widths, margins and title block; none of it was checked against the standards.

## Writing it

- One exported `drawing(name, () => { … })` per file. Inside it only `sheet()`, `view()`, `projectedView()` and plain JavaScript. No modelling statements and no `unit()`.
- `sheet(size, options)` starts a sheet; the views after it are on it. Sizes `"A0"` to `"A4"`, `"A"` to `"E"`, or `{ width, height }` in millimetres. `standard: "iso"` is first angle, `"asme"` third angle; the default is `"asme"` for `"A"` to `"E"` and `"iso"` otherwise. `orientation: "portrait"` stands the paper up.
- `view(part, orientation)`: `"front"` (default), `"back"`, `"top"`, `"bottom"`, `"left"`, `"right"`, `"iso"`, a plane's axis name (`"xy"` = top, `"-xy"` = bottom, `"xz"` = front, `"-xz"` = back, `"yz"` = right, `"-yz"` = left), or `{ direction, up }`.
- `projectedView(parent, side)` with `side` `"above"`, `"below"`, `"left"` or `"right"`: lined up with its parent, 20 mm from its edge, at its parent's scale. On an `"iso"` sheet the view below the front view is the top view and the one on the right is the left view; on an `"asme"` sheet they are the bottom and the right views. Pick the standard the user's region uses, or ask; do not swap the sides to imitate the other angle.
- Chain `.at(x, y)`, `.scale(paper, model)` (`.scale(1, 2)` is 1:2), `.hiddenLines(false)`, `.tangentEdges("solid" | "phantom" | "hidden")`, `.rotate(degrees)`, `.configuration(name)`, `.name(label)`.
- On a `projectedView()`, `.at(x, y)` moves it along the line to its parent only; `.aligned(false)` frees it, and `.at(x, y)` then places it anywhere while it keeps its face and its parent's scale.

The user can do all of this on the sheet with the mouse too (insert, project, drag and delete views, change their properties, add sheets): the app rewrites these statements, so read the file again before editing it after they worked on it.

### Laying the sheet out

`.at(x, y)` is where the **part's origin** lands, in paper millimetres from the sheet's bottom-left corner, Y up. It is not the centre of the view. Nothing lays views out for you and nothing reports an overlap, so work the layout out from numbers:

1. Read the part's extents about its origin while the part's file is open: `get_shape_properties` with the solid's `shapeId` gives its exact `boundingBox`.
2. For each view, the box on paper is those extents in the view's two axes, times the scale, from `.at()`. A front view shows X across and Z up; a top view X across and Y up.
3. Keep every box inside the border (`"iso"`: 20 mm from the left edge, 10 mm from the others; `"asme"`: 12.7 mm all round) and clear of the title block, 180 × 28 mm in the border's bottom-right corner.
4. Place the front view, then let `projectedView()` place the others; give one an `.at()` only to widen the gap. Choose a scale that fits the sheet rather than a larger sheet first: 1:1, 1:2, 1:5, 2:1, 5:1.

## Checking it

A drawing has no shapes: `measure`, `validate`, `interfere`, `get_shape_properties` and a model screenshot say nothing about it. Check it this way:

1. `write_file` renders it. `render.state` must be `rendered`; a sheet or view that could not be built is a `build-error` on its own row in `objectErrors`, and the other rows still render, so read every entry.
2. `get_scene_summary` has a `drawing` block: each sheet with its `number`, `name`, `size`, `standard` and `projection`, and each view with its `status`, `message`, `warnings`, and the `at` and `scale` it was placed with. Check every view is `ok`, and read the warnings: "The view reaches beyond the edge of its sheet." and "1 surface left out: a view draws solids." are warnings, not errors.
3. `export` with `format: "svg"` and no `saveAsPath` returns each sheet's SVG source in `sheets[].text`. Each view is a `<g class="view">` with `data-scale` and `data-at`, and its curves are in paper millimetres with Y down the page: read them to confirm no view overlaps another or the title block, since nothing else will tell you.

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

File errors (`compileError`): a drawing that is not exported, a second `drawing()` in the file, a view before the first `sheet()`, a modelling statement or `unit()` in the file.

## Handing it over

`export` with `format: "svg"` (or `"dxf"`, for a CAD program) and `saveAsPath` writes the sheets: one file for a drawing of one sheet, numbered files for several (`bracket-1.svg`, `bracket-2.svg`). `sheet` picks one by number or name; `strict: true` fails the export when a view did not build, which is what a file for someone else should use. Pass the result's `warnings` on. `plane`, `shapeIds`, `assembly`, `hiddenLines`, `tangentEdges`, `margin`, `configuration`, `flat` and `output` are refused on a drawing file, and so are `step` and `stl`. A DXF takes `text: "outlines"` to write its text as curves for a program without the sheet's font. There is no PDF of a sheet. See `references/handoff.md`.
