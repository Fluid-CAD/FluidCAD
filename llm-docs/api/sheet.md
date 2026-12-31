---
id: api/sheet
title: sheet(size, options?)
summary: Starts a sheet of a drawing — a paper size ('A0' to 'A4', 'A' to 'E', or { width, height } in mm), a standard ('iso' first angle, 'asme' third angle) and an orientation. The views written after it, up to the next sheet(), are on it; it comes with a border and a title block FluidCAD fills in. Only inside a drawing() body in a *.drawing.js file. Imported from fluidcad/drawing.
tags: [api, drawing, sheet, paper, first angle, third angle, title block, iso, asme]
symbols: [sheet]
seeAlso: [api/drawing, api/view, concepts/drawings]
---

# sheet

Imported from `fluidcad/drawing`. Written inside a `drawing()` body.

```ts
sheet(size, options?): Sheet
  // size:    'A0' | 'A1' | 'A2' | 'A3' | 'A4' | 'A' | 'B' | 'C' | 'D' | 'E' | { width, height }
  // options: { standard?: 'iso' | 'asme' | 'ansi', orientation?: 'landscape' | 'portrait' }
  .name(label)       // the sheet's name: the Sheets list, and export's `sheet`
```

```js
sheet('A3');                                  // A3 landscape, iso, first angle
sheet('A4', { orientation: 'portrait' });
sheet('B', { standard: 'asme' });             // 11 × 17 in, third angle
sheet({ width: 600, height: 300 });           // any paper, in millimetres
sheet('A4', { orientation: 'portrait' }).name('Details');
```

Every `view()` and `projectedView()` after a `sheet()` is on that sheet, up
to the next `sheet()`. A view before the first sheet throws "a view goes on a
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
