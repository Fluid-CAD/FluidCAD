---
id: api/fill
title: fill(...boundary)
summary: A surface of one face inside a closed loop of edges and curves — a cap on an opening of a surface, a patch between curves no extrude, revolve, sweep or loft describes, a flat face inside a closed sketch. Meets the faces beside it in position (default), tangent or curvature with .continuity(), chooses them with .adjacent(), and passes through points and curves given to .guides(). Along the rim of a surface it is joined to that surface — one surface while openings remain, a solid once none is left; .new() keeps it a surface of its own.
tags: [api, 3d, surface, patch, cap]
symbols: [fill]
seeAlso: [api/bridge, api/curve, api/thicken, api/offset, api/extrude, api/loft, api/select, api/edge-filter, api/types/fill, concepts/curves-and-surfaces]
---

# fill

Imported from `fluidcad/core`. Written outside a sketch.

```ts
fill(...boundary): IFill
  .continuity('g0' | 'g1' | 'g2')    // how it meets the faces beside it; default 'g0'
  .adjacent(...faces)                // the faces to be continuous with
  .guides(...guides)                 // points and curves it must pass through
  .new()                             // a surface of its own, not joined to the surface whose rim it fills
```

Three typical uses:

- **Close an opening** of a surface — the end of a tube, the gap
  `deleteFace(…).mode('open')` leaves: give the opening's rim. The fill is joined to the surface, and closes it into a
  solid once no opening is left.
- **A patch between curves** that no extrude, revolve, sweep or loft
  describes: three sides, five sides, a wavy outline.
- **A flat face inside a closed sketch**, as a surface.

```fluid.js
import { sketch, circle, extrude, fill, origin } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

const ring = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const tube = extrude(30, ring).surface();   // an open tube

const cup = fill(tube.endEdges());          // a disc on its top rim, joined to the tube: a cup
const can = fill(cup.boundaryEdges());      // the bottom rim, the last opening: the can is a solid
```

## The boundary

| Argument | Accepts |
|---|---|
| `...boundary` | Curves forming **one closed loop**: selections of edges of solids or surfaces (`s.endEdges()`, `select(edge()…)`), curve objects (a `bridge`, a `curve`, a projected or intersection curve), sketches, and single lines, arcs or splines of a sketch named through its return value (`sk.geometries.l1`). One or more, in any order; a list is taken too: `fill([a, b], c)`. |

- The pieces must join end to end and close. Ends that nearly meet are
  joined; an edge given twice counts once.
- A loop is easiest to give with a filter that has no indices:
  `select(edge().boundary().farthest("z").withChain())` is the rim loop at
  the top of a surface, `s.boundaryEdges(edge().at(0).withChain())` the rim
  loop that holds rim edge 0.
- A missing side is usually a `bridge()` between two ends, or a line in a
  sketch.
- A side that is one line of a larger sketch is given on its own: return
  it from the sketch and name it, `fill(body.endEdges(0), sk.geometries.l1,
  sk.geometries.l2)`. The other curves of that sketch take no part.
- A boundary with a hole in it (an inner loop) is not supported.

A loop that **lies in a plane**, with no face to match and no guide, is
filled with that plane exactly. Any other loop is filled with a surface
fitted to it.

## Continuity (chained methods, in any order)

| Method | Meaning |
|---|---|
| `.continuity('g0')` | The default: the fill meets its boundary, and creases against the faces beside it. |
| `.continuity('g1')` | Tangent: the fill leaves each matched edge in the plane of the face beside it. |
| `.continuity('g2')` | Curvature too: the fill bends as that face bends where they meet. |
| `.adjacent(...faces)` | The faces to be continuous with: face selections, or a surface or a solid for all of its faces. |

One level holds for every boundary edge that is **matched** to a face;
`.adjacent()` chooses which edges are:

| Boundary edge | No `.adjacent()` | With `.adjacent(faces)` |
|---|---|---|
| A rim edge of a surface (one face beside it) | matched to that face | matched if that face is listed, else position only |
| An edge of a solid (two faces beside it) | position only, with a warning naming the edge | matched to the listed one of the two; both listed is an error |
| A free curve (a sketch, a curve object) | position only | position only |

So for the rim of a surface `.continuity('g1')` is enough; for an edge of
a solid, list the face to continue:

```fluid.js
import { sketch, line, circle, extrude, cut, select, plane, fill, origin } from "fluidcad/core";
import { coincident, distance, horizontal, vertical, fix, diameter } from "fluidcad/constraints";
import { edge, face } from "fluidcad/filters";

sketch("xy", () => {
  const b = line([0, 0], [40, 0]);
  const r = line([40, 0], [40, 20]);
  const t = line([40, 20], [0, 20]);
  const l = line([0, 20], [0, 0]);
  coincident(b.start(), origin());
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  distance(b.start(), b.end(), 40);
  distance(r.start(), r.end(), 20);
});
extrude(10);
sketch(plane("xy", 10), () => {
  const c = circle([20, 10], 10);
  fix(c.center(), [20, 10]);
  diameter(c, 10);
});
cut();

// The hole's top rim lies between the top face and the hole's wall.
// Declare the selections before the fill: a select() written inside a
// chained call runs after its statement and is refused.
const rim = select(edge().circle().onPlane("xy", 10));
const top = select(face().onPlane("xy", 10));

// A patch over the hole that continues the top face.
const patch = fill(rim).continuity("g1").adjacent(top);
```

`.adjacent()` has no effect with position continuity (a warning says so).
A different level on different edges of one fill is not available.

**What the surface can reach.**

- **A wall square to the opening** — the end of a tube, a hole's rim with
  the hole's wall listed: a tangent fill is a dome that rises out of the
  wall, about half as high as the opening is wide (close to a hemisphere
  on a round tube).
- **A wall that leans** less than about 75° out of the opening's plane — a
  hole in a curved surface, the narrow end of a cone: tangent is met
  closely, and so is the curvature of a cone's wall; on a wall curved both
  ways (a hole in a ball) curvature can come out missed, with a warning.
- **A gap between two walls**: tangent is met across a quarter of a pipe;
  curvature across a sixth of a turn, and across a quarter the fill comes
  out tangent only, with a warning.
- With `'g2'` on a wall square to the opening the curvature is met and
  the tangent comes out about 0.7° off, with a warning.
- **Corners.** Where two faces to continue meet at an angle at a corner
  of the boundary, no surface is tangent to both: the end of a square
  tube, or the opened top of a box, held tangent to its four walls is
  refused before any fit, naming the corner. Round the corner first (a
  fillet on the edge between the walls), or use position continuity. A
  half pipe's end closed by a straight line has one face to continue, not
  two: it rises with the wall and still creases at the two corners, with a
  warning.

A fill that builds is never refused for missing its continuity: read the
warnings.

## Guides

| Method | Meaning |
|---|---|
| `.guides(...guides)` | Points and curves the fill must pass through, inside its boundary: vertices (`e.endEdges(0).start()`), sketch points (`sk.geometries.p`), sketches, curves, selections of edges. |

```fluid.js
import { sketch, line, point, plane, fill, origin } from "fluidcad/core";
import { coincident, distance, horizontal, vertical, fix } from "fluidcad/constraints";

const outline = sketch("xy", () => {
  const b = line([0, 0], [40, 0]);
  const r = line([40, 0], [40, 20]);
  const t = line([40, 20], [0, 20]);
  const l = line([0, 20], [0, 0]);
  coincident(b.start(), origin());
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  distance(b.start(), b.end(), 40);
  distance(r.start(), r.end(), 20);
});
const marks = sketch(plane("xy", 6), () => {
  const p = point([20, 10]);
  fix(p, [20, 10]);
  return { p };
});

// Without the guide this is a flat rectangle; with it, a dome 6 high.
const dome = fill(outline).guides(marks.geometries.p);
```

A guide curve is met closely along its middle and a little less closely
at its two free ends. A guide the surface cannot reach — a point beside
the loop, not over it — is told as a warning. Guides that fight each other
or a tangent boundary (two points over one spot, a point just off a wall
the fill is tangent to) are refused: see Errors.

## A patch tangent to the surfaces beside it

```fluid.js
import { sketch, line, arc, extrude, plane, fill } from "fluidcad/core";
import { fix } from "fluidcad/constraints";

// A quarter of a pipe of radius 10 with a gap in it: one wall up to
// z = 30, one from z = 40.
const quarter = (on) => sketch(on, () => {
  const a = arc([10, 0], [0, 10], [0, 0]);
  fix(a.start(), [10, 0]);
  fix(a.end(), [0, 10]);
  fix(a.center(), [0, 0]);
});
const low = extrude(30, quarter("xy")).surface();
const high = extrude(30, quarter(plane("xy", 40))).surface();

// The two straight sides of the gap.
const side = (on) => sketch(on, () => {
  const l = line([10, 30], [10, 40]);
  fix(l.start(), [10, 30]);
  fix(l.end(), [10, 40]);
});
const sideX = side("xz");
const sideY = side("yz");

// The rims of the two walls are matched to the walls: the patch flows out
// of both, and joins them into one surface from z = 0 to 70. The two
// sketch lines are free curves, met in position.
const patch = fill(low.endEdges(), sideX, high.startEdges(), sideY).continuity("g1");
```

## Joined to the surface whose rim it fills

Where the boundary runs along the **rim** of a surface — the opening
`deleteFace(…).mode('open')` leaves, the end of a tube, the edge of a
wall — the fill is sewn into that surface along the rim: the two become
**one body**, still a surface while it has an opening, a **solid** once
none is left.

| Boundary edge | Joins |
|---|---|
| A rim edge of a surface (one face beside it) | that surface |
| An edge between two faces of a surface | nothing |
| An edge of a solid | nothing: the fill is never fused with a solid |
| A free curve (a sketch, a curve object) | nothing |

- Every surface with at least one rim edge in the boundary is joined:
  the two halves of a tube's end, the two walls either side of a gap.
  Rims of the joined surfaces that meet are sewn together too.
- Nothing to join (a sketch, edges of a solid, free curves) leaves the
  fill a surface of its own, with no warning.
- Each joined surface leaves the statement that made it: the fill holds
  the body, and a variable naming the surface reaches it there
  (`color("red", opened)` after the fill colours the whole solid). Colours
  painted on the surface stay on its faces.
- `.new()` keeps the fill a surface of its own, the surfaces round it as
  they were: for a lid to [[api/thicken]] with the walls into one thin-walled solid.

```fluid.js
import { sketch, line, extrude, deleteFace, fill, origin } from "fluidcad/core";
import { coincident, distance, horizontal, vertical } from "fluidcad/constraints";

const box = extrude(10, sketch("xy", () => {
  const b = line([0, 0], [40, 0]);
  const r = line([40, 0], [40, 20]);
  const t = line([40, 20], [0, 20]);
  const l = line([0, 20], [0, 0]);
  coincident(b.start(), origin());
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  distance(b.start(), b.end(), 40);
  distance(r.start(), r.end(), 20);
}));
const opened = deleteFace(box.endFaces()).mode("open");   // five faces, a surface
const closed = fill(opened.boundaryEdges());              // the top again: one solid of 8000
```

## Result

What the fill holds: its face alone when nothing is joined, else the
body it was sewn into — a surface, or a solid where no rim is left.

- `fl.faces()` — the fill's own face, in either case.
- `fl.boundaryEdges()` — the rim the result still has: the loop it fills
  when it stands apart, the openings left when joined, none for a solid.

Which way its normal points: where the boundary runs along the rim of a
surface, the fill faces as the faces beside it do, as the faces of one
surface would — the lid on an opened box faces up and out, as the box's top
did, whichever order the rim's edges are given in (`e.endEdges()` or
`s.boundaryEdges()`). Elsewhere (a sketch, free curves, edges between two
faces of a solid) it follows the boundary's walk. For `thicken(t, fl)` of
a fill standing apart the preview shows the side, and a negative thickness
or `.symmetric()` gives the other or both.

Apart from the surfaces it joins, the boundary and the guides are **read,
not used up**: a sketch or a curve is hidden and stays readable, an edge
of a solid leaves the solid as it is, and the highlight of a `select(…)`
leaves the display. Of a sketch given edge by edge (`sk.geometries.l1`),
only the edges named are hidden: the rest of the sketch stays on screen.

```fluid.js
import { sketch, circle, extrude, fill, thicken, origin } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

const ring = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const lid = fill(ring);            // a flat disc inside the closed sketch
const plate = thicken(3, lid).new();   // a solid 3 thick
```

## Warnings

A fill that builds can still have something to tell. The statement's row
is marked, and the texts are:

| Situation | Warning |
|---|---|
| An edge of a solid left at position (tangent or curvature asked, neither or no face of it listed) | `fill: edge 2 lies between two faces and was matched by position only; list one of them in .adjacent().` The number is the edge's place in the boundary's walk, from 1. |
| `.adjacent()` with position continuity | `fill: .adjacent() has no effect with position continuity.` |
| A face listed in `.adjacent()` lies beside no edge of the boundary (each face of a selection counts; a surface or a solid given whole counts once, when none of its faces does) | `fill: a face in .adjacent() is not beside the boundary.` / `fill: 4 faces in .adjacent() are not beside the boundary.` |
| The surface misses its boundary by more than the build tolerance | `fill: the surface is up to 0.047 away from its boundary.` |
| The surface misses a guide | `fill: the surface passes up to 80 from its guides.` |
| The tangent was not reached | `fill: the surface is up to 90° off tangent to its adjacent faces.` |
| The curvature was not reached | `fill: the surface does not match the curvature of its adjacent faces.` |

## Errors

| Situation | Message |
|---|---|
| The boundary is open | `fill: the boundary is not closed: it has open ends at (0, 0, 0) and (0, 10, 0).` Hint: `Add the missing side, or bridge the gap.` |
| The boundary is several loops | `fill: the boundary is 2 separate loops; a fill takes one.` Hint: `Give the edges of one loop.` |
| The boundary branches | `fill: the boundary branches at (20, 10, 0); a curve cannot fork.` Hint: `Remove one of the curves that meet there, or use each branch on its own.` |
| A curve lies on another piece of the boundary (a sketch line drawn on a solid's edge that is given too) | `fill: two boundary pieces overlap at (20, 0, 0).` Hint: `Leave one of them out: an edge and a curve lying on it are one side of the boundary.` |
| A piece is a solid, a surface or a face selection | `fill: piece 1 is a solid; pick the edges to use.` / `fill: piece 1 is a face selection; pick its edges.` |
| Tangent or curvature asked where two faces to continue meet at an angle at a corner of the boundary (the end of a square tube, the opened top of a box) | `fill: the faces beside the boundary meet at an angle at (0, 0, 10): one surface cannot be tangent to both.` Hint: `Use position continuity, leave one of them out of .adjacent(), or round the corner first (a fillet on the edge between the two faces).` |
| Both faces beside an edge are in `.adjacent()` | `fill: both faces beside edge 1 are in .adjacent(); list the one to be continuous with.` Hint: `An edge of a solid lies between two faces: the fill can continue only one of them.` |
| The sewing leaves the fill apart from a surface whose rim it runs along | `fill: the surface could not be joined to the surface from line 4 along its rim.` Hint: `Use .new() to keep the fill a surface of its own.` |
| The joined body is not sound | `fill validation failed: …`, or for a solid `fill: the kernel could not make a solid from the closed surface.` and the other refusals of a closed surface made a solid |
| No surface fits, or the fitted one is not sound | `fill: could not fit a surface to this boundary (the kernel found no surface).` — the detail in brackets says what went wrong, with the distance from the boundary the fit reached when there is one. Hint: `Try position continuity, fewer guides, or split the boundary into simpler patches.` |
| A guide is a solid, a surface or a face selection | `fill: guide 1 is a solid; pick the edges to use.` |
| A guide point taken on a selection that matches nothing | `fill: guide 1 names no point.` Hint: `Check what the point is taken on: a selection that matches nothing has no start or end.` |
| `.continuity(…)` outside its set (thrown where the statement is written) | `fill: .continuity() takes 'g0', 'g1' or 'g2'.` |
| `.adjacent(…)` or `.guides(…)` given something that is no object | `fill: .adjacent() takes faces: a face selection, or a surface or a solid for all of its faces.` / `fill: .guides() takes points and curves: a vertex, a sketch, a curve or a selection of edges.` |
| No boundary, or a piece that is no object | `fill: give the boundary to fill: the edges of one closed loop.` / `fill: piece 2 of the boundary must be a curve — a sketch, a curve or a selection of edges; got 3.` |
| Inside a sketch | `fill: is written outside a sketch; it fills a closed loop of edges with a surface.` |
| A `select(…)` written inside `.adjacent(…)` or `.guides(…)` | Refused as for every chained call: declare the selection before the statement. |
