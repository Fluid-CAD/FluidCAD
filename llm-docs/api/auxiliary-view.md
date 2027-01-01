---
id: api/auxiliary-view
title: auxiliaryView(parent, edge) — a view square to a slanted edge
summary: "Places an auxiliary view on a drawing sheet: the part seen square to a straight edge of a parent view, so a face the parent sees edge-on and at a slant is seen at its true size. The edge is one reference of the parent view to something straight in it (a straight edge, a flat face seen edge-on) or two points, each [x, y] in the parent's plane or a reference. The view is lined up with its parent square to the edge; .flip() looks from the other side; .crop() keeps the part it is for, since the whole part is drawn. Nothing is drawn on the parent for it. Imported from fluidcad/drawing."
tags: [api, drawing, view, auxiliary, auxiliary view, true size, slanted face]
symbols: [auxiliaryView]
seeAlso: [api/view, api/section-view, api/detail-view, api/view-reference, api/drawing-dimension, concepts/drawings]
---

# auxiliaryView

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after
its parent view.

```ts
auxiliaryView(parent, edge): AuxiliaryView   // edge: one reference of the parent to something straight in it
auxiliaryView(parent, a, b): AuxiliaryView   // or two points, each [x, y] in the parent's plane or a reference
  .flip(on = true)             // look from the other side; the view moves to the other side of its parent
  // and a view's own: .at() .scale() .hiddenLines() .tangentEdges() .centerlines()
  //                   .aligned() .crop() .break() .name() .feature() .exposed() .edges() .faces()
```

With the `mount` part of [[concepts/drawings]], whose ramp runs at 45° in
the front view and is published as `expose('ramp', …)`:

```js
const front = view(mount, 'front').at(290, 170);

// Folded about the ramp as the front view sees it (a flat face edge-on: a line), cropped to the ramp.
const ramp = auxiliaryView(front, front.exposed('ramp')).crop({ center: [16.5, -16.5], radius: 30 }, { boundary: true });
dimension(ramp.feature('Body').startFaces(), ramp.feature('Body').endFaces());   // 50: the ramp's true width

auxiliaryView(front, [50, 10], [36, 24]);        // the same edge by two points of the front view's plane
```

## The edge

- **One reference** of the parent view that is **a straight line there**: a
  straight edge, or a flat face the parent sees edge-on
  (`front.feature('Body').sideFaces(3)`, `front.exposed('ramp')`). It
  follows the part. The view looks at the part **from outside**: from the
  side of the edge away from the middle of the parent.
- **Two points**, each `[x, y]` in the parent's plane (model lengths from
  where the part's origin is seen, X right, Y up) or a reference. The view
  looks to the **left** of the line from the first to the second.
- `.flip()` looks from the other side, and the view moves to the other side
  of its parent.

## Placement and what it draws

The view is the parent's, folded about the edge, as a projected view is
folded about a side of the paper. It is lined up with its parent **square
to the edge**, on the side the sheet's projection puts a view seen that way
(first and third angle are opposite sides), 20 mm from the parent's edge.
`.at(x, y)` moves it along that line only; `.aligned(false)` frees it.
Scale, hidden lines, tangent edges and centerlines are the parent's unless
set.

The **whole part** is drawn, slanted on the paper. `.crop()` ([[api/view]])
keeps the part the view is for. The view's plane has its X across and its Y
up the **paper**, from where the part's origin is seen, so the crop's
coordinates are not along the slanted edge: read the view's extents from
the SVG, or place the crop in the app.

Nothing is drawn on the parent: no viewing arrow and no letter, and the
view has no label.

## Dimensioning

An auxiliary view is a view: its references name the part's features, and a
face seen from the front here can be measured across, which no standard
view of a slanted face can do.

## Row errors

- `auxiliaryView(): one point is no edge — give a reference to something straight in the parent, or two points.`
- `auxiliaryView(): … is one point in the parent view — an auxiliary view is folded about something straight there.` (also `… is a cylinder seen from the side in the parent view …`)
- `auxiliaryView(): the two points of the edge are the same point.`
- `auxiliaryView(): a reference names geometry of the parent view — it was made from another view.`
- `auxiliaryView(): an auxiliary view cannot be turned — turn the view it is made from.` (`.rotate()`)
- `auxiliaryView(): the first argument is the parent view`; `after the parent view comes the edge to fold about` (thrown: the file's error)
- A reference that names nothing gives its own message ([[api/view-reference]]).
