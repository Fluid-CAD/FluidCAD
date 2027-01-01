---
id: api/centerline
title: "centerline(a, b?) and centerMark(ref)"
summary: "Centerlines and center marks of a *.drawing.js file, imported from fluidcad/drawing. A view already draws a center mark on every whole cylinder it sees along its axis and a centerline along every one it sees from the side (view.centerlines(false) turns that off); centerline() and centerMark() add what that leaves out: a line of symmetry midway between two parallel lines, a line through two points, the centre of a fillet or an arc. They take view references and dangle like a dimension when a reference names nothing."
tags: [api, drawing, centerline, center mark, centre line, axis, symmetry, annotation]
symbols: [centerline, centerMark]
seeAlso: [api/view-reference, api/view, api/drawing-dimension, api/note, concepts/drawings]
---

# centerline, centerMark

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after
the view they are drawn on.

```ts
centerline(a, b?): Centerline      // a narrow chain line
centerMark(ref): Centerline        // a small cross at a circle's centre, with four arms past its rim
  .name(label)                     // the row's name; default "Centerline 1", "Center mark 1"
```

## What a view draws by itself

A view draws, with no statement:

- a **center mark** on every whole cylinder it sees along its axis (a hole,
  a boss);
- a **centerline** along every whole cylinder it sees from the side.

These are part of the view: they are not rows, and `.centerlines(false)` on
the view leaves them out ([[api/view]]). **Do not write a `centerMark()`
for a drilled hole or a `centerline()` for its axis**: the view has drawn
them. Write one only for what that leaves out.

## centerline(a, b?)

| References | Draws |
|---|---|
| one cylindrical face seen from the side | a line along its axis, past both its ends |
| two points | a line through them |
| two parallel lines | a line midway between them, over the stretch both cover |

```js
// The line the part is the same on either side of: midway between its two faces, seen edge-on in the top view.
centerline(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Symmetry');
// Through the centres of two holes.
centerline(top.feature('Holes').internalFaces(0).center(), top.feature('Holes').internalFaces(1).center());
// Along a bore's axis, in a view that sees it from the side and has its own centerlines turned off.
centerline(front.feature('Bore').internalFaces());
```

## centerMark(ref)

`ref` is a circular edge or a cylindrical face, in a view that looks along
its axis. Use it for an arc or a fillet, which the view does not mark by
itself. A `fillet()` has no buckets, so its arc is named with a filter:

```js
const corner = plan.edges(edge().arc(10).nearest('y'));
centerMark(corner).name('Corner centre');
radius(corner).name('Corner');
```

A dimension to the `.center()` of what is marked starts its extension line
where the mark's arm ends.

## Errors

References are read as a dimension's are ([[api/view-reference]]); one that
names nothing leaves the row dangling. The messages of its own:

- `… is a circle in this view: a centerline is drawn along a cylinder seen from the side.` Use `centerMark()`.
- `… is a cylinder seen from the side in this view: a center mark is drawn on a circle.` Use `centerline()`.
- `… and … are a point and a line in this view: a centerline runs through two points, or midway between two parallel lines.` Take a point of the line with `.center()`.
- `… and … are not parallel in this view: a centerline runs midway between two parallel lines.`

How far a line runs past what it is the axis of, and the size of a mark's
cross, are the sheet's `style.dimension.centerlineOvershoot` and
`centerMarkSize` ([[api/sheet]]).
