---
id: api/split
title: split(cut, ...targets?).keep(side?)
summary: Splits solids, or divides faces — the targets decide. Solid targets (or none, for every solid in scope) are cut into pieces at a plane — an origin plane, a plane() statement, a planar face — or along a sketched edge's sweep. Face targets — a face selection, faces of solids or of surfaces, or a surface whole — are divided along the cut, which may also be another surface or a curve lying on the faces; a solid's faces are divided in place, a surface falls apart into surfaces where the cut parts it. .keep('front' | 'back') keeps one side (a trim for surfaces).
tags: [api, 3d, modify, surface, trim]
symbols: [split]
seeAlso: [api/types/split, api/plane, api/mirror, api/remove, api/select, api/projected-curve, api/intersection-curve, api/thicken, concepts/curves-and-surfaces]
---

# split

Imported from `fluidcad/core`.

```ts
split(cut: PlaneLike | SceneObject, ...targets?: SceneObject[]).keep(side?: 'both' | 'front' | 'back')
split(edge: Geometry, ...targets?: SceneObject[]).keep(side?)
```

`split()` does one of two things, and its targets decide which:

| Targets | Mode | What happens |
|---|---|---|
| none, or solids (the features that built them) | **solid** | each solid the cut crosses is cut into the pieces either side, every piece a solid of its own, capped where the cut went |
| faces — a face selection (`block.endFaces()`, `select(face()…)`, `sp.front()`), or a surface (all of its faces) | **face** | the cut divides those faces alone: a solid stays one solid, its faces divided in place; a surface falls apart into the surfaces either side where the cut parts it, and stays one surface, its faces divided, where it does not |

Solids and faces in one split are a build error
(`split: the targets mix solids with faces or surfaces.`): split them in
two statements. A target holding neither (a curve) is refused too.

The split statement holds what it made — the solid pieces, the solid with
its faces divided, the surfaces — and a later feature naming the split
(`translate(v, s)`, `fillet(2, …)` on its edges, `thicken(2, s)`,
`remove(s)`) reads all of it; a `.scope()` follows it too. A variable that
named a body before the split leads to what the split made of it.

## The cut

| `cut` | Cuts with | Solid mode | Face mode |
|---|---|---|---|
| `'xy'`, `'xz'`, `'yz'`, a `plane()` statement, a planar face selection | an infinite plane | yes | yes |
| A sketched edge | the surface it sweeps out of its sketch, both ways | yes | yes |
| A surface (an object that built one), a split's whole pieces (`sp.front()`, `sp.back()`, `sp.faces()` of a split that cut solids or divided a surface whole, flat or not), or a selection of faces not all flat on one plane | those faces as they are (finite) | no | yes |
| A curve lying on the target faces: a projected or intersection curve, an edge selection | the curve itself | no | yes |

- **Plane**: read exactly as `mirror(plane, …)` reads one. A selection of
  planar faces on one plane means that whole plane, past the faces' own
  edges; to cut with a finite flat surface, pass the surface object — or,
  for one piece of a split, its side accessor (`sp.front()`), which stands
  for the piece as it is when the split made whole pieces (it cut solids,
  or divided a surface whole). A split that divided a solid's faces, or
  only some faces of a surface, names faces with its accessors: a flat set
  of them is its plane, as any planar face selection. The plane is
  consumed for display only:
  its quad leaves the screen from the split on, and a later feature may
  take it again.
- **Sketched edge**: an edge of a sketch — a `line()`, `arc()`, `circle()`,
  `ellipse()` or spline, usually a construction edge (`.guide()`). The cut
  is what the edge would sweep if it were extruded out of the sketch both
  ways: a straight line gives the infinite plane that contains it and
  stands normal to the sketch; any curve gives a curved surface, bounded by
  the curve's ends, so a curve must run all the way across a body to split
  it (a curve that stops inside splits nothing). The sketch is consumed for
  display, as an extrude's profile is — its curves leave the screen from the
  split on and the timeline eye brings them back — while the edge stays
  readable by any later feature. Reach the edge from outside the sketch
  with a hoisted `let`, or return it from the sketch callback
  (`s.geometries.seed`).
- **Surface**: the cutting surface's faces, where they cross the target
  faces. It stays in the scene — the usual next step is to trim it the
  other way round in a second split. A surface cannot cut itself.
- **Curve**: a curve that lies on the faces it divides (within the
  kernel's tolerance) — the curves `project(curve, faces)` and
  `intersect(a, b)` build do. A curve drawn near the faces but not on them
  is refused: project it onto them first. The curve leaves the screen and
  stays readable.

A surface or a curve parts no solid: given solids to cut it is a build
error (`split: a surface cuts surfaces, not solids.`) — name the solid's
faces instead to divide them. A curve with no target named is refused too
(the faces it lies on are not known).

## Targets

Without targets every **solid** in scope is cut (inside `part()`, that
part's preceding solids); a surface is divided only when named. Named
targets are read wherever the features since left their bodies.

What the cut does not divide is left unchanged: a solid it misses or only
touches along a face or an edge; faces it misses, stops short inside, or
only runs along the edges of. When dividing faces and none is divided, the
row warns `split: the cut does not divide any of the targets.`; a split of
solids whose cut crosses none of them reports `nothing was split` as an
error, and a split with no solid in scope is an error.

Only the named faces are divided — the faces round them just take the new
vertices where the cut meets a shared edge. Dividing a solid's faces leaves
the same material with more faces, each piece keeping its face's colour; a
later feature can take one piece (`extrude(5, sp.front())` adds over that
half only). A surface falls apart along the cut where the cut parts it —
including along an existing edge lying on the cut (a plane through a tube's
seam) — and stays one surface, its faces divided, where it does not (a slit
across one wall of a tube, a cut that ends at an edge two divided faces
still share).

## `.keep()` and sides

`.keep('both')` (the default) keeps everything; `.keep('front')` /
`.keep('back')` keep one side:

- solid mode: the pieces on the other side are dropped;
- face mode, a surface: the pieces of its named faces on the other side are
  removed and what is left regroups into surfaces — a trim;
- face mode, a solid's faces: refused — removing faces would open the solid
  (`split: .keep('front') would remove faces of a solid, which would open
  it.`). Split the solid itself to cut it.

The options object `split(cut, { keep: 'front' }, ...targets)` still builds
but is deprecated; write `.keep()`. Naming two different sides through both
is an error.

| Cut | `front` is |
|---|---|
| Plane | the side the plane normal points to; for origin planes +Z for XY, −Y for XZ, +X for YZ |
| Sketched edge | to the right of the edge when you travel it from the sketch's front (edge tangent × sketch normal): for a circle or a closed loop drawn counter-clockwise, the outside |
| Surface | the side the cutting surface's normals point to |
| Curve on the target | to the right of the curve travelled the way it runs, seen from the faces' outer side (tangent × the face's normal) — for a closed curve running counter-clockwise on a face facing you, the outside. A curve projected along a direction is seen along that direction instead, as its sketch is: the same side is front on the near and the far side of a body |

## Naming what it made

The split's own accessors name what it made, relative to the statement:

| Accessor | Solid mode | Face mode |
|---|---|---|
| `sp.front(...args?)` | every face of each piece on the front | the pieces of the named faces on the front |
| `sp.back(...args?)` | every face of each piece on the back | the pieces of the named faces on the back |
| `sp.faces(...args?)` | every face of every piece, front first | every piece of the named faces: front, back, then those the cut never reached |

For a surface split whole, the face-mode buckets are every face of each
surface it fell into, so `thicken(2, sp.front())` uses up the front piece
alone and the others stay with the split. A named face the cut never
reached counts on the side of the divided pieces it is joined to. Narrow a
side with face filters or indices, as any bucket accessor takes them:
`sp.back(face().farthest('x'))`, `sp.back(0)`. A side `.keep()` dropped
reads nothing. Through a repeat, `r.instance(k).back()` names that
instance's pieces. The accessors read what the split made as it made it:
once a later feature reshapes or moves a piece, name it through that
feature. Picking every face of one surface piece in the app writes these
forms, not a scene-wide `select()`.

There is no offset option: to cut away from a plane, offset the plane
itself — `split(plane('xy', 12))`, `split(plane(select(face()…), -8))`.

```js
split('xz');                                      // every solid, at the XZ plane
split(p, boss);                                   // one solid, at a plane() statement
split(plane(select(face().onPlane('yz', 20)), -8)); // 8 inside the +x face
split('yz', body).keep('front');                  // keep the +x half only
split(seed, body).keep('back');                   // along a sketched line, keep the left side
split(ring).keep('front');                        // outside a counter-clockwise circle — core it out
split('yz', block.endFaces());                    // the block's top divided in place
split(project(sk, block.endFaces()), block.endFaces()); // a curve laid on the top divides it
split('xz', s);                                   // a surface: two surfaces
split(other, s).keep('back');                     // s trimmed where the surface `other` crosses it
split(project(sk, s), s).keep('front');           // trim s along a curve laid on it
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
const quarters = split(seed, halves).keep("back");

// Move all retained pieces together 30 units along +Z.
translate([0, 0, 30], quarters);
```

Dividing a solid's face: a ring laid on a cylinder's top divides the top
in place, and the disc inside it is extruded on its own. The ring runs
counter-clockwise seen from above, so its inside is the back side.

```fluid.js
import { circle, extrude, plane, project, sketch, split } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";

const base = sketch("xy", () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});
const post = extrude(20, base);

const ring = sketch(plane("xy", 40), () => {
  const c = circle([0, 0], 24);
  fix(c.center(), [0, 0]);
  diameter(c, 24);
});
const top = split(project(ring, post.endFaces()), post.endFaces());

// The post is still one solid; its top is now a disc and the ring round it.
const boss = extrude(6, top.back());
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
const lower = split(plane("xy", 20), wall).keep("back");

// A slanted line drawn beside the wall, laid onto it along the sketch's
// normal: it runs across the wall from end to end, and the split keeps
// the side behind it.
const cutLine = sketch(plane("xz", -40), () => {
  const l = line([-60, 2], [60, 18]);
  fix(l.start(), [-60, 2]);
  fix(l.end(), [60, 18]);
});
const onWall = project(cutLine, lower);
const trimmed = split(onWall, lower).keep("back");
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
