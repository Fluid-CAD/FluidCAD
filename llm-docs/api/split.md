---
id: api/split
title: split(cut, options?, ...targets?)
summary: Splits solids and surfaces. The cut is a plane — an origin plane, a plane() statement, a planar face — or a sketched edge swept out of its sketch (a line gives a plane, an arc, circle, ellipse or spline a curved sheet); surfaces can also be cut by another surface or trimmed along a curve lying on them (a projected or intersection curve). Every body the cut divides becomes the pieces on either side; keep one side or both.
tags: [api, 3d, modify, surface, trim]
symbols: [split]
seeAlso: [api/types/split, api/plane, api/mirror, api/remove, api/select, api/projected-curve, api/intersection-curve, api/thicken]
---

# split

Imported from `fluidcad/core`.

```ts
split(cut: PlaneLike | SceneObject, ...targets?: SceneObject[])
split(cut: PlaneLike | SceneObject, options: { keep?: 'both' | 'front' | 'back' }, ...targets?: SceneObject[])
split(edge: Geometry, ...targets?: SceneObject[])
split(edge: Geometry, options: { keep? }, ...targets?: SceneObject[])
```

Cuts bodies along a plane, along the sheet a sketched edge sweeps out of
its sketch, along another surface, or along a curve lying on a surface.
Each body the cut divides is replaced by the pieces on either side, every
piece a body of its own — a solid's capped where the cut went, a surface's
a surface. The split statement then holds the pieces: a later feature
naming the split (`translate(v, s)`, `fillet(2, …)` on its edges,
`thicken(2, s)`, `remove(s)`) reads all of them, and a `.scope()` follows
them too. A variable that named a body before the split leads to its
pieces.

## The cut

| `cut` | Cuts with | Solids | Surfaces |
|---|---|---|---|
| `'xy'`, `'xz'`, `'yz'`, a `plane()` statement, a planar face selection | an infinite plane | yes | yes |
| A sketched edge | the sheet it sweeps out of its sketch, both ways | yes | yes |
| A surface (an object that built one), a split's pieces (`sp.front()`, `sp.back()`, `sp.faces()`, flat or not), or a selection of faces not all flat on one plane | those faces as they are (finite) | no | yes |
| A curve lying on the target: a projected or intersection curve, an edge selection | the curve itself | no | yes |

- **Plane**: read exactly as `mirror(plane, …)` reads one. A selection of
  planar faces on one plane means that whole plane, past the faces' own
  edges; to cut with a finite flat surface, pass the surface object — or,
  for one piece of a split, its side accessor (`sp.front()`), which always
  stands for the piece as it is. The plane is consumed for display only:
  its quad leaves the screen from the split on, and a later feature may
  take it again.
- **Sketched edge**: an edge of a sketch — a `line()`, `arc()`, `circle()`,
  `ellipse()` or spline, usually a construction edge (`.guide()`). The cut
  is what the edge would sweep if it were extruded out of the sketch both
  ways: a straight line gives the infinite plane that contains it and
  stands normal to the sketch; any curve gives a curved sheet, bounded by
  the curve's ends, so a curve must run all the way across a body to split
  it (a curve that stops inside splits nothing). The sketch is consumed for
  display, as an extrude's profile is — its wires leave the screen from the
  split on and the timeline eye brings them back — while the edge stays
  readable by any later feature. Reach the edge from outside the sketch
  with a hoisted `let`, or return it from the sketch callback
  (`s.geometries.seed`).
- **Surface**: the cutting surface's faces, where they cross the target.
  It stays in the scene — the usual next step is to trim it the other way
  round in a second split. A surface cannot cut itself.
- **Curve**: a curve that lies on the surface it cuts (within the
  kernel's tolerance) — the curves `project(curve, surface)` and
  `intersect(a, b)` build do. A curve drawn near a surface but not on it is
  refused: project it onto the surface first. The curve leaves the screen
  and stays readable.

Surfaces and curves cut surfaces only: given a solid they are a build error
(`split: a surface cuts surfaces, not solids.`), as is a curve with no
target named (the surface it lies on is not known).

## Targets

The bodies to split, solids and surfaces. Without targets every **solid** in
scope is a candidate (inside `part()`, that part's preceding solids); a
surface is split only when named. A body the cut does not divide is left
unchanged: a solid the cut misses or only touches along a face or an edge;
a surface the cut does not run across from rim to rim — or close on itself
inside, cutting a window — such as a curve that stops short, or a slit that
leaves the two sides joined round the other way.

## `keep` and sides

`'both'` (the default) keeps every piece; `'front'` / `'back'` keep one
side. Only bodies the cut actually divides lose pieces.

| Cut | `front` is |
|---|---|
| Plane | the side the plane normal points to; for origin planes +Z for XY, −Y for XZ, +X for YZ |
| Sketched edge | to the right of the edge when you travel it from the sketch's front (edge tangent × sketch normal): for a circle or a closed loop drawn counter-clockwise, the outside |
| Surface | the side the cutting surface's normals point to |
| Curve on the target | to the right of the curve travelled the way it runs, seen from the target's outer side (tangent × the target's normal) — for a closed curve running counter-clockwise on a surface facing you, the outside |

## Naming one piece

The split's own accessors name its pieces, relative to the statement:

| Accessor | Reads |
|---|---|
| `sp.front(...args?)` | every face of each piece kept on the front side |
| `sp.back(...args?)` | every face of each piece kept on the back side |
| `sp.faces(...args?)` | every face of every piece, front side first |

A feature given one of them reads whole pieces: `thicken(2, sp.front())`
uses up the front piece alone, and the others stay with the split. When a
side holds several pieces, narrow it with face filters or indices, as any
bucket accessor takes them: `sp.back(face().farthest('x'))`, `sp.back(0)`.
A side `keep` dropped reads nothing. Through a repeat, `r.instance(k).back()`
names that instance's pieces. The accessors read the pieces as the split made
them: once a later feature reshapes or moves a piece, name it through that
feature. Picking every face of one piece in the app writes these forms, not
a scene-wide `select()`.

There is no offset option: to cut away from a plane, offset the plane
itself — `split(plane('xy', 12))`, `split(plane(select(face()…), -8))`.

A split of solids whose cut crosses none of them builds nothing and reports
`nothing was split` on its row; a split with no solid in scope is an error.
When the targets hold a surface and the cut divides none of them, the row
warns `split: the cut does not divide any of the targets.` and the bodies
stay as they were.

```js
split('xz');                                      // every solid, at the XZ plane
split(p, boss);                                   // one body, at a plane() statement
split(plane(select(face().onPlane('yz', 20)), -8)); // 8 inside the +x face
split('yz', { keep: 'front' }, body);             // keep the +x half only
split(seed, { keep: 'back' }, body);              // along a sketched line, keep the left side
split(ring, { keep: 'front' });                   // outside a counter-clockwise circle — core it out
split('xz', s);                                   // a surface: two surfaces
split(other, { keep: 'back' }, s);                // s cut where the surface `other` crosses it
split(project(sk, s), { keep: 'front' }, s);      // trim s along a curve laid on it
thicken(2, sp.back());                            // one side's pieces, named through the split
```

## Example

```fluid.js
import { extrude, line, split, sketch, translate, xAxis, yAxis } from "fluidcad/core";
import { coincident, distance, horizontal, symmetric, vertical, fix } from "fluidcad/constraints";

sketch("xy", () => {
  const b = line([-40, -30], [40, -30]);
  const r = line([40, -30], [40, 30]);
  const t = line([40, 30], [-40, 30]);
  const l = line([-40, 30], [-40, -30]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(t);
  vertical(l);
  symmetric(b.start(), b.end(), yAxis());
  symmetric(r.start(), r.end(), xAxis());
  distance(b.start(), b.end(), 80);
  distance(r.start(), r.end(), 60);
});
const block = extrude(20);

// Divide the block at the YZ plane. Both pieces stay in place.
const halves = split("yz", block);

// A diagonal construction line on the XY plane defines a second, slanted cut
// through both halves.
let seed;
sketch("xy", () => {
  seed = line([-20, -40], [20, 40]).guide();
  fix(seed.start(), [-20, -40]);
  fix(seed.end(), [20, 40]);
});
const quarters = split(seed, { keep: "back" }, halves);

// Move all retained pieces together 30 units along +Z.
translate([0, 0, 30], quarters);
```

Trimming a surface: a curved wall cut at a plane, then along a curve laid
on it.

```fluid.js
import { arc, extrude, line, plane, project, sketch, split } from "fluidcad/core";
import { fix } from "fluidcad/constraints";

// A curved wall: an arc swept 30 up.
const profile = sketch("xy", () => {
  const a = arc([40, 0], [-40, 0], [0, -30]);
  fix(a.start(), [40, 0]);
  fix(a.end(), [-40, 0]);
  fix(a.center(), [0, -30]);
});
const wall = extrude(30, profile).surface();

// Keep what lies below z = 20.
const lower = split(plane("xy", 20), { keep: "back" }, wall);

// A slanted line drawn beside the wall, laid onto it along the sketch's
// normal: it runs across the wall from end to end, and the split keeps
// the side behind it.
const cutLine = sketch(plane("xz", -40), () => {
  const l = line([-60, 2], [60, 18]);
  fix(l.start(), [-60, 2]);
  fix(l.end(), [60, 18]);
});
const onWall = project(cutLine, lower);
const trimmed = split(onWall, { keep: "back" }, lower);
```

A window cut out of a wall along a ring laid on it, then the disc thickened
on its own: the ring runs counter-clockwise seen from the wall's front, so
its inside is the front side.

```fluid.js
import { circle, extrude, line, plane, project, sketch, split, thicken } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";

const base = sketch("xy", () => {
  const l = line([-30, 0], [30, 0]);
  fix(l.start(), [-30, 0]);
  fix(l.end(), [30, 0]);
});
const wall = extrude(30, base).surface();

// A ring drawn in front of the wall, laid onto it.
const ring = sketch(plane("xz", -20), () => {
  const c = circle([0, 15], 24);
  fix(c.center(), [0, 15]);
  diameter(c, 24);
});
const opened = split(project(ring, wall), wall);   // a disc and the wall with a hole

// The disc alone becomes a 2 thick plug; the wall with the hole stays the split's.
const plug = thicken(2, opened.front());
```

`split()` returns a [[api/types/split]].
