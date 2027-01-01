---
id: api/detail-view
title: detailView(parent) — an enlarged detail of a drawing view
summary: "Places a detail view on a drawing sheet: what a parent view draws inside a circle (.circle(center, radius)) or a rectangle (.rectangle(from, to)), drawn larger elsewhere on the sheet. The centre and corners are [x, y] in the parent's plane or references of the parent view; the radius is a model length. Twice the parent's scale unless .scale(paper, model) states one; .at(x, y) is where the boundary's middle lands. The parent shows the boundary with the detail's letter, the detail a label such as B (2 : 1). A detail of a section is hatched like it. Dimensions on it state the part's own sizes. Imported from fluidcad/drawing."
tags: [api, drawing, view, detail, detail view, enlarged view, scale]
symbols: [detailView]
seeAlso: [api/view, api/section-view, api/auxiliary-view, api/view-reference, api/drawing-dimension, concepts/drawings]
---

# detailView

Imported from `fluidcad/drawing`. Written inside a `drawing()` body, after
the view it takes the detail from.

```ts
detailView(parent): DetailView               // parent: any view on the same sheet, a section included
  .circle(center, radius)      // center: [x, y] in the parent's plane, or a reference; radius: a model length
  .rectangle(from, to)         // two opposite corners instead, each [x, y] or a reference
  .scale(paper, model)         // default: twice the parent's
  .at(x, y)                    // where the middle of the circle or rectangle lands, paper mm
  .label(letter)               // default: the next free letter of the drawing
  // and a view's own: .hiddenLines() .tangentEdges() .centerlines() .crop() .break()
  //                   .name() .feature() .exposed() .edges() .faces()
```

With the `mount` part of [[concepts/drawings]] and the section `a` of
[[api/section-view]]:

```js
const top = view(mount, 'top').at(110, 160);
const a = sectionView(top).through(top.feature('Bore').internalFaces());

// A circle of radius 14 about the bore as the section shows it, at 2:1.
const c = detailView(a).circle(a.feature('Bore').internalFaces(), 14).at(70, 245);
diameter(c.feature('Bore').internalFaces());          // Ø10: the part's size, whatever the scale

// A rectangle of the front view at 3:1.
const front = view(mount, 'front').at(290, 170);
const r = detailView(front).rectangle([30, 4], [60, 28]).scale(3, 1).at(330, 80);
dimension(r.feature('Body').sideFaces(face().onPlane('xy', 24)), r.feature('Body').sideFaces(face().onPlane('xy', 10)));   // 14
```

## What it shows

- `center`, `from` and `to` are `[x, y]` **in the parent's plane**: model
  lengths from where the part's origin is seen in the parent, X right and Y
  up on the paper. Or a reference of the parent view, which stands for one
  point of what it names, so the detail follows the part
  ([[api/view-reference]]). `radius` is a model length too: a radius of 14
  at 2:1 is a circle 56 mm across on the paper.
- The later of `.circle()` and `.rectangle()` counts.
- Nothing is projected again: the detail's curves are the parent's, cut at
  the boundary. Hidden lines, tangent edges and centerlines are the
  parent's unless set. A **detail of a section is hatched** like the
  section.
- Coordinates of a section are its own plane's, which is not the parent's
  parent's: check where the part lies in the section (its row's view in
  `get_scene_summary`, or the SVG) rather than guess, or use a reference.

## Scale, place, letter

- **Scale**: twice the parent's when not stated (2:1 of a parent at 1:1,
  1:1 of one at 1:2). `.scale(paper, model)` states one.
- **`.at(x, y)`** is where the **middle of the circle or rectangle** lands
  on the sheet, paper millimetres from the bottom-left corner. This differs
  from other views, where `.at()` places the part's origin. Never placed,
  the detail sits to the right of its parent, 20 mm from its edge, level
  with the boundary on the parent. A detail is lined up with nothing:
  `.aligned()` is refused.
- **On the parent**: the circle or rectangle, narrow, with the detail's
  letter up and to the right of it.
- **Round the detail**: its boundary, and under it a label that always
  states the scale: `B (2 : 1)`; on an `'asme'` sheet `DETAIL B  SCALE 2 : 1`.
- **Letters** are shared with sections ([[api/section-view]]): the next
  free one in file order unless `.label('B')`.

## Dimensioning a detail

A detail is a view: `c.feature('Bore')…` names the part's geometry in it,
and a dimension states the **part's** size, not the enlarged one. What lies
outside the boundary is not in the view: a reference to it is dangling (`…
is not visible in this view.`).

## Row errors

- `detailView(): nothing says what it shows.` (hint: write `.circle([x, y], radius)`)
- `detailView(): .circle(center, radius) takes the centre — [x, y] in the parent's plane, or a reference — and a positive radius, e.g. .circle([30, 12], 8).`
- `detailView(): .rectangle(from, to) takes two opposite corners, each [x, y] in the parent's plane or a reference, e.g. .rectangle([20, 0], [45, 14]).`
- `detailView(): the two corners of the rectangle are in one line.`
- `detailView(): the circle holds nothing of the parent view.` / `the rectangle holds nothing of the parent view.`
- `detailView(): a detail view is lined up with nothing — .at(x, y) places it anywhere.` (`.aligned()`)
- `detailView(): a reference names geometry of the parent view — it was made from another view.`
- `detailView(): the parent view did not build.`
- `detailView(): the argument is the view to take the detail from` (thrown: the file's error)

## Limits

- The letter on the parent and the label keep clear of what is on the
  sheet; the letter stands on the part, its hatch left out round it, only
  when no place beside the boundary is free.
- No detail boundary other than a circle or a rectangle, and no leader
  from the boundary to the detail.
