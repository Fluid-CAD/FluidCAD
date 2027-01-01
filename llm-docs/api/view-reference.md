---
id: api/view-reference
title: "References — view.feature(name).bucket(), view.exposed(name), view.edges(filter), view.faces(filter)"
summary: "How a dimension, a centerline, a center mark or a note's leader names geometry of the part a view draws. view.feature('Name') answers the feature's own buckets (startFaces, endEdges, sideFaces, internalFaces, … with the indices and filters of a part file); view.exposed('name') reads an expose() of the part; view.edges(filter) and view.faces(filter) filter the whole part. .start(), .end(), .center() take one point. A reference is a name resolved at build time, so it follows the part; one that names nothing leaves its row dangling with a message that says why. Prefer a named feature's bucket, then an exposure, then a filter."
tags: [api, drawing, reference, dimension, feature, bucket, expose, dangling, filter, ViewReference]
symbols: [ViewReference]
seeAlso: [api/drawing-dimension, api/centerline, api/note, api/view, api/feature-buckets, api/expose, api/edge-filter, api/face-filter, concepts/drawings]
---

# References: naming the part's geometry from a drawing

Every annotation of a drawing ([[api/drawing-dimension]], [[api/centerline]],
[[api/note]]) points at geometry of a part through the **view** that shows it
([[api/view]]). What it takes is a `ViewReference`, made by one of four
methods of the view:

```ts
view.feature(name)                 // → ViewFeature: the feature's buckets
    .startFaces(...args)           //   each bucket → ViewReference
    .endFaces(...args)   .sideFaces(...args)   .capFaces(...args)   .internalFaces(...args)
    .startEdges(...args) .endEdges(...args)    .sideEdges(...args)  .capEdges(...args)
    .internalEdges(...args) .boundaryEdges(...args) .bendFaces(...args)
    .faces(...args)      .edges(...args)
                                   //   args: indices and face()/edge() filters, as in a part file
view.exposed(name)                 // → ViewReference: an expose('name', …) of the part
view.edges(...edgeFilters)         // → ViewReference: edges of the whole part, by filter
view.faces(...faceFilters)         // → ViewReference: faces of the whole part, by filter

reference.start()  .end()  .center()   // → ViewReference narrowed to one point
```

```js
import { drawing, sheet, view, projectedView, dimension, diameter } from 'fluidcad/drawing';
import { edge, face } from 'fluidcad/filters';
import { mount } from './mount.part.js';

export const mountDrawing = drawing('Mount', () => {
  sheet('A3');
  const front = view(mount, 'front').at(90, 200);
  const top = projectedView(front, 'below').at(0, 95);

  dimension(front.feature('Body').sideFaces(face().onPlane('xy')));          // a bucket, narrowed by a filter
  diameter(top.feature('Holes').internalFaces(0));                           // a bucket, narrowed by an index
  dimension(top.feature('Bore').internalFaces().center(),                    // two points
            top.feature('Holes').internalFaces(0).center()).horizontal();
  dimension(front.edges(edge().line().onPlane('yz')),                        // a filter over the whole part
            front.feature('Bore').internalFaces().center()).horizontal();
});
```

A reference is a **name, not geometry**. Nothing is looked up when the
statement runs; the annotation resolves it when it builds, against the part
as the view draws it (its configuration included). So:

- The drawing follows the part. Change a size in the part file and every
  dimension states the new value.
- Nothing is selected or consumed in the part: a reference only reads.
- A reference that names nothing when the annotation builds leaves that
  annotation's row **dangling**: a `build-error` on that row only, nothing
  drawn for it, the rest of the sheet rendered. See "Dangling rows" below.

## Which form to use

In this order:

1. **`view.feature('Name').<bucket>(…)`, with a name the part file gives
   the feature.** Write `.name('Body')` on the feature in the part file
   first. The name stays put when features are added or removed around it,
   and the app's timeline **Rename** of that feature rewrites the
   `feature('…')` strings of every drawing that references it.
2. **`view.exposed('name')`**, for geometry no bucket names by itself: add
   `expose('ramp', select(face()…))` to the part body ([[api/expose]]) and
   read it here. The part file owns the choice of geometry, and a rename of
   the exposure in the app is followed the same way.
3. **`view.edges(filter)` / `view.faces(filter)`**, for what is left, and
   for a part with no features (a STEP import). The least durable: the
   filter runs over the whole part, so a new feature that happens to match
   it changes what the reference names.

`name` in `feature(name)` is the feature's `.name()`. A feature with no
`.name()` is found by its numbered label in the part's timeline
(`'Extrude 1'`, `'Cut 1'`), which shifts when a feature of the same type is
added above it. Once a feature has a `.name()`, its numbered label no
longer finds it. Two rows with the same name are refused as ambiguous.

Not every feature has buckets. An extrude or a cut answers `startFaces`,
`endFaces`, `sideFaces`, `capFaces`, `internalFaces` and the matching edge
buckets ([[api/feature-buckets]]); a `fillet()` has none, so a rounded
corner is named with a filter: `top.edges(edge().arc(10).nearest('y'))`.

## What a reference is in its view

The rule is one: **a reference is what it looks like in the view.**
Everything it names is seen through the view; an annotation asks for a
point, a straight line or a circle.

| Everything the reference names, seen in the view, is… | It is |
|---|---|
| on one point | a point |
| on one straight line (a straight edge; a flat face seen edge-on; the end edges of a boss seen from the side) | a line |
| one cylindrical face seen from the side | its two outline lines (a diameter), or its axis (`angle()`, `centerline()`) |
| a circular edge or a cylindrical face seen along its axis | a circle (`diameter()`, `radius()`, `centerMark()`), and `.center()` is its centre |
| anything else (a face seen from the front, an edge seen as a curve, several edges not on one line) | nothing to dimension: narrow it with an index, a filter, or `.start()` / `.end()` / `.center()` |

So the same reference can be a line in the front view and a face seen from
the front in the top view. Write each dimension in the view where its
reference is a line, a point or a circle.

An `expose()` holds its faces as they were where it is written. Write it
after the features that cut into what it publishes: `exposed('bore')` of a
bore exposed before a counterbore cut into it dangles, in a view that sees
it from the side, as "not visible in this view".

The view must also **draw** the geometry: a reference to an edge behind the
part in a view with `.hiddenLines(false)` dangles as "not visible in this
view".

## Dangling rows

A dangling row has `status: "error"` and `dangling: true` in
`get_scene_summary`'s `drawing` block, and its `message` is the reason with
a `Hint:` line. `write_file` reports it as a `build-error` in
`objectErrors`. The messages, what each means, and the fix:

| Message | Means | Fix |
|---|---|---|
| `'Mount' has no feature 'Gone'.` | No feature has that `.name()` or numbered label: it was renamed by hand, or removed | Read the part file; write the name it has now |
| `feature('Body') is ambiguous: 2 rows of 'Mount' are called 'Body'.` | Two features share the name | Give each its own `.name()` in the part file |
| `feature('Body') has no nothing().` | The feature has no such bucket; the hint lists the ones it answers | Use a listed bucket, or `view.edges()` / `view.faces()` when it has none |
| `feature('Holes').internalFaces(7) names no geometry in 'Mount'.` / `edges(…) names no geometry in 'Mount'.` | The bucket is empty, the index is past its end, or the filter matches nothing | Fix the index or the filter |
| `'Mount' exposes no 'nope'.` | The part has no `expose()` of that name; the hint lists the ones it has | Add the `expose()` to the part, or fix the name |
| `… is not visible in this view.` | The view does not draw that geometry | Use a view that draws it, or turn `.hiddenLines()` on |
| `… is a face seen from the front in this view: a dimension is drawn to a point or a straight line.` | The reference is not a point or a line here | Narrow it, take `.center()`, or dimension it in another view |
| `feature('Bore').internalFaces() is 2 faces or edges that are not on one line in this view: a dimension is drawn to a point or a straight line.` | The bucket holds more than it did: a through bore that now stops short has a floor beside its cylinder | Narrow it to what is meant: `internalFaces(face().cylinder())` |
| `… and … are not parallel in this view: a linear dimension measures between parallel lines.` | Two lines at an angle | Take a point of one with `.start()`, `.end()` or `.center()`, or use `angle()` |
| `… and … are parallel in this view: there is no angle between them.` | `angle()` of two parallel lines | Use `dimension()` |
| `… is one point in this view: it takes a circular edge or a cylindrical face, seen along its axis.` | `diameter()`, `radius()` or `centerMark()` given a point or something not round | Name the circle itself, without `.center()` |
| `… is a cylinder seen from the side in this view: a radius is drawn to a circle or an arc.` | `radius()` or `centerMark()` in a view that sees the cylinder from the side | Use `diameter()` or `centerline()` there, or a view along the axis |
| `… is a circle in this view: a centerline is drawn along a cylinder seen from the side.` | `centerline(ref)` in a view along the axis | Use `centerMark()` |
| `dimension(): the two ends are level across the paper in this view: .horizontal() measures nothing between them.` | The chosen orientation measures zero | Use the other orientation, or none |
| `…: the view it is written about did not build.` | The view's own row has an error | Fix the view first |

A statement written wrongly is an ordinary row error, not a dangling one:
`dimension(): both references are of one view`, `the view is on another
sheet`, `.precision() takes the number of decimals to state, 0 to 8`.

## What a rename does and does not follow

- Renaming a feature (or an exposure) **from the part's timeline in the
  app** rewrites `feature('Old')` to `feature('New')` in the drawings that
  reference it. It follows a reference whose view can be traced to the part
  in the drawing file and whose name is a string literal; one it cannot
  follow (a view passed through a function, a computed name) is left as
  written and the app says how many were left.
- Editing the part **file** — which is what `write_file` does — follows
  nothing. After changing a feature's `.name()` in a part file, or deleting
  a feature, open every drawing of that part and fix its `feature('…')`
  strings, then check `get_scene_summary` for `dangling: true`.
