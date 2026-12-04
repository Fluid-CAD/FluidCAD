---
id: concepts/curves-and-surfaces
title: Curves and surfaces
summary: Besides solids, a model holds surfaces (connected faces that enclose no volume, with an open rim) and curves (edges standing on their own, construction geometry like a sketch). Which tools leave each and what they take, what a tool does with the curves and surfaces it is given, the accessors of each result, and the tools that take solids only.
tags: [concept, curve, surface, architecture]
seeAlso: [api/intersection-curve, api/projected-curve, api/offset, api/bridge, api/curve, api/helix, api/extrude, api/thicken, api/fill, api/split, api/delete-face, api/edge-filter, api/face-filter, api/types/curve-result, api/types/surface-result, api/types/swept-surface]
---

# Curves and surfaces

A model holds three kinds of geometry: **solids**, **surfaces** and
**curves**. Each has its own tools; the tools that take faces and edges
read all three, and a surface becomes a solid again with `thicken`, or
with `fill` once its last opening is closed.

## Vocabulary

| Word | What it is | Selected with |
|---|---|---|
| **Solid** | Faces that enclose a volume. | `face()`, `edge()`; `.ofSolid()` keeps only a solid's |
| **Surface** | One or more connected faces that enclose no volume: a wall, a skin, a patch. Always a body of its own: it is never fused with a solid. | `face()`, `edge()`; `.ofSurface()` keeps only a surface's |
| **Curve** | One or more connected edges standing on their own, part of no solid or surface: construction geometry, like a sketch. | the object's `edges()`, or `edge()` |
| **Rim** (boundary edges) | The edges of a surface that bound one face only: its open edge. | `s.boundaryEdges()`, `edge().boundary()` |

There is no filter family of its own for surfaces: a surface's faces are
faces and its rim is edges. `shell()` is the tool that hollows a solid; it
makes no surface.

```fluid.js
import { sketch, circle, line, extrude, intersect, plane, origin } from "fluidcad/core";
import { coincident, diameter, fix } from "fluidcad/constraints";

sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const post = extrude(30);                                             // a solid

const ring = intersect(post.sideFaces(), plane("xy", 15));           // a curve: a circle round the post

const path = sketch("xy", () => {
  const l = line([40, -20], [40, 20]);
  fix(l.start(), [40, -20]);
  fix(l.end(), [40, 20]);
});
const fence = extrude(30, path).surface();                            // a surface: one face, its rim all round
```

## What each tool leaves

| Tool | Takes | Leaves |
|---|---|---|
| `intersect(first, second)` | faces of solids or surfaces; a `plane()` as the second | a curve where they meet |
| `project(source, target)` | curves (a sketch, a curve, edges), and the faces to throw them onto | a curve on the faces |
| `offset(d, edges, { on: faces })` | edges, and the faces they lie on | a curve beside the edges, on the faces |
| `bridge(from, to)` | two curve ends (`c.start()`, `e.endEdges(0).end()`) | a smooth curve between them |
| `curve(...parts)` | sketches, curves, edges | one curve object of them all |
| `helix(axis)` | an axis, a cylindrical or conical face, an edge | a helical curve |
| `extrude(…)`, `revolve(…)`, `sweep(…)`, `loft(…)` with `.surface()` | the profile's curves, open or closed: a sketch, a curve, edges | a surface |
| `offset(d, ...faces)` | faces of solids or surfaces | a surface `d` off the faces; `0` copies them |
| `fill(...boundary)` | one closed loop of edges and curves | a surface of one face, joined to the surfaces whose rim it runs along |
| `split(cut, surface)` | a surface (or some of its faces), and a plane, a sketched edge, a surface or a curve to cut with | the surfaces either side; `.keep('front' \| 'back')` keeps one: a trim |
| `deleteFace(faces).mode('open')` | faces of a solid or a surface | a surface of the faces left, with a rim where the faces were |
| `thicken(t, surface)` | a surface, or faces of a solid or a surface | a solid |

Inside a `sketch(…)` callback `intersect`, `project` and `offset` keep
their sketch meaning. `load()` of a STEP file brings its surfaces and
curves in beside its solids.

## What a tool does with what it is given

- **A curve is construction geometry.** A tool that uses one — a sweep
  along it, a fill bounded by it, a surface extruded from it, a curve
  projected or joined from it — hides it, and it stays readable: any later
  statement may take it again. Sketches behave the same. `bridge` only
  reads where its ends are: the curves they lie on stay on screen.
- **Faces and edges of bodies are read, not used up**, by the curve tools,
  by `offset` and by `.surface()`: the solids and surfaces stay in the
  model, and the highlight of a `select(…)` leaves the display.
- **`thicken`** uses a whole surface up: the solid takes its place
  (with `.remove()`, the surface becomes a void). Faces of a solid, or
  some faces of a surface, are left as they are.
- **`fill`** joins the surfaces whose rim its boundary runs along: they
  and the fill become one body, a surface while an opening is left and a
  solid once none is. `.new()` keeps the fill a surface of its own and the
  surfaces as they were. Edges of a solid, sketches and curves in the
  boundary are only read.
- **`deleteFace`** changes the body in place, as a fillet does: a solid
  opened with `.mode('open')` becomes a surface.
- **`split`** holds what it made: the surfaces either side, or with
  `.keep()` the side kept.

A variable that named a surface still names it after a tool used it up:
it reaches what the tool made of it — the solid `thicken` built, the body
`fill` joined it into, the surfaces `split` or `deleteFace` left.

```fluid.js
import { sketch, circle, extrude, fill, color, origin } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

const ring = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const tube = extrude(30, ring).surface();   // a surface with two rims
const cup = fill(tube.endEdges());          // joined to the tube: one surface, one rim left
const can = fill(cup.boundaryEdges());      // the last rim: the can is a solid

color("orange", tube);                      // tube reaches the solid: every face turns orange
```

## The accessors of each result

| Result | Accessors |
|---|---|
| A curve tool: `intersect`, `project`, `offset(…, { on })`, `bridge`, `curve`, `helix` | `edges()`, `start()`, `end()` |
| `.surface()` on `extrude`, `revolve`, `sweep`, `loft` | `faces()`, `boundaryEdges()`, `sideFaces()`, `startEdges()`, `endEdges()`, `sideEdges()` |
| `offset(d, ...faces)`, `fill(…)` | `faces()`, `boundaryEdges()` |
| `split(…)` | `front()`, `back()`, `faces()` |
| `deleteFace(…)` | `capFaces()` in mode `'cap'`, `boundaryEdges()` in mode `'open'` |
| `thicken(…)`, a solid | `startFaces()`, `endFaces()`, `sideFaces()`, `startEdges()`, `endEdges()`, `sideEdges()` |

Each takes indices or filters: `s.sideFaces(0)`,
`s.boundaryEdges(edge().line())`.

- A curve's `edges()` lists every edge in the order the curves run,
  curve after curve, and takes edge indices or edge filters. One curve of
  an object that holds several is named by a filter or by the indices of
  its edges: `ic.edges(edge().closed())`, `ic.edges(1, 2)`. `start()` and
  `end()` are the first curve's ends.
- `boundaryEdges()` is the rim the result has now: none for a fill that
  closed a solid. A fill's `faces()` is its own face, joined or not.
- A swept surface's `startEdges()` and `endEdges()` are the profile at the
  start and at the end; a full revolve or a sweep along a closed path has
  none.

```fluid.js
import { sketch, circle, line, extrude, intersect, fill, plane, origin } from "fluidcad/core";
import { coincident, diameter, fix } from "fluidcad/constraints";
import { edge } from "fluidcad/filters";

sketch("xy", () => {
  const c = circle([0, 0], 20);
  coincident(c.center(), origin());
  diameter(c, 20);
});
const post = extrude(30);
const path = sketch("xy", () => {
  const l = line([30, -20], [30, 20]);
  fix(l.start(), [30, -20]);
  fix(l.end(), [30, 20]);
});
const fence = extrude(30, path).surface();

// One object, two curves: the circle round the post and the line across the fence.
const cuts = intersect([post.sideFaces(), fence], plane("xy", 15));
const disc = fill(cuts.edges(edge().closed()));   // the circle alone
```

## Tools that take solids only

| Tool | Given a surface |
|---|---|
| `fuse`, `subtract`, `common` | A named operand that is a surface is an error: `fuse: operand 2 is a surface; fuse works on solids.` Without arguments they read the solids in scope and leave surfaces alone. |
| `fillet`, `chamfer`, `shell`, `draft` | A selection that holds an edge or a face of a surface is an error: `fillet: edge selection 1 holds a surface edge; fillet works on solids.` Add `.ofSolid()` to the filter. |
| `cut`, `rib`, `wrap` | No surface mode: `.surface()` is an error. |
| `deleteFace` in mode `'heal'` (the default) | `deleteFace: healing needs a solid.` Use `.mode('open')` or `.mode('cap')`. |
| STL, DXF and SVG export | Solids only, with a warning naming the surfaces left out. STEP writes surfaces too; curves are never exported. |

A solid that an extrude, a revolve or a boolean adds is never fused with a
surface. To combine a surface with solids, thicken it: `thicken(2, s)`
fuses with what it touches, `thicken(2, s).remove()` cuts. `translate`,
`rotate`, `mirror`, `copy`, `repeat`, `remove` and `select` take surfaces
and curves too, and `color` paints a surface as it paints a solid.

## An open profile in a solid feature

A solid is filled from the closed regions of its profile. An open profile
(a line, an arc, two lines meeting at a corner) in a solid `extrude`,
`revolve`, `sweep` or `loft` is a build error that points to `.surface()`:

```text
extrude: the profile is open, so it encloses nothing to fill.
Hint: Close the profile, use .thin(t) for a wall, or .surface() for a surface.
```

A curve object or a selection of edges as the profile, without
`.surface()`: `extrude: the source has no face to extrude.` (hint: `Give a
sketch or planar faces, or add .surface() to extrude its curves as a
surface.`). With `.surface()`, the calls that only shape or place a solid
are errors: `.add()`, `.remove()`, `.scope()` (a surface is always a
separate body), and `.thin()`, `.draft()`, `.drill()`, `.region()`.

## `offset(distance, faces)` changed

Outside a sketch, `offset(distance, faces)` now makes an offset surface;
it used to trace the faces' outline as edges to extrude, and that result is
now written in a sketch on the face, `offset(d, project(face).guide())`
(see [[api/offset]]).
