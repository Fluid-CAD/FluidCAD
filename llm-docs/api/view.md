---
id: api/view
title: view(part, orientation?) and projectedView(parent, side)
summary: "Places views of a part on the current sheet of a drawing. view() draws a part() definition from 'front', 'back', 'top', 'bottom', 'left', 'right', 'iso' or { direction, up }; projectedView() draws the same part from one side of a parent view, lined up beside it by the sheet's first or third angle. Chain .at(x, y) (where the part's origin lands, paper mm from the bottom-left), .scale(paper, model), .hiddenLines(bool), .tangentEdges(mode), .centerlines(bool), .rotate(deg), .configuration(name), .name(label), and on any view .crop({ center, radius } | { from, to }) to show part of it and .break({ from, to }) to draw a long part short. A view draws the centerlines and center marks of its part's cylinders by itself, and is how a dimension names the part's geometry: .feature(name), .exposed(name), .edges(filter), .faces(filter). Parts only, solids only. Imported from fluidcad/drawing."
tags: [api, drawing, view, projection, projected view, scale, hidden lines, tangent edges, first angle, third angle, crop, partial view, break, broken view]
symbols: [view, projectedView]
seeAlso: [api/drawing, api/sheet, api/section-view, api/detail-view, api/auxiliary-view, api/view-reference, api/drawing-dimension, api/centerline, concepts/drawings, api/part, api/configurations]
---

# view, projectedView

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after a
`sheet()`.

```ts
view(part, orientation = 'front'): DrawingView
projectedView(parent, side): DrawingView     // side: 'above' | 'below' | 'left' | 'right'
  .at(x, y)                    // where the part's origin lands on the sheet
  .scale(paper, model)         // .scale(1, 2) is 1:2; default 1:1
  .hiddenLines(show = true)    // hidden edges, dashed; default on
  .tangentEdges(mode)          // 'solid' (default) | 'phantom' | 'hidden'
  .centerlines(show = true)    // the view's own centerlines and center marks; default on
  .rotate(degrees)             // view() only: counter-clockwise on the paper
  .configuration(name)         // view() only: a row of the part's configurations()
  .aligned(on = true)          // projected, section and auxiliary views: false frees it from its parent's line
  .crop(shape, { boundary })   // any view: show only a circle { center, radius } or a rectangle { from, to }
  .break({ from, to, direction, gap })   // any view: leave a strip out and close the sides up
  .name(label)                 // the row's name; default "View 1", "Projected view 1"

// references for dimensions, centerlines and notes — these return a reference, not the view:
  .feature(name)               // a feature of the part: front.feature('Boss').endEdges()
  .exposed(name)               // an expose('name', …) of the part
  .edges(...filters)           // edges of the whole part, by edge() filter
  .faces(...filters)           // faces of the whole part, by face() filter
```

```js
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

## view(part, orientation)

- `part`: a `part()` **definition** ([[api/part]]), usually imported from
  its part file. Not an assembly, not a built shape, not another view.
- `orientation`: `'front'` (default), `'back'`, `'top'`, `'bottom'`,
  `'left'`, `'right'`, `'iso'`, a plane's axis name, or `{ direction, up }`.
  A plane's axis name is the view that looks at that plane: `'xy'` is
  `'top'`, `'-xy'` `'bottom'`, `'xz'` `'front'`, `'-xz'` `'back'`, `'yz'`
  `'right'`, `'-yz'` `'left'`. `direction` is the
  line of sight from the viewer into the part (`'front'` looks along
  `[0, 1, 0]`, `'iso'` along `[-1, 1, -1]` with Z up); `up` is the part
  direction drawn upright, default Z (Y for a view along Z).

```js
view(bracket, 'top').at(40, 140);
view(bracket, 'top').at(130, 130).rotate(30);
view(bracket, { direction: [-1, 2, -1], up: [0, 0, 1] }).at(215, 125).hiddenLines(false);
```

The view draws the part's **solids**, in the part's own unit. Surfaces are
left out, with a warning on the view's row.

## Placement: .at(x, y)

`.at(x, y)` is where the **part's origin**, as seen in this view, lands on
the sheet: paper millimetres from the bottom-left corner, Y up. Not the
middle of the view. So to lay a sheet out, work from the part's extents
about its origin in that view, times the scale: a part spanning X 0…60 and
Z 0…30, drawn `'front'` at 1:1 with `.at(120, 170)`, covers x 120…180 and
y 170…200.

Left out: a `view()` is centred inside the sheet's border; a
`projectedView()` sits 20 mm from its parent's edge.

## Scale: .scale(paper, model)

Paper first: `.scale(1, 2)` is 1:2 (half size), `.scale(2, 1)` is 2:1. Two
positive numbers. A ratio of true lengths: a part written in inches is
25.4 mm on the paper to the inch at 1:1. Default 1:1.

## Hidden lines and tangent edges

- `.hiddenLines(false)` leaves out the dashed edges behind the part. On by
  default.
- `.tangentEdges(mode)` sets how smooth joins between faces (a fillet's
  borders) are drawn: `'solid'` narrow unbroken lines (default), `'phantom'`
  narrow long-dash-two-short lines, `'hidden'` not drawn.

## Centerlines and center marks: .centerlines(bool)

A view draws, by itself, a center mark on every whole cylinder it sees
along its axis (a hole, a boss) and a centerline along every one it sees
from the side. They belong to the view: they are not rows and need no
statement. `.centerlines(false)` leaves them out; a projected view takes
its parent's setting unless it sets its own. `centerline()` and
`centerMark()` ([[api/centerline]]) add what the view leaves out: a line of
symmetry, the centre of a fillet.

## Naming the part's geometry

`.feature(name)`, `.exposed(name)`, `.edges(filter)` and `.faces(filter)`
name geometry of the part for a dimension, a centerline or a note's leader.
They read the part and change nothing in it. Keep the view in a variable to
use them:

```js
const front = view(mount, 'front').at(90, 200);
dimension(front.feature('Body').sideFaces(face().onPlane('xy')));   // the underside, seen edge-on: its length
```

[[api/view-reference]] has the forms, which to prefer and what a reference
is in each view; [[api/drawing-dimension]] the dimensions.

## projectedView(parent, side)

The same part, seen from one side of `parent`, placed on that `side` of it
and lined up with it. `parent` is a `view()` or another `projectedView()` on
the **same sheet**.

Which face it shows follows from the sheet's standard ([[api/sheet]]):

| parent `'front'`, side | `'iso'` sheet (first angle) | `'asme'` sheet (third angle) |
|---|---|---|
| `'below'` | top | bottom |
| `'above'` | bottom | top |
| `'right'` | left | right |
| `'left'` | right | left |

- It takes its parent's scale, hidden lines, tangent edges and centerlines
  unless it sets its own.
- `.at(x, y)` moves it along the line to its parent only: `x` counts for
  `'left'` / `'right'`, `y` for `'above'` / `'below'`; the other number is
  ignored.
- `.aligned(false)` frees it from that line: `.at(x, y)` then places it
  anywhere, both numbers counting, and it still shows the same face at its
  parent's scale — `projectedView(front, 'right').aligned(false).at(300, 60)`.
  Never placed, it sits where a lined up one would. `.aligned(true)`, or no
  call, lines it up again.
- `.rotate()` and `.configuration()` are refused on it: turn the parent, or
  set the configuration on the parent.

## Part of a view: .crop(shape, options)

Any view (`view()`, `projectedView()`, and the section, detail and
auxiliary views of [[api/section-view]], [[api/detail-view]],
[[api/auxiliary-view]]) can show only what lies inside a circle or a
rectangle:

```js
projectedView(front, 'below').crop({ center: [18, 0], radius: 20 }, { boundary: true });
projectedView(front, 'right').crop({ from: [-10, 0], to: [10, 30] });
```

- The shape is **in the view's own plane**: model lengths from where the
  part's origin is seen in that view, X right and Y up on the paper.
  `{ center: [x, y], radius }` or `{ from: [x, y], to: [x, y] }`, two
  opposite corners.
- The curves are cut where they cross it, and a section's hatch with them.
  The view's own center marks whose middle is outside go too.
- No boundary is drawn unless `{ boundary: true }`: a narrow unbroken line
  round what is kept.
- One crop per view: a second `.crop()` replaces the first.
- A reference to geometry the crop took away is dangling (`… is not visible
  in this view.`).

## A long part drawn short: .break(spec)

```js
// A shaft 300 long along X: the plain middle is left out, the length still reads 300.
const front = view(shaft, 'front').at(60, 230).break({ from: 60, to: 240 });
dimension(front.feature('Journal').startFaces(), front.feature('Journal').endFaces());   // 300
view(column, 'front').break({ from: 30, to: 200, direction: 'vertical', gap: 4 });
```

- `from`, `to`: the two sides of the strip left out, coordinates of the
  view's plane (model lengths from where the origin is seen).
  `direction: 'horizontal'` (default) leaves out what lies between two X
  coordinates, so the view gets shorter across the paper; `'vertical'`
  between two Y coordinates.
- `gap`: the blank between the two sides, millimetres of paper; the sheet's
  own (6, `section.breakGap` of its style) without it.
- A break line (narrow, with a jog; `section.breakLine: 'straight'` for a
  plain one) is drawn on either side of the blank.
- **A dimension across the break states the part's length**, not the
  shortened one. What lies in the strip is not in the view: a reference to
  it is dangling.
- Several breaks are several `.break()` calls; two along one direction may
  not overlap. A projected view does not take its parent's breaks: write
  them on each view.
- A centerline along the broken part (the view's own, or `centerline()`)
  runs across the blank.

## A configuration: .configuration(name)

Draws a row of the part's `configurations()` table ([[api/configurations]]).
`'Default'`, or leaving it out, is the part as its file writes it.

```js
view(bar, 'top').at(60, 150);
view(bar, 'top').at(60, 110).configuration('Long');
```

## Row errors and warnings

A view that cannot be built is a `build-error` on its own row; the other
views and sheets still render.

- `view(): the first argument is the part to draw — a part(...) definition … got a number`
- `view(): an assembly cannot be drawn yet — a view takes a part(...) definition`
- `view(): Unknown drawing view "sideways". Use 'front', 'back', 'top', 'bottom', 'left', 'right', 'iso', a plane's axis name such as 'xz', or { direction, up }.`
- `view(): 'Bracket' has no configuration 'Long' — it declares no configurations()`
- `view(): the part 'X' did not build — …`
- `view(): the part 'Skin' has only surfaces — a view draws solids` (hint: `thicken(t, s)`)
- `.scale(paper, model) takes two positive numbers`, `.at(x, y) takes two numbers`, `.rotate(degrees) takes a number`, `.centerlines() takes true or false`
- `view(): .feature() takes the feature's name, e.g. front.feature('Boss').endEdges().` (thrown: the file's error)
- `projectedView(): the side is 'above', 'below', 'left' or 'right', got "diagonal"`
- `view(): only a projected view is lined up with a parent — .aligned() is for projectedView()`
- `projectedView(): the parent view did not build` (fix the parent's row first)
- `projectedView(): the parent view is on another sheet`
- `projectedView(): the first argument is the parent view` (thrown: the file's error)
- `view(): .crop() takes a circle — { center: [x, y], radius } — or a rectangle — { from: [x, y], to: [x, y] } — in the view's plane, and optionally { boundary: true }.`
- `view(): the crop holds nothing of the view.` (hint: move it to where the part is drawn)
- `view(): .break() takes { from, to, direction, gap } — two different coordinates of the view's plane, 'horizontal' or 'vertical', and millimetres of paper — e.g. .break({ from: 40, to: 160 }).`
- `view(): two breaks along one direction overlap — the strip from 40 to 160 reaches into another.`

Warnings (the row is still `ok`): `The view reaches beyond the edge of its
sheet.` and `1 surface left out: a view draws solids.`
