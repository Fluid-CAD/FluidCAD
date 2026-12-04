---
id: api/revolve
title: revolve(axis, angle?)
summary: Sweeps the last sketch around an axis. Full 360 by default; supply an angle for partial revolutions. The sketch plane must contain the axis. With .surface() it turns the profile's curves without filling them and leaves a surface, so an open profile works.
tags: [api, 3d, solid, surface]
symbols: [revolve]
seeAlso: [api/sketch, api/sweep, api/extrude, api/curve, api/types/revolve, api/types/swept-surface, concepts/curves-and-surfaces]
---

# revolve

Imported from `fluidcad/core`.

```ts
revolve(axis: AxisLike | Connector, target?: SceneObject)    // full 360
revolve(axis: AxisLike | Connector, angle: number, target?) // partial revolution
revolve(axis, ...profiles)                                   // several profiles, with .surface()
revolve(axis, angle, ...profiles)
```

Returns `Revolve` (extends `BooleanOperation`). Chain: `.symmetric()`,
`.thin()`, `.region()`, `.surface()`, plus the standard boolean scope
methods. `.region(name)` selects a region the sketch declares with
`region()` — see [[api/region]] and [[api/extrude]].

The **sketch plane must contain the axis**: to revolve around `"z"`,
sketch on `"xz"` or `"yz"`. A connector stands for its Z axis through its
origin (see [[api/axis]]). A negative angle turns the other way;
`.symmetric()` turns half the angle each way of the sketch plane.

A solid is filled from the sketch's closed regions. A profile that has
curves and encloses nothing is refused (`revolve: the profile is open, so
it encloses nothing to fill.`): close it, use `.thin(t)` for a wall, or
`.surface()` for a surface. A closed region with a stray open line beside
it still revolves the region. A solid is revolved from a sketch only: a
curve or edges given as the target are refused unless `.surface()` is
chained.

## Example

```fluid.js
import { line, revolve, sketch } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";

sketch("xz", () => {
  const b = line([20, 0], [30, 0]);
  const r = line([30, 0], [30, 30]);
  const t = line([30, 30], [20, 30]);
  const l = line([20, 30], [20, 0]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [20, 0]);
  distance(b.start(), b.end(), 10);
  distance(r.start(), r.end(), 30);
});
revolve("z");                                          // ring
```

## Surface mode

```ts
revolve(axis, target?).surface()            // returns SweptSurface
revolve(axis, angle, target?).surface()
```

`.surface()` turns the profile's **curves** about the axis without filling
them. The result is a surface: a body of faces with no inside. It takes no
arguments, and its place in the chain does not matter.

```fluid.js
import { line, revolve, sketch } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

// A vase wall: the base starts on the axis, so the bottom closes to a point.
sketch("xz", () => {
  const base = line([0, 0], [20, 0]);
  const side = line([20, 0], [15, 30]);
  const lip = line([15, 30], [22, 45]);
  fix(base.start(), [0, 0]);
  fix(base.end(), [20, 0]);
  coincident(base.end(), side.start());
  fix(side.end(), [15, 30]);
  coincident(side.end(), lip.start());
  fix(lip.end(), [22, 45]);
});

const vase = revolve("z").surface();   // a disc, a cone and a flared lip; one rim, at the top
```

| Aspect | In surface mode |
|---|---|
| Profile | Every curve of the sketch, construction geometry left out. Open and closed chains both work. Nothing is filled: a line beside the axis turns into a cylinder wall, a closed circle into a torus wall. |
| Other profiles | After the axis (and the angle), `target` may also be one statement of a sketch (`revolve("z", 90, s.geometries.arc)`), a curve object (a `curve(…)`, a `bridge(…)`, a `helix(…)`; it need not be flat), the edge accessor of a feature (`box.sideEdges()`) or a `select()` of edges. A body or a surface given whole is refused: select its edges. |
| Single entities of a sketch | To turn some curves of a sketch and leave the rest, return them from the sketch callback (`return { l1, sp1 }`) and give each as a profile: `revolve("z", 90, s.geometries.l1, s.geometries.sp1).surface()`. Only those curves are turned and taken off the screen; the entity and its sketch stay readable for later statements. |
| Several profiles | After the axis (and the angle), as many profiles as needed, one argument each, of any of the kinds above: `revolve("z", 90, s, bridgeCurve, box.sideEdges()).surface()`. Their curves are read as ONE profile: curves of different arguments that meet end to end are chained into one surface, and an edge two arguments hold counts once. The first argument is always the axis, a sketch line included (`revolve(s.geometries.axisLine, 90, s.geometries.arc)`). |
| Axis | As for a solid: `"x"`, `"y"`, `"z"`, an `axis()`, an edge, a connector. |
| Result | One surface per connected chain of curves, each with one face per curve. Always a body of its own: a solid in its way is neither fused with nor cut. |
| Works with | `.symmetric()`, a negative angle, any angle up to 360, `.new()`. The surface covers what the solid of the same statement covers. |
| Refused | `.thin()`, `.region()`, `.add()`, `.remove()`, `.scope()`, a face as the target |

The sketch (or curve) is hidden once revolved, as for a solid, and later
features can still read it. So can the axis.

### The profile and the axis

- An edge that lies **on** the axis turns into nothing and is left out. A
  half disc whose straight side lies on the axis gives a sphere; a profile
  that runs along the axis for a stretch and then leaves it gives a surface
  for each part off the axis. A profile that lies on the axis whole is
  refused.
- A profile may **touch** the axis: at an end (the surface closes to a
  point there, with no hole), or as a closed loop tangent to it (a torus
  with no hole). Where an open chain touches the axis at a corner between
  two of its curves, the two sides meet only at that point once turned, so
  each is a surface of its own.
- A profile may not **cross** the axis: its two sides would turn through
  each other. A profile flat in a plane through the axis crosses it when it
  has curves on both sides of the axis. A curve in space (one in no such
  plane) crosses it where it meets the axis and its two sides leave it more
  than a right angle apart, around the axis.

### Accessors of a surface

`.surface()` answers a `SweptSurface` (see [[api/types/swept-surface]]):

| Accessor | A partial turn | A full turn |
|---|---|---|
| `sideFaces()`, `faces()` | every face | every face |
| `startEdges()` | the profile at the start angle | nothing: the turn closes on itself |
| `endEdges()` | the profile at the end angle | nothing |
| `sideEdges()` | the arcs the profile's vertices trace: the seams between faces and, for an open profile, the arcs of its two ends | the circles they trace: the seams and, for an open profile, its two rims |
| `boundaryEdges()` | the open rim: the profile at both ends and the arcs of its free ends | an open profile's two end circles; nothing for a closed profile (a torus wall is closed: `isClosed()`) |

A vertex on the axis traces no edge: the point the surface closes to is in
no accessor. The start angle is the sketch plane, and the end the angle
away from it (the other way for a negative angle); with `.symmetric()` the
start is half the angle back and the end half the angle on: the same sides
a solid's `startFaces()` and `endFaces()` are on.

Each takes indices or filters, as on a solid: `s.sideFaces(0)`,
`s.boundaryEdges(edge().circle())`. The faces, the start edges and the end
edges come in the profile's order, the order its curves were drawn in, so
`sideFaces(i)`, `startEdges(i)` and `endEdges(i)` belong to the same curve.
A solid revolve answers nothing for `faces()` and `boundaryEdges()`.

### Errors

| Situation | Message |
|---|---|
| An open profile without `.surface()` (a solid has nothing to fill) | `revolve: the profile is open, so it encloses nothing to fill.` Hint: `Close the profile, use .thin(t) for a wall, or .surface() for a surface.` |
| A target of curves without `.surface()` | `revolve: the source has no face to revolve.` Hint: `Give a sketch, or add .surface() to revolve its curves as a surface.` |
| Several profiles without `.surface()` | `revolve: 2 profiles are given; a solid takes one.` Hint: `Add .surface() to revolve their curves into surfaces, or write one revolve per profile.` |
| Faces or a body as the target of a solid | `revolve: a solid is made from a sketch's regions, and the source is not a sketch.` Hint: `Give a sketch.` |
| `.surface()` with `.thin()` or `.region()` | `revolve: .thin() does not apply to a surface.` Hint: `Take .thin() out, or take .surface() out to make a solid.` |
| `.surface()` with `.add()`, `.remove()` or `.scope()` | `revolve: a surface is always a separate body; remove .add().` |
| `.surface()` with a face target | `revolve: .surface() revolves curves; the profile is a face selection.` Hint: `Pick its edges, for example edge().boundaryOf(…).` |
| `.surface()` with a solid or a surface as the target | `revolve: the profile is a solid; pick the edges to use.` Hint: `Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.` |
| The profile has no curve (an empty sketch, only construction geometry) | `revolve: the profile has no curves to revolve.` Hint: `Draw the profile in a sketch, or give a curve or a selection of edges.` |
| The profile forks | `revolve: the profile branches at (x, y, z); a curve cannot fork.` Hint: `Remove one of the curves that meet there, or use each branch on its own.` |
| Every curve of the profile lies on the axis | `revolve: the profile lies on the axis, so turning it makes nothing.` Hint: `Draw the profile beside the axis, or turn it about another axis.` |
| The profile crosses the axis (a solid's region or thin wall, or a surface's curves) | `revolve: the profile crosses the axis.` Hint: `Keep it on one side; it may touch the axis.` |
| `.surface()` with an angle of 0 | `revolve: the angle is 0, so turning the profile makes nothing.` Hint: `Give an angle, up to 360.` |

The refusals name the first call that does not fit, whatever the order of
the chain: `revolve("z").surface().thin(1)` and
`revolve("z").thin(1).surface()` fail the same way.

### Example: half a turn, both ways from the sketch plane, and its edges

```fluid.js
import { line, revolve, sketch } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

sketch("xz", () => {
  const up = line([20, 0], [30, 10]);
  const back = line([30, 10], [20, 20]);
  fix(up.start(), [20, 0]);
  fix(up.end(), [30, 10]);
  coincident(up.end(), back.start());
  fix(back.end(), [20, 20]);
});

// Two cone bands, 90 degrees each side of the sketch plane.
const band = revolve("z", 180).symmetric().surface();

const lower = band.sideFaces(0);      // the band the first line turned into
const start = band.startEdges();      // the profile 90 degrees back
const crease = band.sideEdges(1);     // the arc the corner traced
const rim = band.boundaryEdges();     // the profile at both ends and the two outer arcs
```

### Example: a torus wall from a curve object, and a band from the edge of a body

```fluid.js
import { circle, curve, extrude, line, revolve, sketch } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";

const ring = sketch("xz", () => {
  const c = circle([60, 20], 10);
  fix(c.center(), [60, 20]);
  diameter(c, 10);
});
const torus = revolve("z", 360, curve(ring)).surface();   // closed, no rim: still a surface

sketch("xy", () => {
  const b = line([20, -5], [30, -5]);
  const r = line([30, -5], [30, 5]);
  const t = line([30, 5], [20, 5]);
  const l = line([20, 5], [20, -5]);
  fix(b.start(), [20, -5]);
  fix(r.start(), [30, -5]);
  fix(t.start(), [30, 5]);
  fix(l.start(), [20, 5]);
  fix(l.end(), [20, -5]);
  fix(b.end(), [30, -5]);
  fix(r.end(), [30, 5]);
  fix(t.end(), [20, 5]);
});
const block = extrude(10);

// One upright edge of the block, turned a quarter about Z: a cylinder band.
const band = revolve("z", 90, block.sideEdges(0)).surface();
```

See [[api/sweep]] for path-driven solids and [[api/extrude]] for linear
extrusion.
