---
id: api/curve
title: curve(...parts)
summary: Joins several curves and edges — an edge of a body, a bridge, a sketch — into one curve object (a composite curve), so a run made of different pieces serves as one sweep path, loft guide or offset source, under one name. It copies the pieces and smooths nothing; the order of the parts sets where the curve starts.
tags: [api, 3d, curve, wire]
symbols: [curve]
seeAlso: [api/bridge, api/sweep, api/loft, api/offset, api/projected-curve, api/intersection-curve, api/helix, api/select, api/types/composite-curve, concepts/curves-and-surfaces]
---

# curve

Imported from `fluidcad/core`. Written outside a sketch (inside one, edges
that meet already form one curve).

```ts
curve(...parts: (Curve | Curve[])[]): ICompositeCurve
```

Some inputs take exactly one curve: a sweep path, a loft guide, the source
of an offset or a projected curve that should be treated as one run. A real
path is rarely one piece. `curve` joins the pieces, end to end, into one
curve object:

```fluid.js
import { sketch, line, circle, extrude, plane, select, bridge, curve, sweep, origin } from "fluidcad/core";
import { edge } from "fluidcad/filters";
import { coincident, distance, horizontal, vertical, fix, diameter } from "fluidcad/constraints";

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
const body = extrude(10);

// An edge of the model: the top edge along its front, (0, 0, 10) to (40, 0, 10).
const rim = select(edge().onPlane("xy", 10).onPlane("xz"));

// A sketch away from the body, at the same height.
const tail = sketch(plane("xy", 10), () => {
  const l = line([60, 10], [80, 10]);
  fix(l.start(), [60, 10]);
  fix(l.end(), [80, 10]);
  return { l };
});

// A bridge from the end of the edge to the start of the sketch's line.
const br = bridge(rim.end(), tail.geometries.l.start());

// The three pieces as one curve, walked from the rim's free end.
const path = curve(rim, br, tail);

// A profile where the path starts, swept along the whole run.
sketch("yz", () => {
  const c = circle([0, 10], 3);
  fix(c.center(), [0, 10]);
  diameter(c, 3);
});
sweep(path);
```

It also gives a run of edges **a name that stays put**: the run is selected
once and reused as `path`, where every tool would otherwise select it again
with the same filters.

## What it is not

- **It does not smooth anything.** Pieces that meet at a corner still meet
  at a corner. [[api/bridge]] makes smooth joins; a bridge is then one of
  the pieces.
- **It does not merge the pieces into one spline.** Each edge of the result
  is a copy of an edge given: a line stays a line, an arc an arc.
- **It does not use up solids.** An edge of a body leaves the body as it
  is, on screen and in the model. A sketch or a curve given as a part is
  hidden, as when any tool uses it, and stays readable by later statements.

It makes no new geometry at all: the result is a copy of the pieces, joined
end to end and given one name.

## The parts

| Argument | Accepts |
|---|---|
| `...parts` | Curves, any number, at least one: a sketch (its edges, construction geometry left out), a sketch statement (`sk.geometries.l`), a curve object (a helix, a bridge, an intersection, projected or offset curve, another `curve(…)`), a selection of edges (`select(edge()…)`, `body.endEdges()`, `c.edges(0)`). A list of those is the same as its items written out: `curve([a, b], c)` is `curve(a, b, c)`. |

A face selection, a solid or a surface is refused: the edges meant are
never all of them, so pick them.

## How the pieces join

- Pieces whose ends meet form **one curve**. Pieces that do not touch form
  **one curve per connected run**. Whether several runs are acceptable is
  for the tool that reads the object to say: a sweep path is not (the sweep
  refuses it), a list of guides is.
- Ends that **nearly meet** are joined, within the tolerance sketch
  profiles chain with (a thousandth of the longest edge).
- **An edge given twice counts once**, at its first mention: a sketch and
  one of its own lines, the same edge in two selections, a part given
  twice, a sketch line drawn over a body's edge and that edge.
- Pieces that **branch** are refused, naming the point: three or more ends
  at one point, a tail on a corner of a closed loop, an end on the middle
  of another piece (a tail touching a circle anywhere along it). Pieces
  that merely cross, away from their ends, are separate runs.

The tools that read a curve — a sweep path, a loft guide, an offset source,
a projected source — refuse a fork as well, each in its own words (`sweep
path branches at (x, y, z); a curve cannot fork.`). The two rules side by
side:

| Curves given | `curve(…)` | A tool reading a sketch or a selection whole |
|---|---|---|
| Three or more ends at one point: a T, a tail on a corner of a loop of several edges | refused | refused |
| An end on the middle of another curve | refused | two separate curves |
| An end on a closed curve (a circle, an ellipse), anywhere on it | refused | two separate curves: a closed curve is always a curve of its own |
| Two curves that cross away from their ends | two runs | two separate curves |

`curve` is the stricter one because its pieces are listed on purpose to be
one curve; a sketch given whole may hold several curves, and whether that
is acceptable is for the tool to say (a sweep path is not: `sweep path is
2 separate curves, not one connected curve`).

## Where the curve starts

The order of the parts sets the walk. An edge of a solid has a direction of
its own that nobody sees, so the order given leads:

1. **The first part sits at an end of the run** — one of its ends is free,
   the other meets the next piece. The curve starts at that free end,
   whichever way the part was drawn. So `curve(b, a)` starts with `b`, at
   the end of `b` that does not touch `a`.
2. **Where that leaves a choice, the first part's own direction decides.**
   Given alone, the curve runs as the part runs. In the middle of an open
   run, the curve goes the way the part does, from the open end before it.
   In a closed loop, the curve starts where the part starts and goes its
   way.
3. **A part of several edges** (a sketch, a curve object) counts as one
   piece, running from its first edge into the rest.
4. **Several runs** come in the order of the first part of each, each
   walked by the rules above.

The edges of the result are turned to run along the walk, so the result
reads the same whichever way its sources ran.

## Result

A curve object, like a `helix`: construction geometry, drawn as lines.

- `c.edges()` — every edge in walk order, run after run.
- `c.edges(0)`, `c.edges(edge().line())` — by index or by filter.
- `c.start()`, `c.end()` — where the (first) run starts and ends. They are
  curve ends: `bridge(c.end(), …)` leaves the curve the way it was heading.

The tool has no options and no chained methods of its own. The edges are
the result's own: removing a source afterwards, or changing the body an
edge was copied from, leaves the composite as it is, and
`fillet(1, c.edges(0))` does not reach the body.

Where a tool tells a side by the way its source runs — `offset(distance,
edges, { on })` goes to the left of the walk — the order of the parts is
what sets it. A composite of a body's rim edges is walked as given, not as
the rim rule of [[api/offset]] walks the body's own edges.

Give the curve a name before a statement that takes it through a chained
method: `const g = curve(a, b); loft(p1, p2).guides(g);`.

## Errors

| Situation | Message |
|---|---|
| No parts (thrown where the statement is written) | `curve: give at least one curve or edge.` |
| A part that is no scene object — a number, a string, a filter, a nested list (thrown where the statement is written) | `curve: piece 2 must be a curve — a sketch, a curve or a selection of edges; got 3.` |
| Inside a sketch (thrown where the statement is written) | `curve: is written outside a sketch; inside one, edges that meet already form one curve.` |
| A part is a face selection | `curve: piece 1 is a face selection; pick its edges.` Hint: `Select the edges round those faces, for example select(edge().boundaryOf(face()…)).` |
| A part is a solid or a surface | `curve: piece 2 is a solid; pick the edges to use.` (or `a surface`) Hint: `Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.` |
| A part holds no edge (an empty sketch, a point) | `curve: piece 3 has no edges to build a curve from.` Hint: `Pass a sketch, a curve or a selection of edges.` |
| The pieces branch | `curve: the pieces branch at (x, y, z); a curve cannot fork.` Hint: `Leave out one of the pieces that meet there, or give each branch a curve of its own.` |
| Two runs given to a tool that needs one curve | Not an error of the curve. The tool says it: `sweep path is 2 separate curves, not one connected curve; the nearest ends, (x, y, z) and (x, y, z), are 50 apart.` |

`piece N` counts the parts in the order written, lists flattened.

## Example: the order of the parts sets the side of an offset

```fluid.js
import { sketch, line, extrude, select, curve, offset, origin } from "fluidcad/core";
import { edge } from "fluidcad/filters";
import { coincident, distance, horizontal, vertical } from "fluidcad/constraints";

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
const body = extrude(10);

// Two top edges that meet at the corner (0, 0, 10).
const front = select(edge().onPlane("xy", 10).onPlane("xz"));
const left = select(edge().onPlane("xy", 10).onPlane("yz"));

// Walked from the far end of the left edge to the corner, then along the
// front: the top face is on the left of the walk.
const corner = curve(left, front);

// One curve, so one offset round the corner: 3 inside the two edges.
// curve(front, left) would be walked the other way, and need -3.
const inset = offset(3, corner, { on: body.endFaces() });
```

## Example: a curve as a part of another, and a bridge from its end

```fluid.js
import { sketch, line, bridge, curve } from "fluidcad/core";
import { fix } from "fluidcad/constraints";

// An L of two lines: as a part, the whole sketch is one piece.
const bend = sketch("xy", () => {
  const a = line([0, 0], [20, 0]);
  const b = line([20, 0], [20, 15]);
  fix(a.start(), [0, 0]);
  fix(a.end(), [20, 0]);
  fix(b.start(), [20, 0]);
  fix(b.end(), [20, 15]);
});
const beyond = sketch("xy", () => {
  const n = line([40, 30], [60, 30]);
  fix(n.start(), [40, 30]);
  fix(n.end(), [60, 30]);
  return { n };
});

// The L as one curve: it starts at (0, 0) and ends at (20, 15).
const run = curve(bend);

// run.end() is a curve end: the bridge leaves it going on upwards.
const br = bridge(run.end(), beyond.geometries.n.start());

// The run, the bridge and the line beyond as one curve of four edges.
const all = curve(run, br, beyond);
```
