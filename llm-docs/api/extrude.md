---
id: api/extrude
title: extrude(distance, target?)
summary: Pulls the last sketch (or an explicit one) along the sketch plane normal. Auto-fuses with any solid it touches. With .surface() it sweeps the profile's curves without filling them and leaves a surface, so an open profile works.
tags: [api, solid, surface, primitive, 3d]
symbols: [extrude]
seeAlso: [api/sketch, api/cut, api/fillet, api/curve, api/types/extrude, api/types/swept-surface, concepts/last-selection, concepts/curves-and-surfaces]
---

# extrude

Imported from `fluidcad/core`.

```ts
extrude(target?: SceneObject)                 // default distance (25)
extrude(distance: number, target?)
extrude(distance1, distance2, target?)        // two distances → asymmetric extrude
extrude(distance, ...profiles)                // several profiles, with .surface()
extrude(distance1, distance2, ...profiles)
extrude(face, target?)                        // extrude up to a face
extrude("first-face", ...filters, target?)    // up to nearest intersecting face
extrude("last-face", ...filters, target?)     // up to farthest intersecting face
```

Returns `Extrude` (extends `BooleanOperation`). Pulls the last sketch along
its plane normal. With no `target`, auto-fuses with anything it touches.

The profile must enclose a region: the solid is filled from the regions the
sketch's curves close. For a profile that is open, use `.thin(t)` for a wall
along it, or `.surface()` for a surface (see [Surface mode](#surface-mode)).

`target` is a sketch, or — after a distance or an up-to-face target — a
planar face selection, swept as it stands with no sketch in between:
`extrude(10, e.endFaces())`, `extrude(10, select(face().onPlane("xy", 30)))`.
A face target takes no `.thin()` or `.region()`. A face selection
passed alone is the up-to-face target, not the profile.

## Chain methods

- `.symmetric()` — the distance is shared equally between the two sides of the sketch plane; `extrude(30).symmetric()` runs 15 each way.
- `.draft(angle | [start, end])` — taper. Positive expands outward, negative tapers inward.
- `.endOffset(d)` — shift the end face by `d` along the extrusion direction.
- `.thin(offset)` / `.thin(o1, o2)` — thin-walled solid from the profile edges.
- `.drill(bool)` — `true` (default) treats inner closed regions as holes.
- `.region(...names)` — restrict to particular regions of a multi-region sketch, by the names their `region()` declarations gave them inside the sketch callback: `region('ring', outer)` declares the ring whose outer loop is the circle `outer` (holes never count), `region('crescent', a, far(b))` the region inside `a` and outside `b` (`far()` = the far side of that edge), `region('plate', b, r, t, l)` the rectangle those four lines close; then `extrude(20, s).region('ring')`. One edge of a statement that draws several is `s.edge(i)` (`cp.edge(1)`, one instance of a copy), and regions that still read the same take a corner, `crossing(a, b, n)`. See [[api/region]]. A name nobody declared, or a declaration whose entities bound several regions, fails the feature with the candidates in its error. `.region()` with no names builds nothing and lists every region in the feature's `regions` parameter (`get_scene_summary`), with the name of the declaration describing each when one exists.
- `.add()` / `.new()` / `.remove()` / `.scope(...)` — boolean scope controls.
- `.surface()` — makes a surface instead of a solid. See [Surface mode](#surface-mode).

## Direct accessors

```js
const e = extrude(30);
e.startFaces(); e.endFaces(); e.sideFaces();
e.startEdges(); e.endEdges(); e.sideEdges();
e.internalFaces(); e.internalEdges();
e.capFaces(); e.capEdges();   // for thin extrudes from open profiles
```

Each accessor takes numeric indices and/or `FaceFilterBuilder` /
`EdgeFilterBuilder` to scope the selection:

```js
e.sideFaces(0);                     // first side face
e.sideFaces(face().cylinder());     // only cylindrical side faces
e.endEdges(0, 2);                   // by index
```

## Examples

```fluid.js
import { circle, extrude, line, origin, select, sketch, xAxis, yAxis } from "fluidcad/core";
import { face } from "fluidcad/filters";
import { coincident, diameter, distance, horizontal, symmetric, vertical } from "fluidcad/constraints";

sketch("xy", () => {
  const b = line([-50, -30], [50, -30]);
  const r = line([50, -30], [50, 30]);
  const t = line([50, 30], [-50, 30]);
  const l = line([-50, 30], [-50, -30]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(t);
  vertical(l);
  symmetric(b.start(), b.end(), yAxis());   // bottom side centred on Y (and horizontal)
  symmetric(r.start(), r.end(), xAxis());   // right side centred on X (and vertical)
  distance(b.start(), b.end(), 100);
  distance(r.start(), r.end(), 60);
});
extrude(30);  // simple box

sketch("xy", () => {
  const c = circle([0, 0], 50);
  coincident(c.center(), origin());
  diameter(c, 50);
});
extrude(30).symmetric().draft(5);   // bidirectional tapered cylinder

sketch("xy", () => {
  const tube = circle([80, 0], 30);
  horizontal(origin(), tube.center());
  distance(origin(), tube.center(), 80);
  diameter(tube, 30);
});
extrude(20).thin(-2);               // thin-walled tube (2mm inward), 20 tall

sketch("xy", () => {
  const boss = circle([0, 0], 20);
  coincident(boss.center(), origin());
  diameter(boss, 20);
});
const target = select(face().onPlane("xy", 30));
extrude(target);                    // extrude up to the box's top face
```

## Surface mode

```ts
extrude(distance, target?).surface()              // returns SweptSurface
extrude(distance1, distance2, target?).surface()
```

`.surface()` sweeps the profile's **curves** along the same direction
without filling them. The result is a surface: a body of faces with no
inside. It takes no arguments, and its place in the chain does not matter.

```fluid.js
import { sketch, line, extrude } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

// An open profile: three lines that enclose nothing.
sketch("xy", () => {
  const a = line([0, 0], [30, 0]);
  const b = line([30, 0], [30, 20]);
  const c = line([30, 20], [60, 20]);
  fix(a.start(), [0, 0]);
  fix(a.end(), [30, 0]);
  coincident(a.end(), b.start());
  fix(b.end(), [30, 20]);
  coincident(b.end(), c.start());
  fix(c.end(), [60, 20]);
});

const wall = extrude(20).surface();   // one surface of three flat faces
```

| Aspect | In surface mode |
|---|---|
| Profile | Every curve of the sketch, construction geometry left out. Open and closed chains both work. Nothing is filled: a closed rectangle gives a four-sided tube with no caps, a circle a cylinder wall. |
| Other profiles | After the distance, `target` may also be one statement of a sketch (`extrude(20, s.geometries.arc)`), a flat curve object (a `curve(…)`, a `bridge(…)`, an offset or projected curve), the edge accessor of a feature (`extrude(5, box.endEdges())`), or a selection of edges (`extrude(5, select(edge().onPlane("xy", 10)))`). A body's edges stay the body's: it is not changed or hidden. |
| Single entities of a sketch | To extrude some curves of a sketch and leave the rest, return them from the sketch callback (`return { l1, sp1 }`) and give each as a profile: `extrude(20, s.geometries.l1, s.geometries.sp1).surface()`. Only those curves are swept and taken off the screen; the other curves of the sketch stay drawn. The entity and its sketch stay readable: a later statement can take the same entity, or the whole sketch, again. A construction entity (`.guide()`) has no curve to sweep. |
| Several profiles | After the distance(s), as many profiles as needed, one argument each, of any of the kinds above: `extrude(20, s, bridgeCurve, box.endEdges()).surface()`. Their curves are read as ONE profile: curves of different arguments that meet end to end are chained into one surface (a sketch's two open curves and the `bridge(…)` drawn between their ends give one surface), and an edge two arguments hold counts once. Prefer this to one extrude per curve when the curves belong together. |
| Direction | The normal of the sketch plane, the same way the solid of that sketch goes. For a curve or edges that are not sketch geometry: the normal of the plane they lie in, the one that points up (+z; for a vertical plane toward +y, else +x). Use a negative distance to go the other way. Among several profiles a sketch leads: every curve, flat or not, goes the way the sketch faces; with no sketch among them, all the curves together must lie in one plane. |
| Result | One surface per connected chain of curves, each with one face per curve (curves that meet tangentially keep a face each). Always a body of its own: a solid in its way is neither fused with nor cut. |
| Works with | `.symmetric()`, two distances, `.endOffset()`, a negative distance, `.new()`. The surface covers what the solid of the same statement covers. |
| Refused | `.thin()`, `.draft()`, `.drill()`, `.region()`, `.add()`, `.remove()`, `.scope()`, `cut(…)`, an extrude up to a face, a face as the target |

Curves that touch without sharing an end stay separate chains: a rectangle
with a line across it gives a tube and a ribbon, and a line that ends on a
circle gives a cylinder and a ribbon. Three or more curve ends at one point
are a fork, which is refused.

The sketch is hidden once extruded, as for a solid, and later features can
still read it.

### Accessors of a surface

`.surface()` answers a `SweptSurface` (see [[api/types/swept-surface]]):

| Accessor | Holds |
|---|---|
| `sideFaces()`, `faces()` | every face of the surface |
| `startEdges()` | the edges at the profile's first position: on the sketch plane for one distance |
| `endEdges()` | the edges at the profile's last position: at the distance |
| `sideEdges()` | the edges the profile's vertices trace: the seams between faces and, for an open profile, its two free sides. A closed profile has as many as it has corners; a circle has none (its seam is not an edge) |
| `boundaryEdges()` | the open rim: for an open profile the start, the end and the two free sides; for a closed one the two end loops |

With `.symmetric()` or two distances the start is the end that lies along
the normal (`+d/2`, or the first distance) and the end the one against it,
the same sides a solid's `startFaces()` and `endFaces()` are on.

Each takes indices or filters, as on a solid: `s.sideFaces(0)`,
`s.boundaryEdges(edge().line())`. The faces, the start edges and the end
edges come in the profile's order, the order its curves were drawn in, so
`sideFaces(i)`, `startEdges(i)` and `endEdges(i)` belong to the same curve;
the side edges follow its vertices. A solid extrude answers nothing for
`faces()` and `boundaryEdges()`.

### Errors

| Situation | Message |
|---|---|
| An open profile without `.surface()` (a solid has nothing to fill) | `extrude: the profile is open, so it encloses nothing to fill.` Hint: `Close the profile, use .thin(t) for a wall, or .surface() for a surface.` |
| The same for `cut(…)` | `cut: the profile is open, so it encloses nothing to cut with.` Hint: `Close the profile, or use .thin(t) to cut a slot along it.` |
| `.surface()` with `.thin()`, `.draft()`, `.drill()` or `.region()` | `extrude: .thin() does not apply to a surface.` Hint: `Take .thin() out, or take .surface() out to make a solid.` |
| `.surface()` with `.add()`, `.remove()` or `.scope()` | `extrude: a surface is always a separate body; remove .add().` |
| `cut(…).surface()` | `cut: a cut takes material away, so it cannot make a surface.` Hint: `Use extrude(…).surface() for a surface.` |
| `.surface()` on an extrude up to a face | `extrude: extruding a surface up to a face is not supported.` Hint: `Give a distance instead: extrude(d).surface().` |
| `.surface()` with a face target | `extrude: .surface() extrudes curves; the profile is a face selection.` Hint: `Pick its edges, for example edge().boundaryOf(…).` |
| `.surface()` with a solid or a surface as the target | `extrude: the profile is a solid; pick the edges to use.` Hint: `Select the edges, for example select(edge().from(…)), or draw the curve in a sketch.` |
| The profile has no curve (an empty sketch, only construction geometry) | `extrude: the profile has no curves to extrude.` Hint: `Draw the profile in a sketch, or give a curve or a selection of edges.` |
| The profile forks | `extrude: the profile branches at (x, y, z); a curve cannot fork.` Hint: `Remove one of the curves that meet there, or use each branch on its own.` |
| A curve or edges that lie in no plane (a helix) | `extrude: the profile does not lie in a plane, so it has no extrude direction.` Hint: `Sweep it along a line, which gives the direction: sweep(path, profile).surface().` |
| A straight line that is not sketch geometry | `extrude: the profile is a straight line, which lies in many planes, so it has no extrude direction.` Hint: `Draw the line in a sketch, whose plane gives the direction, or sweep it along another line: sweep(path, profile).surface().` |
| A distance of zero, or an end offset that leaves nothing | `Cannot extrude by a zero distance` (as for a solid) |
| A target of curves without `.surface()` | `extrude: the source has no face to extrude.` Hint: `Give a sketch or planar faces, or add .surface() to extrude its curves as a surface.` |
| Several profiles without `.surface()` | `extrude: 2 profiles are given; a solid takes one.` Hint: `Add .surface() to extrude their curves into surfaces, or write one extrude per profile.` |
| Several profiles drawn in sketches that do not face the same way (one on `"xy"`, one on `"xz"`) | `extrude: the profiles are drawn in sketches that face different ways, so they have no one extrude direction.` Hint: `Write one extrude per sketch.` |

The refusals name the first call that does not fit, whatever the order of
the chain: `extrude(20).surface().thin(1)` and `extrude(20).thin(1).surface()`
fail the same way.

### Example: a tube, both ways from the plane, and its rim

```fluid.js
import { sketch, line, extrude, origin } from "fluidcad/core";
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

// Four faces around the rectangle, 15 above the plane and 15 below, open at both ends.
const tube = extrude(30).symmetric().surface();

const wall = tube.sideFaces(0);                    // one wall
const rims = tube.boundaryEdges(edge().line());    // the two end loops: eight straight edges
const top = tube.startEdges();                     // the loop 15 above the plane
```

### Example: a surface from a curve object and from the edges of a body

```fluid.js
import { sketch, line, extrude, plane, curve, origin } from "fluidcad/core";
import { coincident, distance, horizontal, vertical, fix } from "fluidcad/constraints";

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
const box = extrude(10);

// The top rim of the box, extruded 5 further up: a collar standing on the box.
// The box is left as it was.
const collar = extrude(5, box.endEdges()).surface();

// A curve object 30 above the plane: an L of two lines joined into one curve.
const bend = sketch(plane("xy", 30), () => {
  const a = line([60, 0], [80, 0]);
  const b = line([80, 0], [80, 20]);
  fix(a.start(), [60, 0]);
  fix(a.end(), [80, 0]);
  coincident(a.end(), b.start());
  fix(b.end(), [80, 20]);
});
const path = curve(bend);

// It lies in a horizontal plane, so it is extruded straight up; -8 goes down.
const fence = extrude(-8, path).surface();
```

See [[api/fillet]] for follow-up edge filleting, [[api/sketch]] for sketch
inputs, [[api/curve]] for joining curves into one, and
[[concepts/last-selection]] for the implicit consumption model.
