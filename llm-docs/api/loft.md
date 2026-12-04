---
id: api/loft
title: loft(...profiles)
summary: Builds a smooth solid that blends between two or more profile sketches at different positions. With .surface() it skins a surface through the profiles' curves without capping it, so open profiles work.
tags: [api, 3d, solid, surface]
symbols: [loft]
seeAlso: [api/sketch, api/sweep, api/extrude, api/types/loft, api/types/swept-surface, concepts/curves-and-surfaces]
---

# loft

Imported from `fluidcad/core`.

```ts
loft(...profiles: SceneObject[])
```

Returns `Loft` (extends `BooleanOperation`). Each profile is typically a
sketch on a different plane (or a face selection). The solid interpolates
between them in order.

Chain: `.connect(...)`, `.guides(...)`, `.startCondition(...)`,
`.endCondition(...)`, `.thin()`, `.surface()`, plus the boolean scope methods. Direct accessors:
`startFaces`, `endFaces`, `sideFaces`, `startEdges`, `endEdges`,
`sideEdges`, `internalFaces`, `internalEdges`, `capFaces`, `capEdges`.

`.startCondition(type, magnitude?)` and `.endCondition(type, magnitude?)`
set how the surface leaves the first profile and arrives at the last:
`'none'` (default), `'normal'` (perpendicular to the profile plane) or
`'tangent'` (inside the profile plane, bulging outward). With `'tangent'`
every point of the profile leaves along the outline's own outward direction
at the same rate, and a corner leaves along its mitre so both sides meeting
there advance at that rate: the bulge keeps the profile's shape. With
`'tangent'` at both ends of a loft 60 long, two Ø80 circles give a round
barrel (radius 55 halfway up, all the way round), two 80 × 80 squares a
square barrel with sharp corners (110 across halfway up), and a rounded
rectangle bulges evenly along flats and corners. `magnitude` (default 1)
scales the takeoff; a negative value flips it, so a `'tangent'` end pinches
inward.

The side has one face per stretch of profile between the vertices that
change the outline: corners, and tangent junctions where the curvature
jumps (a line running into an arc). A circle or ellipse is one stretch, so
a loft between round profiles has one side face (`sideFaces()` returns
it), no side edge (`sideEdges()` is empty: the seam is not selectable) and
one closed rim per end (`startEdges()` / `endEdges()` are one edge each).
The rim is exact when every profile is a circle or ellipse, and
`edge().circle(d)` matches a circular one. A circle drawn as several arcs
still lofts as one face: its arc vertices leave no mark on the side unless
a `.connect(...)` is pinned to them.

Profiles are paired automatically. Profiles whose corners and junctions
come in the same number and order are joined vertex to vertex — corners
face corners, junctions face junctions — in the pairing that twists least:
a 60 × 30 rounded rectangle (r 5) lofted to a 30 × 40 one (r 8) has 8 side
faces, flat to flat and corner to corner, and two slots loft straight to
straight and end to end (4 side faces). If only the corners agree in
number (two or more), the corners are joined. Otherwise (a square and a
circle, a hexagon and a square) the profiles are matched by distance along
the outline, each from its seam, and a vertex of one profile splits the
side where it lands on the other. The seam sits on a vertex of every
profile that has one, so it never cuts a flat side in two; a circle or
ellipse has no vertex and is turned to face its neighbour's seam. A square
lofted to a circle, in either order, has 4 side faces, and the circle is
approximated (within 1e-4 mm) and cut into 4 arcs; `startEdges()` /
`endEdges()` return a rim whole, however it is split. `.connect(...)`
replaces the automatic pairing — see Vertex connections below.

A loft rebuilds its section edges as B-splines, so a lofted rounded
rectangle's straight segments and corner arcs are no longer stored as lines
and circles. Edge filters classify by geometry, so `edge().line()` and
`edge().arc(r)` still find them; a section the loft had to split (a circle
lofted to a rectangle) answers to `arc(r)` rather than `circle(d)`.

`.guides(...curves)` adds one or two side rails the surface follows. Each
argument is a sketch, a curve object or a selection of edges, and each
connected chain of its edges is one rail, so one sketch may carry both.
Every rail passes through every profile. A rail that forks — three or more
ends at one point, as in a T — is refused, naming the argument and the
point: `loft guide 1 branches at (x, y, z); a curve cannot fork.` Hint:
`Remove one of the curves that meet there, or use each branch on its own.`
More than two rails: `Loft supports at most two guide curves, got 3.`
Guides cannot be combined with `.thin()`.

When the first profile lies on an existing solid's face, the fusion merges
the loft's start face into that face. `startEdges()` then names the junction
edges in the final solid (the usual fillet target), and `startFaces()` the
face the loft grew from.

A solid is filled from **closed** profiles. A profile that has curves and
encloses nothing is refused, naming it: `loft: profile 2 is open, so it
encloses nothing to fill.` Hint: `Close the profile, use .thin(t) for a
wall, or .surface() for a surface.` Edges given as a profile (a feature's
edge accessor, a `select()` of edges) hold no face: `loft: the source has no
face to loft.` Hint: `Give a sketch or planar faces, or add .surface() to
loft its curves as a surface.`

## Surface mode: `.surface()`

`loft(a, b, …).surface()` skins a surface through the profiles' curves, in
order, on the same skin as the solid, and leaves it open at both ends:
closed profiles give a tube wall with no caps, open profiles a surface whose
rim is the first and last profile and the two sides between their ends.
`.surface()` takes no arguments; its place in the chain does not matter.

```fluid.js
import { arc, circle, loft, plane, sketch } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";

// Two circles: a tube wall, open at both ends.
const ringLow = sketch("xy", () => {
  const c = circle([0, 0], 40);
  fix(c.center(), [0, 0]);
  diameter(c, 40);
});
const ringHigh = sketch(plane("xy", { offset: 30 }), () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});
const tube = loft(ringLow, ringHigh).surface();

// Two half circles on parallel planes: a half cone, four-sided rim.
const arcLow = sketch(plane("xy", { offset: 50 }), () => {
  const a = arc([10, 0], [-10, 0], [0, 0]);
  fix(a.start(), [10, 0]);
  fix(a.end(), [-10, 0]);
  fix(a.center(), [0, 0]);
});
const arcHigh = sketch(plane("xy", { offset: 80 }), () => {
  const a = arc([20, 0], [-20, 0], [0, 0]);
  fix(a.start(), [20, 0]);
  fix(a.end(), [-20, 0]);
  fix(a.center(), [0, 0]);
});
const hood = loft(arcLow, arcHigh).startCondition("normal").surface();

const mouth = tube.endEdges();        // the Ø60 circle
const rails = hood.sideEdges();       // the two sides between the arcs' ends
```

| Aspect | In surface mode |
|---|---|
| Profiles | Two or more, one per argument, in order. Each is **one connected curve**: a sketch (its curves, construction geometry left out), one entity of a sketch (`s.geometries.c1`), a curve object (a `curve(…)`, a `bridge(…)`, a projected curve), a feature's edge accessor (`box.endEdges()`) or a `select()` of edges. **All open or all closed.** |
| Result | One surface through the profiles. No end caps. Always a body of its own: a solid in its way is neither fused with nor cut. |
| Open profiles | Turned to run the same way, so how each was drawn does not twist the surface: a profile whose ends lie nearer the previous profile's ends crossed than straight is read backwards. Their ends correspond; the vertices in between split the other profiles where they land, by distance along each profile, so profiles of different numbers of curves (a line and an arc–line–arc chain) still make one surface. |
| Closed profiles | Paired as for a solid (corners to corners, or by distance from the seam). The seam follows the profile as drawn, so where the pairing goes by the seam (a circle to a rectangle) the side may be split at other points than the solid's. |
| Works with | `.new()`, and the options below. |
| Refused | `.thin()`, `.add()`, `.remove()`, `.scope()`, a face as a profile |

Options by profile kind:

| Option | Closed profiles | Open profiles |
|---|---|---|
| `.startCondition('normal')`, `.endCondition('normal')` | yes | yes, when that end's profile lies in one plane (not a straight line) |
| `.startCondition('tangent')`, `.endCondition('tangent')` | yes | **no**: an open profile has no outward side |
| `.guides(...)` | yes | **no** (not yet) |
| `.connect(...)` | yes (planar, one region each, as for a solid) | **no** (not yet) |

The profiles and the guides are hidden once lofted, as for a solid, and
later features can still read them.

### Accessors of a surface

`.surface()` answers a `SweptSurface` (see [[api/types/swept-surface]]):

| Accessor | Holds |
|---|---|
| `sideFaces()`, `faces()` | every face: one per stretch of the profiles between the vertices that change them |
| `startEdges()` | the first profile as it lies on the surface |
| `endEdges()` | the last profile |
| `sideEdges()` | the edges running from profile to profile: the seams between faces and, for open profiles, the two free sides |
| `boundaryEdges()` | the open rim |

Each list runs along the profiles, from where the first profile starts; on
open profiles the free side at the start comes first and the one at the
end last. A smooth closed wall (two circles) has no side edge: its seam is
not an edge of the surface. The surface's edges are rebuilt by the skin, so
they lie on the profiles but are not the profiles' own edges. A solid loft
answers nothing for `faces()` and `boundaryEdges()`.

### Errors

| Situation | Message |
|---|---|
| A profile is several separate chains | `loft: profile 2 is 2 separate curves, not one connected curve.` (with the nearest open ends when there are some) Hint: `Make each piece start where the previous one ends, or pass a single connected curve.` |
| Open and closed profiles together | `loft: profiles 1 and 3 differ: one is open, the other closed.` Hint: `Give profiles that are all closed or all open.` |
| `.guides()` or `.connect()` with open profiles | `loft: .guides() needs closed profiles.` Hint: `Take .guides() out, or close the profiles: open profiles do not take it yet.` |
| A tangent condition with open profiles | `loft: .startCondition('tangent') needs closed profiles.` Hint: `An open profile has no outward side to leave by: use 'normal', or close the profiles.` |
| A normal condition from an open profile in no one plane | `loft: profile 1 is a straight line, which lies in many planes, so .startCondition('normal') has no plane to leave.` (or `does not lie in a plane`) Hint: `Take .startCondition() out, or give a flat profile that is not a straight line.` |
| `.surface()` with `.thin()` | `loft: .thin() does not apply to a surface.` Hint: `Take .thin() out, or take .surface() out to make a solid.` |
| `.surface()` with `.add()`, `.remove()` or `.scope()` | `loft: a surface is always a separate body; remove .add().` |
| A face as a profile | `loft: .surface() lofts curves; profile 1 is a face selection.` Hint: `Pick its edges, for example edge().boundaryOf(…).` |
| A solid or a surface given whole as a profile | `loft: profile 1 is a solid; pick the edges to use.` |
| A profile holds nothing (an empty sketch) | `loft: profile 2 (sketch) has no shapes.`, as for a solid |
| A profile forks | `loft: profile 2 branches at (x, y, z); a curve cannot fork.` |
| Fewer than two profiles | `Loft requires at least two profiles.`, as for a solid |

The refusals name the first call that does not fit, whatever the order of
the chain: `loft(a, b).surface().thin(1)` and `loft(a, b).thin(1).surface()`
fail the same way.

## Example

```fluid.js
import { circle, line, loft, origin, plane, sketch, xAxis, yAxis } from "fluidcad/core";
import { coincident, diameter, distance, horizontal, symmetric, vertical } from "fluidcad/constraints";

const bottom = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const top = sketch(plane("xy", { offset: 100 }), () => {
  const b = line([-30, -30], [30, -30]);
  const r = line([30, -30], [30, 30]);
  const t = line([30, 30], [-30, 30]);
  const l = line([-30, 30], [-30, -30]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(t);
  vertical(l);
  symmetric(b.start(), b.end(), yAxis());   // bottom side centred on Y (and horizontal)
  symmetric(r.start(), r.end(), xAxis());   // right side centred on X (and vertical)
  distance(b.start(), b.end(), 60);
  distance(r.start(), r.end(), 60);
});
loft(bottom, top);
```

See [[api/sweep]] for path-driven solids and [[api/extrude]] for the
straight-pull case.

## Vertex connections

Each `.connect(p1, p2, ...)` joins one vertex from every profile, in profile
order. Repeat the call for more connections. Each connection becomes a loft
edge through all its vertices, splitting the side faces at that edge. The spans
between neighboring connections match only each other.

```js
loft(a, b)
  .connect(a.geometries.bottom.start(), b.geometries.right.start())
  .connect(a.geometries.top.start(), b.geometries.left.start());
```

Return named geometry from each sketch callback to use `.geometries`. You can
also pass world coordinates (`[x, y, z]`) or solid-edge endpoints such as
`e.endEdges(0).start()`. Sketch point references resolve through their own
planes, including offset and non-XY planes. A vertex of an `offset()` result
is named by edge index, `a.geometries.o.edge(2).start()` — the indices walk
the result from the offset of the first source edge, and an edit that changes
which corners are rounded (a sign flip) shifts them, as with any index-based
reference; see [[api/offset]].

A point taken from a `select(...)` needs the selection declared **before** the
loft statement. Written inside `.connect(...)` it runs after `loft(...)`, and
the loft reports an error. The same holds for a `select(...)` passed to
`.guides(...)`:

```js
const tip = select(edge().farthest('x'));
loft(a, b).connect(tip.end(), b.geometries.right.start());
```

Connections require closed, planar profiles with exactly one region each.
Every point must coincide with a profile vertex; points in the middle of edges
are refused. A full circle or ellipse has no usable vertex: draw arcs instead.
Duplicate vertices, missing points and crossed connections produce feature
errors. Connections compose with start/end conditions, guides and thin walls.
With guides, a rail may ride a connected vertex; a rail that crosses a
connection between two profiles is a feature error. With thin walls, each
connection is carried onto both walls: the sharp offset corner on one side,
and the crest of the rounding arc on the other (an edge runs along that
crest). Thin walls merge smooth junctions into one edge, so a thin loft can
only connect real profile corners — not the arc ends of a split circle.
