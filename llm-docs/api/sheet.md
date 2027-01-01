---
id: api/sheet
title: sheet(size, options?)
summary: "Starts a sheet of a drawing — a paper size ('A0' to 'A4', 'A' to 'E', or { width, height } in mm), a standard ('iso' first angle, 'asme' third angle), an orientation and style overrides (line widths, text height, how dimensions, cutting lines, hatch and break lines are drawn). The views, dimensions, centerlines and notes written after it, up to the next sheet(), are on it; it comes with a border and a title block FluidCAD fills in. Only inside a drawing() body in a *.drawing.js file. Imported from fluidcad/drawing."
tags: [api, drawing, sheet, paper, first angle, third angle, title block, iso, asme, style, dimension style]
symbols: [sheet]
seeAlso: [api/drawing, api/view, api/section-view, api/drawing-dimension, api/centerline, api/note, concepts/drawings]
---

# sheet

Imported from `fluidcad/drawing`. Written inside a `drawing()` body.

```ts
sheet(size, options?): Sheet
  // size:    'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A' | 'B' | 'C' | 'D' | 'E' | { width, height }
  // options: { standard?: 'iso' | 'asme' | 'ansi', orientation?: 'landscape' | 'portrait', style?: { widths?, text?, dimension?, section? } }
  .name(label)       // the sheet's name: the Sheets list, and export's `sheet`
```

```js
sheet('A3');                                  // A3 landscape, iso, first angle
sheet('A4', { orientation: 'portrait' });
sheet('B', { standard: 'asme' });             // 11 × 17 in, third angle
sheet({ width: 600, height: 300 });           // any paper, in millimetres
sheet('A4', { orientation: 'portrait' }).name('Details');
sheet('A3', { style: { dimension: { textHeight: 5, decimalSeparator: '.' } } });
```

Every `view()`, `projectedView()`, dimension, centerline and note after a
`sheet()` is on that sheet, up to the next `sheet()`. A view before the first sheet throws "a view goes on a
sheet — start one first".

## Sizes

Landscape, in millimetres:

| size | paper | | size | paper |
|---|---|---|---|---|
| `'A0'` | 1189 × 841 | | `'A'` | 279.4 × 215.9 |
| `'A1'` | 841 × 594 | | `'B'` | 431.8 × 279.4 |
| `'A2'` | 594 × 420 | | `'C'` | 558.8 × 431.8 |
| `'A3'` | 420 × 297 | | `'D'` | 863.6 × 558.8 |
| `'A4'` | 297 × 210 | | `'E'` | 1117.6 × 863.6 |

`{ width, height }`: two positive numbers of millimetres. It takes no
`orientation` (it is already one or the other).

## Defaults

- `orientation`: `'landscape'`.
- `standard`: `'asme'` for `'A'` to `'E'`, `'iso'` for everything else,
  `{ width, height }` included. `'ansi'` is read as `'asme'`.
- Name: "Sheet 1", "Sheet 2", … by its place in the drawing.

## The standard

`standard` fixes the projection of the sheet's projected views
([[api/view]]): `'iso'` is **first angle** (the view below the front view is
the top view), `'asme'` is **third angle** (it is the bottom view). It also
picks the margins, line widths and text height. These are FluidCAD's own
presets, not checked against the ISO or ASME texts: never tell the user a
sheet conforms to a standard.

| | `'iso'` | `'asme'` |
|---|---|---|
| margins to the border | 20 left, 10 others | 12.7 all round |
| wide / narrow lines | 0.5 / 0.25 mm | 0.6 / 0.3 mm |
| text height | 3.5 mm | 3 mm |

## Style: what the standard sets, and `style` overrides

The standard also sets how dimensions, centerlines and notes are drawn.
`style` states any of these values over the standard's; what is left out
stays the standard's. Lengths are millimetres of paper, whatever the scale
of a view.

```js
sheet('B', { standard: 'asme', style: {
  widths: { narrow: 0.2 },
  text: { height: 3.5 },
  dimension: { textHeight: 4, arrowLength: 4, decimalSeparator: ',' },
} });
```

| `style.` | `'iso'` | `'asme'` | |
|---|---|---|---|
| `widths.wide` / `widths.narrow` | 0.5 / 0.25 | 0.6 / 0.3 | line widths (0.7 / 0.35 on paper 841 mm long or more) |
| `text.font` / `text.height` | Liberation Sans / 3.5 | Liberation Sans / 3 | the title block's text |
| `dimension.textHeight` | 3.5 | 3 | a dimension's value, and a note's text |
| `dimension.arrowLength` / `arrowWidth` | 3 / 0.8 | 3.2 / 1.07 | an arrowhead, tip to base and across its base |
| `dimension.extensionGap` | 1 | 1.5 | the blank before an extension line |
| `dimension.extensionOvershoot` | 2 | 3 | an extension line's run past the dimension line |
| `dimension.textGap` | 1 | 1.5 | between the dimension line and its value |
| `dimension.offset` / `spacing` | 10 / 8 | 10 / 8 | the first unplaced dimension off its view's outline, and each further one off the one before |
| `dimension.text` | `'aligned'` | `'horizontal'` | the value along its line and above it, or upright in a break of the line |
| `dimension.decimalSeparator` | `','` | `'.'` | the mark before a value's decimals |
| `dimension.centerlineOvershoot` | 3 | 3 | a centerline's run past what it is the axis of, and a center mark's arms past their circle |
| `dimension.centerMarkSize` | 1.5 | 1.5 | half of each stroke of a center mark's cross |
| `dimension.leaderLanding` | 4 | 4 | the level stretch a leader ends in beside its text |
| `section.cuttingLine` | `'chain'` | `'phantom'` | a cutting line between its ends: `'chain'`, `'phantom'`, `'dashed'` or `'continuous'` |
| `section.cuttingWidth` | `'narrow'` | `'wide'` | which of the two widths it has |
| `section.endLength` | 6 | 0 | the wide unbroken stroke the cutting line starts and ends with; 0 for one width all along |
| `section.overshoot` | 8 | 8 | a cutting line's run past the outline of the view it cuts, when its statement gives no ends |
| `section.arrows` | `'toward'` | `'away'` | each arrow points at its end of the line, or starts there and points off it |
| `section.arrowShaft` | 9 | 10 | an arrow from tip to tail |
| `section.arrowLength` / `arrowWidth` | 4.5 / 1.5 | 5 / 1.7 | its head, tip to base and across its base |
| `section.letterHeight` | 5 | 5 | the letters at a cutting line and a detail's boundary, and the label under the view |
| `section.labelGap` | 5 | 5 | the blank between a view and the label under it, and between a detail's circle and its letter |
| `section.hatchAngle` / `hatchSpacing` | 45 / 3 | 45 / 3 | a cut face's hatch when `.hatch()` states none: degrees counter-clockwise, and millimetres between lines |
| `section.breakGap` | 6 | 6 | the blank a broken view leaves when `.break()` states no `gap` |
| `section.breakLine` | `'zigzag'` | `'zigzag'` | a break line with a jog in its middle, or `'straight'` |

These too are FluidCAD's presets, not checked against the standards' texts.
A key the style does not have, or a value it cannot use, is a `build-error`
on the sheet's row that lists the keys; the sheet is then drawn with its
standard's own style.

## Coordinates

Paper millimetres from the sheet's **bottom-left corner**, Y up. That is
what a view's `.at(x, y)` takes. A view with no `.at()` is centred inside the
border: on an A4 landscape `'iso'` sheet the border runs from x 20 to 287
and y 10 to 200.

## Border and title block

Every sheet has a border and a title block, 180 × 28 mm, in the border's
bottom-right corner. Keep views clear of it: on an A3 landscape `'iso'`
sheet it covers x 230 to 410, y 10 to 38. FluidCAD fills it in; no statement
edits it.

| cell | value |
|---|---|
| TITLE | the drawing's name |
| MATERIAL | the name of the material of the first part drawn on the sheet (`part(...).material(id)`); empty without one |
| MASS | that part's volume × its material's density, three figures, in g, kg or t; empty without a known density |
| SCALE | the scale of the sheet's first view (`1:1`, `2:1`) |
| DATE | the day it was rendered, `YYYY-MM-DD` |
| SHEET | `n / N` |
| symbol | first or third angle |

## Errors

A sheet its statement got wrong is a `build-error` on the sheet's row; the
sheet falls back to A3 landscape `'iso'` and its views are still drawn.

- `unknown sheet size "A7" — use 'A0' to 'A4', 'A' to 'E', or { width, height } in millimetres`
- `standard is 'iso' or 'asme', got "din"`
- `orientation is 'landscape' or 'portrait', got …`
- `a size given as { width, height } is already lying or standing — leave orientation out`
- `sheet(): a style's dimension has textHeight, arrowLength, … — not "textHight".` (the sheet keeps its size and standard, with the standard's style)
- `sheet(): a sheet's dimension arrowLength must be a positive number of millimetres, got -1.`
