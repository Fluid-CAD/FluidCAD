---
id: api/drawing-dimension
title: "Drawing dimensions — dimension(a, b?), diameter(ref), radius(ref), angle(a, b)"
summary: "The dimensions of a *.drawing.js file, imported from fluidcad/drawing (not the sketch constraints of the same names in fluidcad/constraints). dimension() is linear: between two points, a point and a line, two parallel lines, or along one edge or across one cylinder seen from the side; .horizontal() / .vertical() / .aligned(). diameter() and radius() take a circular edge or a cylindrical face; angle() two straight lines, with .supplement(). All chain .labelAt(u, v), .precision(n), .prefix(text), .suffix(text), .name(label). Values are measured on the part through view references, so they follow it; a reference that names nothing leaves the row dangling."
tags: [api, drawing, dimension, diameter, radius, angle, linear dimension, annotation, labelAt, precision, dangling]
symbols: [dimension]
seeAlso: [api/view-reference, api/view, api/sheet, api/centerline, api/note, concepts/drawings, api/constraints]
---

# dimension, diameter, radius, angle (in a drawing file)

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after
the `view()` they measure. These are **not** the sketch constraints
`diameter`, `radius` and `angle` of `fluidcad/constraints`
([[api/constraints]]): a drawing file imports its own from
`fluidcad/drawing`, and never sets a size. A drawing dimension **reads** the
part; to change a size, edit the part file.

```ts
dimension(a, b?): DrawingDimension          // linear
  .horizontal()  .vertical()  .aligned()    // how two points are measured; default aligned
diameter(ref): RadialDimension              // ⌀ of a circle or a cylinder
radius(ref): RadialDimension                // R of a circle or an arc
angle(a, b): AngularDimension               // degrees between two straight lines
  .supplement()                             // the angle beside it: 180° minus it

// on all four:
  .labelAt(u, v)       // where the value goes, paper mm in the dimension's own frame
  .precision(decimals) // 0 to 8, every decimal written
  .prefix(text)        // before the value and its ⌀ or R
  .suffix(text)        // after the value
  .name(label)         // the row's name; default "Dimension 1", "Diameter 1", "Radius 1", "Angle 1"
```

`a`, `b` and `ref` are references to the part through a view:
`front.feature('Body').startFaces()`, `top.exposed('ramp')`,
`top.edges(edge().circle(10))`. **Read [[api/view-reference]] first**: it
says which form to prefer, what a reference is in each view, and how to
read a dangling row.

A complete file (`mount.part.js` is in [[concepts/drawings]]):

```js
// mount.drawing.js
import { drawing, sheet, view, projectedView, dimension, diameter, angle } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { mount } from './mount.part.js';

export const mountDrawing = drawing('Mount', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(mount, 'front').at(90, 200);
  const top = projectedView(front, 'below').at(0, 95);
  const side = projectedView(front, 'right').at(270, 0);

  // Front view: flat faces of Body seen edge-on are lines.
  const underside = front.feature('Body').sideFaces(face().onPlane('xy'));
  const step = front.feature('Body').sideFaces(face().onPlane('xy', 10));
  dimension(underside).name('Length');                                    // along one line: 90
  dimension(underside, step).name('Thickness');                           // two parallel lines: 10
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 24))).name('Height');   // 24
  angle(step, front.exposed('ramp')).supplement().name('Ramp');           // 45°; without .supplement() 135°

  // Top view: the holes are circles.
  const bore = top.feature('Bore').internalFaces();
  const hole = top.feature('Holes').internalFaces(0);
  diameter(bore).suffix(' H7').name('Bore');                              // Ø10 H7
  diameter(hole).prefix('2× ').name('Holes');                             // 2× Ø6
  dimension(bore.center(), hole.center()).horizontal().name('Hole position');   // 54
  dimension(hole.center(), top.feature('Holes').internalFaces(1).center()).vertical().name('Hole spacing');   // 30

  // Side view: the depth.
  dimension(side.feature('Body').startFaces(), side.feature('Body').endFaces()).name('Depth');      // 50
});
```

## dimension(a, b?)

Linear. What it measures follows from what the references are in the view:

| References | Measures |
|---|---|
| two points | the distance between them: `.aligned()` (default) along the line between them, `.horizontal()` across the paper, `.vertical()` up it |
| a point and a line, or two parallel lines | the distance square to the line |
| one straight edge, or one line | its length |
| one cylindrical face seen from the side | its diameter, across its two outline lines, stated with a ⌀ |

Both references are of **one view**, and that view is on the current sheet.
With a point and a line, `.horizontal()` / `.vertical()` are accepted only
when the line stands upright / lies level in the view.

```js
dimension(front.feature('Body').startEdges(4)).name('Ramp length');                  // one edge: 19,8
dimension(front.feature('Body').startEdges(4).start(), front.feature('Body').startEdges(4).end()).horizontal();   // 14
dimension(front.feature('Bore').internalFaces()).name('Bore from the side');        // Ø10
dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center()).horizontal();   // 18
```

## diameter(ref), radius(ref)

`ref` is a circular edge or a cylindrical face.

- In a view that looks **along its axis** it is a circle or an arc:
  `diameter()` draws a leader through the centre and states `Ø…`;
  `radius()` draws a leader to the arc and states `R…`.
- In a view that sees the cylinder **from the side**, `diameter()` is drawn
  between its two outline lines like a linear dimension. `radius()` is
  refused there.
- Do not add `.center()`: the reference must be the round thing, not a
  point of it.
- A reference that names several faces or edges counts the round ones when
  they are stretches of one circle (a counterbore's wall beside its flat
  floor).
- The value comes from the part's own curve or surface, not from the
  drawn circle.

```js
radius(plan.edges(edge().arc(10).nearest('y'))).labelAt(12, 12).name('Corner');   // R10: a fillet has no buckets, so a filter
diameter(plan.feature('Counterbore').internalFaces()).name('Counterbore');        // Ø22
```

## angle(a, b)

Each reference is a straight line of the view: a straight edge, a flat face
seen edge-on, or a cylinder seen from the side (its axis). The value is in
degrees. Of the sectors the two lines make, `angle()` measures the one that
holds both lines, from the corner towards the middle of each;
`.supplement()` measures the one beside it. A ramp that meets a floor at
135° is `angle(floor, ramp)` = 135° and `angle(floor, ramp).supplement()` =
45°. Read the value back from `get_scene_summary` (`text`) and add or drop
`.supplement()` when it is the other one you want.

## Placing the value: .labelAt(u, v)

Both numbers are millimetres of **paper**, in the dimension's own frame, so
the placement follows the geometry when the part changes or the view moves.

| Dimension | `u` | `v` |
|---|---|---|
| linear, and a diameter across a cylinder seen from the side | along the dimension line from its middle (to the right; up for an upright line) | how far the dimension line stands off what it measures; positive is above the span, or to its left |
| radius, and a diameter on its circle | across the sheet from the centre | up the sheet from the centre; the leader turns to pass through the value |
| angle | out along the bisector from the corner | to its side; the arc is drawn through the value |

**Leave `.labelAt()` out at first.** A dimension nobody placed stands
outside its view's outline, in rows (10 mm, then 8 mm apart in both
presets), clear of the other views, dimensions, notes, labels and letters.
On one side the shorter takes the row nearer the view, whatever order they
are written in. It is placed again in every render: it moves out when the
part grows and may move when a dimension is added beside it. `.labelAt()`
pins the value: it never moves, everything automatic keeps clear of it,
and nothing moves it off a part that has grown. Add it only where the
automatic place is not the one wanted, after reading the exported SVG.

## Stating the value

- The value is measured on the part in the part's unit and stated in the
  **drawing's unit**: the project's `"unit"` in `fluidcad.json`, `mm`
  without one. A part written in millimetres in an inch project is stated
  in inches (90 mm reads `3,543` on an `'iso'` sheet).
- Without `.precision()` a value has its unit's usual decimals at most and
  no zeros at its end (`10`, `19,8`). `.precision(2)` writes every decimal:
  `10,00`.
- The mark before the decimals is the sheet's style's: a comma on an
  `'iso'` sheet, a point on an `'asme'` one. Change it with the sheet's
  `style` ([[api/sheet]]), not in the text.
- `.prefix('2× ')` goes before the value and its Ø or R: `2× Ø6`.
  `.suffix(' H7')` goes after: `Ø10 H7`. One line of text each. There are
  no tolerance statements: a tolerance or a fit is written as a suffix.
- The diameter sign is ⌀ where the sheet's font has it; the shipped font
  writes `Ø`.

## Errors

A reference that names nothing, or the wrong kind of thing for the view, is
a **dangling** row: see the table in [[api/view-reference]]. A statement
written wrongly is an ordinary `build-error` on its row:

- `dimension(): both references are of one view — a dimension measures within the view it is drawn on.`
- `dimension(): the view is on another sheet — a dimension is written on the sheet of the view it measures.`
- `dimension(): .labelAt(u, v) takes two numbers of millimetres, in the dimension's own frame.`
- `dimension(): .precision() takes the number of decimals to state, 0 to 8.`
- `dimension(): a dimension goes on a sheet, with the view it measures — start one first, e.g. sheet('A3').` (thrown: the file's error)

Either way the rest of the sheet still renders.
