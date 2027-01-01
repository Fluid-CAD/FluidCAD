---
id: api/section-view
title: sectionView(parent) — a section of a drawing view
summary: "Places a section view on a drawing sheet: the part cut along a line drawn on a parent view and seen square to the cut, hatched, with the cutting line, arrows and letters on the parent and a label (A–A) under it. .through(point).vertical()/.horizontal() or .through(a, b) is a full section; four or more points are a stepped (offset) line, .stepped() works the steps out from points the cut passes through, .half() cuts half, .unfolded() is the aligned section, .section(name) cuts where a section() of the part cuts. Points are [x, y] in the parent's plane or references of the parent view, so a cut through a hole follows the hole. Chain .flip(), .label(letter), .hatch({ angle, spacing } | false) and every view method. Dimensioned through the part's features like any view. Imported from fluidcad/drawing; not the model's section() of fluidcad/core."
tags: [api, drawing, view, section, section view, cutting line, hatch, offset section, stepped, half section, aligned section, unfolded]
symbols: [sectionView]
seeAlso: [api/view, api/detail-view, api/auxiliary-view, api/view-reference, api/drawing-dimension, api/sheet, api/section, concepts/drawings]
---

# sectionView

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after
the view it cuts. Not the model's `section()` ([[api/section]]), which
saves a cut plane in a part file.

```ts
sectionView(parent): SectionView             // parent: a view on the same sheet
  .through(...points)          // where it cuts: [x, y] in the parent's plane, or references of the parent
  .vertical()                  // a line through one point runs up the paper (default): seen from the right
  .horizontal()                // … runs across the paper: seen from above
  .flip(on = true)             // look the other way
  .stepped(on = true)          // offset section: the points are places the cut passes through
  .half(which = 'end')         // half section: 'end' | 'start' | false
  .unfolded(on = true)         // aligned section: every stretch of a bent line cuts, laid side by side
  .section(name)               // cut where a section('name', plane) of the part cuts
  .label(letter)               // default: the next free letter of the drawing (A, B, … no I, O, Q)
  .hatch({ angle, spacing })   // degrees CCW from paper X, paper mm between lines; .hatch(false): none
  // and a view's own: .at() .scale() .hiddenLines() .tangentEdges() .centerlines()
  //                   .aligned() .crop() .break() .name() .feature() .exposed() .edges() .faces()
```

The examples use the `mount` part of [[concepts/drawings]]: a base 90 long
(X) and 50 deep (Y), a pad 24 high, a Ø10 bore at (18, 0) named `'Bore'`,
two Ø6 holes at (72, ±15) named `'Holes'`.

```js
import { drawing, sheet, view, sectionView, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { mount } from './mount.part.js';

export const mountSections = drawing('Mount sections', () => {
  sheet('A3', { standard: 'iso' });
  const top = view(mount, 'top').at(110, 160);

  // Full section across the part, through the bore: one point, the line runs up the paper.
  const a = sectionView(top).through(top.feature('Bore').internalFaces());
  diameter(a.feature('Bore').internalFaces());                                   // Ø10
  dimension(a.feature('Body').sideFaces(face().onPlane('xy')),
            a.feature('Body').sideFaces(face().onPlane('xy', 24)));              // 24

  // Offset section: through the bore and one hole, the step worked out between them.
  const b = sectionView(top).through(top.feature('Bore').internalFaces(), top.feature('Holes').internalFaces(0)).stepped().horizontal().flip();
  diameter(b.feature('Holes').internalFaces(0));                                 // Ø6
});
```

## Where it cuts: .through(...points)

A point is `[x, y]` **in the parent's plane**: model lengths (the part's
unit) from where the part's origin is seen in the parent, X to the right
and Y up on the paper. Not paper millimetres: moving the parent or changing
its scale does not move the cut. Or it is a **reference of the parent
view** ([[api/view-reference]]), which stands for one point of what it
names: a circle's centre, the middle of a cylinder seen from the side, the
middle of an edge, a `.start()` / `.end()` / `.center()`. A cut written with
references follows the part. The reference must be made from the parent
(`top.feature(…)` for `sectionView(top)`).

| Written | Is |
|---|---|
| `.through(p)` or `.through(p).vertical()` | a full section along the line up the paper through `p`, seen from the right (looking left) |
| `.through(p).horizontal()` | along the line across the paper through `p`, seen from above (looking down) |
| `.through(a, b)` | along the line from `a` to `b`, seen to the left of it as it runs from `a` to `b`; the line is drawn between the two |
| `.through(a, b, c, d, …)` (4, 6, … points) | an **offset** section: the corners of a stepped line, stretches that cut and steps square to them in turn |
| `.through(p, q, …).stepped()` with `.vertical()` / `.horizontal()` | an offset section that passes through each point in turn and steps halfway between one and the next |
| `.through(a, b).half()` or `.through(p).half()` | a **half** section |
| `.through(a, b, c, …).unfolded()` (3 or more) | an **unfolded** (aligned) section |
| `.section('Name')` | a full section where the part's `section('Name', plane)` cuts |

The cut runs through the whole model whatever the length of the line.
`.flip()` turns the arrows round and keeps the other half of the model.
`.vertical()` / `.horizontal()` are for a line through one point, and for
`.stepped()`; with two points or corners they are the row's error.

```js
sectionView(top).through([-8, 0], [98, 0]);                            // along the part by two points: seen to the left of the line, here from below looking up
sectionView(top).through([-8, 0], [45, 0], [45, 15], [98, 15]);        // offset, its four corners given
sectionView(top).through([45, 0]).horizontal().half();                 // half: cut from (45, 0) to the line's end, the rest whole
sectionView(top).through([18, -33], [18, 0], [90, 20]).unfolded();     // across to the bore, then on through a hole
sectionView(top).section('Lengthwise');                                // section('Lengthwise', 'xz') in the part file
```

### Offset: corners, or .stepped()

Given four or more points with nothing else, the points are the line's own
corners: the cutting stretches parallel, the steps square to them, ending
on a stretch that cuts. Anything else is the error `the N points are no
stepped line`. With `.stepped()` the points are instead places the cut
passes through, usually references to the holes it is meant to show; the
line runs up (`.vertical()`, the default) or across (`.horizontal()`) the
paper and the corners are worked out, so they move with the holes. Give the
points in the order the line meets them. The steps are not drawn in the
section: the cut faces of the stretches meet with no line between them.

### Half: .half()

The cut runs from the line's middle (the point of a line through one
point; halfway between two) to its **end**, so a quarter of the part is
taken away and the other half of the view shows the outside, with a
centerline where the two meet. The end is where the line runs to: up the
paper for `.vertical()`, to the left for `.horizontal()`, the second of two
points. `.half('start')` cuts the other half. `.flip()` looks at the same
cut from the other side. If the half that cuts lies off the part the row
says `the cutting line does not pass through the model`: use the other
half.

### Unfolded: .unfolded()

What drafting practice calls an aligned section: every stretch of a line
with a bend cuts, each is seen square to itself, and the pictures are laid
side by side along the first stretch. The view is as wide as the stretches
are long together. It is named `unfolded` because `.aligned()` already says
whether a view is lined up with its parent. Three points or more.

### From the part: .section(name)

Cuts where a `section(name, plane)` statement of the part cuts: its plane,
moved by its offset, seen from the side the statement keeps. The statement
must be at the **top level of the part's body**, and its plane must be
**square to the parent view**: seen edge-on in it, as a line. Written with
none of `.through()`, `.vertical()`, `.horizontal()`, `.stepped()`,
`.half()`, `.unfolded()`.

## What is drawn

- **The section**: the part behind the cut, with the cut faces hatched. No
  hidden lines unless `.hiddenLines(true)`. Scale, tangent edges and
  centerlines are the parent's unless set.
- **On the parent**: the cutting line, an arrow and the section's letter at
  each end (a half section: at its cutting end).
- **Under the view**: `A–A`; on an `'asme'` sheet `SECTION A–A`. The label
  states the scale too when it is not the parent's: `A–A (2 : 1)`,
  `SECTION A–A  SCALE 2 : 1`.
- **Letters**: `.label('A')` states one. Without it the drawing hands out
  the next letter no section or detail has, in file order: A, B, C, …
  skipping I, O and Q. Sections and details share them.
- **Hatch**: 45° and 3 mm of paper unless `.hatch({ angle, spacing })` or
  the sheet's style (`section.hatchAngle`, `section.hatchSpacing`,
  [[api/sheet]]) says otherwise. The angle is on the paper, whichever way
  the section looks; the spacing does not scale with the view.

## Placement

The section is lined up with its parent across the cutting line, on the
side the sheet's projection puts a view seen that way: on an `'iso'`
(first angle) sheet where the arrows point, on an `'asme'` (third angle)
sheet behind them. It sits 20 mm from the parent's edge. `.at(x, y)` moves
it along that line only; `.aligned(false)` frees it, and `.at(x, y)` then
places it anywhere (where the part's origin lands, as for any view).

A section with no `.at()` takes the next free place along that line: a
second section of one parent that looks the same way lands beyond the
first. A cutting line through one point, or a `.stepped()` one, is
lengthened until its arrow and letter are clear of what is on the sheet;
one through two stated points is not. The label under the view sits below
the automatic dimension rows there.

## Dimensioning a section

A section is a view: `a.feature('Bore').internalFaces()` names the bore in
it, and `diameter()`, `dimension()`, `centerline()` and `note().leader()`
work as on any view ([[api/drawing-dimension]]). A through hole cut along
its axis is two outline lines: `diameter(a.feature('Bore').internalFaces())`
states its diameter, and a bore that stops short needs
`internalFaces(face().cylinder())` to leave its floor out.

References go through the **part's own features**. The faces the cut makes
are not features and cannot be named; a dimension to something the cut
took away is dangling: `… is not visible in this view. Hint: The cut took
it away, or the view does not draw it: dimension it in a view that shows
it.`

## Row errors

A section that cannot be built is a `build-error` on its own row; the rest
of the sheet renders.

- `sectionView(): nothing says where it cuts.`
- `sectionView(): the cutting line does not pass through the model.` (hint: move it with `.through(...)` to where the part is)
- `sectionView(): .through() takes one point or two, or the corners of a line with more, each [x, y] in the parent's plane or a reference`
- `sectionView(): two points already say which way the line runs — .vertical() is for a line through one point.`
- `sectionView(): the two points of the cutting line are the same point.`
- `sectionView(): the 5 points are no stepped line — its stretches cut and step in turn, the cutting ones parallel and the steps square to them, ending on one that cuts.`
- `sectionView(): .stepped() passes through the points in turn along a line that runs up the paper — these do not follow one another that way.`
- `sectionView(): .stepped(), .unfolded() and .half() are three kinds of section — a view is one of them.`
- `sectionView(): .unfolded() takes a line with a bend — three points or more.`
- `sectionView(): a half section is cut along a straight line — one point or two.`
- `sectionView(): the part 'Mount' has no section('A-A').` (hint lists the ones it has)
- `sectionView(): section('Middle') is not square to this view — its plane has to be seen edge-on, as a line, in the view it cuts.` (hint names the standard views it is square to)
- `sectionView(): .section('Middle') says where the cut is — .through(), .vertical(), .horizontal(), .stepped(), .unfolded() and .half() are for a cut the statement draws itself.`
- `sectionView(): a reference names geometry of the parent view — it was made from another view.`
- `sectionView(): a section view cannot be turned — turn the view it is made from.` (`.rotate()`); `… draws what its parent draws — set the configuration on the parent.` (`.configuration()`)
- `sectionView(): the argument is the view to cut` (thrown: the file's error)

## Limits

- A section of a section cuts the whole model again; the first cut is not
  kept.
- One hatch pattern for every body.
- A cutting line through two stated points is not lengthened: its letters
  stand at the ends given and can land on something placed there.
- An unfolded section can leave out, or draw twice, what lies in the wedge
  behind a corner of its line.
- No removed, revolved or broken-out sections, and no section of an
  assembly.
- In a DXF the hatch is plain `LINE`s on the layer `HATCH`, not a `HATCH`
  entity ([[concepts/drawings]]).
