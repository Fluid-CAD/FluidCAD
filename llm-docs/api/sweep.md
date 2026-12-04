---
id: api/sweep
title: sweep(path)
summary: Sweeps the active sketch (profile) along a path sketch. The profile is consumed implicitly; the path is passed explicitly. With .surface() it carries the profile's curves along the path without filling them and leaves a surface, so an open profile works.
tags: [api, 3d, solid, surface]
symbols: [sweep]
seeAlso: [api/sketch, api/extrude, api/loft, api/revolve, api/curve, api/types/sweep, api/types/swept-surface, concepts/curves-and-surfaces]
---

# sweep

Imported from `fluidcad/core`.

```ts
sweep(path: SceneObject)                              // sweep last sketch along path
sweep(path: SceneObject, target?: SceneObject)
sweep(path: SceneObject, ...profiles: SceneObject[])  // several profiles, with .surface()
```

Returns `Sweep` (extends `BooleanOperation`). Chain: `.draft()`,
`.endOffset()`, `.extend()`, `.drill()`, `.region()`, `.thin()`,
`.surface()`, plus boolean scope methods. Direct accessors mirror `extrude`: `startFaces`, `endFaces`,
`sideFaces`, etc. `.region(name)` selects a region the profile sketch
declares with `region()` — see [[api/region]] and [[api/extrude]].

The path is typically a reusable sketch (an open or closed curve), a curve
object or an edge selection. The profile is whatever sketch was last opened — usually
on a plane perpendicular to the path's start tangent.

A solid is filled from **closed** regions of the profile. A sketch that has
curves and encloses nothing is refused: close it, use `.thin(t)` for a
wall, or `.surface()` for a surface. A closed region with a stray open line
beside it still builds. The first argument is always the path, a sketch
standing alone included (`sweep(s)` sweeps the last sketch along `s`).

The path is **one connected curve**, and two refusals say when it is not:

| Situation | Message |
|---|---|
| The path's edges do not join into one chain (a gap, one line that only ends on the middle of another, a line that ends on a circle) | `sweep path is 2 separate curves, not one connected curve; the nearest ends, (x, y, z) and (x, y, z), are 3 apart.` Hint: `Make each piece start where the previous one ends, or pass a single connected curve.` |
| The path forks: three or more ends meet at one point — a T, a loop with a tail on one of its corners | `sweep path branches at (x, y, z); a curve cannot fork.` Hint: `Remove one of the curves that meet there, or use each branch on its own.` |

A path made of pieces of different kinds (an edge of a body, a bridge, a
sketch) is joined into one curve with [[api/curve]].

For an authored constant-radius `helix`, automatic transport rotates the
profile about the stored helix axis. A profile on `plane(path, position)`
keeps that station, including interior positions and tangent extensions.
Its initial alignment is normal to the actual path tangent; either sketch
normal sign is accepted without changing an already aligned profile. The
profile's size and offset are preserved through the subsequent screw motion.
Copied, selected and mirrored helix edges retain this behavior.

Authored cylindrical and tapered helical surfaces are built in bounded
spans independently of their transport mode. Cylinders use at most one
revolution per span. Tapers use a 45-degree budget and an extra span to
avoid aligning internal seams with the cone's periodic meridians. This avoids
a kernel intersection failure on long helical faces that can leave only
edges on the stock instead of cutting the groove. Smooth span seams can
add faces/edges; the profile and transport remain the same.

Smooth joins introduced by those spans are suppressed in solid line rendering,
including after `.new()`, `.add()` and `.remove()`. Genuine corners and cap
boundaries remain visible. The underlying faces and edges are retained for
modeling, explicit selections and export; this is a display change, not a
face merge.

Helix curve and swept-surface approximation errors must be finite,
nonnegative, and within a physical **0.0001 mm** fit budget, converted to
the document unit at build time. Sweep boundary tolerance is also
0.0001 mm; angular tolerance is 0.01 radians. A rejected fit reports its
stage, kernel status, transport/placement, requested tolerances, and input
dimensions. The builder does not retry with another orientation or larger
tolerances.

Each swept cutter also passes finite-bounds/volume, topology, closed-shell,
positive signed-volume and solid-count checks. Hole cuts and feature
cut/fuse results are validated before adoption;
changed cleanup geometry is checked again. A cleanup that needs a repair
without trustworthy face/edge history is rejected. Errors name the failing
stage. A cut that misses the stock leaves it unchanged; successful complete
removal deletes the stock and returns no replacement solid. An empty result
must have deletion history and enough cutter volume to cover each stock;
otherwise it is rejected as an inconsistent kernel result.

Expensive native self-interference analysis is reserved for explicit engine
diagnostics; automatic builds and previews do not run it. Those diagnostics
require `BRepAlgoAPI_Check` in the installed `ocjs-fluidcad` build and report
a missing binding if unavailable. A successful build or basic `validate`
report does not certify absence of self-interference.

Without a path-plane association, the profile's area centroid is localized
to the nearest path station. Equally close distinct stations are rejected;
use `plane(path, position)` to resolve the ambiguity. Unknown non-planar
paths use corrected Frenet transport. Tapered helices still use approximate
axis-binormal transport and have not been qualified for exact radial/axial
profile preservation.

This changes earlier cylindrical sweeps that accumulated unwanted profile
roll, especially near the old pitch threshold or at high turn counts.
Existing saved sources rebuild with the repaired automatic policy.

## Surface mode

```ts
sweep(path).surface()                        // returns SweptSurface
sweep(path, target).surface()
sweep(path, target).extend("end", 5).surface()
```

`.surface()` carries the profile's **curves** along the path without
filling them. The result is a surface: a body of faces with no inside. It
takes no arguments, and its place in the chain does not matter.

```fluid.js
import { arc, line, sketch, sweep } from "fluidcad/core";
import { coincident, fix, tangent } from "fluidcad/constraints";

// A gutter: half a circle carried along a line that bends upward.
const path = sketch("xz", () => {
  const run = line([0, 0], [60, 0]);
  const bend = arc([60, 0], [90, 30], [60, 30]);
  fix(run.start(), [0, 0]);
  fix(run.end(), [60, 0]);
  coincident(run.end(), bend.start());
  tangent(run, bend);
  fix(bend.center(), [60, 30]);
  fix(bend.end(), [90, 30]);
});

sketch("yz", () => {
  const half = arc([10, 0], [-10, 0], [0, 0]);
  fix(half.start(), [10, 0]);
  fix(half.end(), [-10, 0]);
  fix(half.center(), [0, 0]);
});

const gutter = sweep(path).surface();   // two faces, one per stretch of the path; one open rim
```

| Aspect | In surface mode |
|---|---|
| Profile | Every curve of the sketch, construction geometry left out. Open and closed chains both work. Nothing is filled: an arc becomes a gutter, a closed circle a tube wall with no caps. |
| Other profiles | After the path, `target` may also be one statement of a sketch (`sweep(path, s.geometries.arc)`), a curve object (a `curve(…)`, a `bridge(…)`; it need not be flat), the edge accessor of a feature (`box.endEdges()`) or a `select()` of edges. A body or a surface given whole is refused: select its edges. |
| Single entities of a sketch | To sweep some curves of a sketch and leave the rest, return them from the sketch callback (`return { l1, sp1 }`) and give each as a profile: `sweep(path, s.geometries.l1, s.geometries.sp1).surface()`. Only those curves are swept and taken off the screen; the entity and its sketch stay readable for later statements. |
| Several profiles | After the path, as many profiles as needed, one argument each, of any of the kinds above: `sweep(path, s, bridgeCurve, box.endEdges()).surface()`. Their curves are read as ONE profile: curves of different arguments that meet end to end are chained into one surface, and an edge two arguments hold counts once. |
| Path | As for a solid: a sketch, a helix, a curve object, edges of the model. It must be **smooth**: a path with a sharp corner is refused (see below). |
| Placement | As a solid's profile on the same path: located at the nearest station of the path (or at its `plane(path, position)` station), squared to the path where a solid's would be, and the surface runs the whole length of the path. A profile that spans no plane of its own (a single straight line, a curve in space) is not squared: it is carried as it stands. |
| Result | One surface per connected chain of curves. Each curve of the profile leaves one face per stretch of the path (per edge of the path, per turn of a helix). Always a body of its own: a solid in its way is neither fused with nor cut. |
| Works with | `.extend(side, amount)`, `.new()`. |
| Refused | `.thin()`, `.draft()`, `.endOffset()`, `.drill()`, `.region()`, `.add()`, `.remove()`, `.scope()`, a face as the target |

The sketch (or curve) is hidden once swept, as for a solid, and later
features can still read it. So can the path.

### The path must be smooth

A solid sweep joins the straight runs of a cornered path with booleans,
which surfaces do not take. So a surface is swept only along a path whose
pieces meet tangent to each other: a line, an arc, a spline, a helix, a
line that runs into a tangent arc, a closed circle. Round a sharp corner
with a fillet arc in the path's sketch, or sweep each straight run as its
own statement.

A **closed** smooth path (a circle, an ellipse, a closed spline) gives a
band closed on itself: it has no start and no end. A closed profile along
a closed path gives a closed surface with no rim (a torus wall); it is
still a surface, not a solid.

### Accessors of a surface

`.surface()` answers a `SweptSurface` (see [[api/types/swept-surface]]):

| Accessor | An open path | A closed path |
|---|---|---|
| `sideFaces()`, `faces()` | every face | every face |
| `startEdges()` | the profile at the start of the path | nothing: the path closes on itself |
| `endEdges()` | the profile at the end of the path (after `.extend("end", …)`, at the extended end) | nothing |
| `sideEdges()` | the edges the profile's vertices trace along the path: the seams between faces and, for an open profile, its two free sides | the same; for an open profile its two rims |
| `boundaryEdges()` | the open rim: the profile at both ends and the two free sides | an open profile's two rims; nothing for a closed profile |

A closed curve of the profile (a circle) traces no side edge: its seam is
not an edge of the surface. On a path of several pieces, or a helix of
several turns, each vertex traces one side edge per piece, and the profile
where two pieces meet is an inner edge of the surface, in no accessor.

Each takes indices or filters, as on a solid: `s.sideFaces(0)`,
`s.boundaryEdges(edge().line())`. The start edges and the end edges come in
the profile's order, the order its curves were drawn in, so `startEdges(i)`
and `endEdges(i)` belong to the same curve. A solid sweep answers nothing
for `faces()` and `boundaryEdges()`.

### Errors

| Situation | Message |
|---|---|
| An open profile without `.surface()` (a solid has nothing to fill) | `sweep: the profile is open, so it encloses nothing to fill.` Hint: `Close the profile, use .thin(t) for a wall, or .surface() for a surface.` |
| A target of curves without `.surface()` | `sweep: the source has no face to sweep.` Hint: `Give a sketch, or add .surface() to sweep its curves as a surface.` |
| Several profiles without `.surface()` | `sweep: 2 profiles are given; a solid takes one.` Hint: `Add .surface() to sweep their curves into surfaces, or write one sweep per profile.` |
| Faces or a body as the target of a solid | `sweep: a solid is made from a sketch's regions, and the source is not a sketch.` Hint: `Give a sketch.` |
| `.surface()` along a path with a sharp corner | `sweep: a surface cannot be swept around a sharp corner yet.` Hint: `Round the corner in the path, or sweep each straight run separately.` |
| `.surface()` with `.thin()`, `.draft()`, `.endOffset()`, `.drill()` or `.region()` | `sweep: .thin() does not apply to a surface.` Hint: `Take .thin() out, or take .surface() out to make a solid.` |
| `.surface()` with `.add()`, `.remove()` or `.scope()` | `sweep: a surface is always a separate body; remove .add().` |
| `.surface()` with a face target | `sweep: .surface() sweeps curves; the profile is a face selection.` Hint: `Pick its edges, for example edge().boundaryOf(…).` |
| `.surface()` with a solid or a surface as the target | `sweep: the profile is a solid; pick the edges to use.` Hint: `Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.` |
| The profile has no curve (an empty sketch, only construction geometry) | `sweep: the profile has no curves to sweep.` Hint: `Draw the profile in a sketch, or give a curve or a selection of edges.` |
| The profile forks | `sweep: the profile branches at (x, y, z); a curve cannot fork.` Hint: `Remove one of the curves that meet there, or use each branch on its own.` |
| The kernel cannot fit the surface within the fit budget | `Sweep surfaceFit failed: …` (or `Sweep build failed: …`), with the stage, transport, placement and tolerances, as for a solid |

The refusals name the first call that does not fit, whatever the order of
the chain: `sweep(path).surface().thin(1)` and
`sweep(path).thin(1).surface()` fail the same way.

### Example: a helicoid, a tube wall with open ends, and a longer end

```fluid.js
import { circle, helix, line, sketch, sweep } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";

// A straight line carried along a helix: a helicoid, one face per turn.
const spiral = helix("z").radius(20).pitch(10).turns(3);
const blade = sketch("yz", () => {
  const l = line([-20, 0], [-30, 0]);
  fix(l.start(), [-20, 0]);
  fix(l.end(), [-30, 0]);
});
const helicoid = sweep(spiral, blade).surface();

// A closed circle carried up a line: a tube wall, open at both ends,
// running 5 past the end of its path.
const up = sketch("xz", () => {
  const l = line([60, 0], [60, 40]);
  fix(l.start(), [60, 0]);
  fix(l.end(), [60, 40]);
});
const ring = sketch("xy", () => {
  const c = circle([60, 0], 8);
  fix(c.center(), [60, 0]);
  diameter(c, 8);
});
const tube = sweep(up, ring).extend("end", 5).surface();

const mouth = tube.endEdges();          // the circle at the extended end
const rims = tube.boundaryEdges();      // both circles
```

## Example

```fluid.js
import { arc, circle, line, origin, sketch, sweep } from "fluidcad/core";
import { coincident, diameter, distance, fix, horizontal, radius, tangent } from "fluidcad/constraints";

const path = sketch("xy", () => {
  const run = line([0, 0], [100, 0]);
  const bend = arc([100, 0], [200, 100], [100, 100]);  // tangent continuation of the line
  fix(run.start(), [0, 0]);
  horizontal(run);
  distance(run.start(), run.end(), 100);
  coincident(run.end(), bend.start());
  tangent(run, bend);
  radius(bend, 100);
  horizontal(bend.center(), bend.end());   // a quarter turn
});

sketch("yz", () => {
  const c = circle([0, 0], 8);
  coincident(c.center(), origin());
  diameter(c, 8);
});
sweep(path);
```

See [[api/loft]] for blending between distinct profiles and
[[api/revolve]] for axis-driven sweeps.
