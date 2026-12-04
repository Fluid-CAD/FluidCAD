---
id: api/thicken
title: thicken(thickness, surfaces)
summary: Gives a surface a thickness and so turns it into a solid — the way from a surface back to a solid. Make a surface (an extrude, revolve, sweep or loft with .surface(), an imported surface), then thicken it. The solid is added to the model like an extrude's, or cut out of it with .remove(), or kept apart with .new(); .symmetric() thickens half to each side. Faces of a solid can be thickened too.
tags: [api, 3d, surface, solid]
symbols: [thicken]
seeAlso: [api/extrude, api/revolve, api/sweep, api/loft, api/shell, api/booleans, api/select, api/load, api/types/thicken, concepts/curves-and-surfaces]
---

# thicken

Imported from `fluidcad/core`. Written outside a sketch.

```ts
thicken(thickness, surfaces): IThicken
  .symmetric()                       // half the thickness to each side
  .add() | .new() | .remove()        // the operation, as on an extrude (default .add())
  .scope(...solids)                  // what it combines with
```

The workflow: make a surface, then give it a thickness.

```fluid.js
import { sketch, line, extrude, thicken } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

// An open profile: two lines meeting at a corner.
const profile = sketch("xy", () => {
  const a = line([0, 0], [40, 0]);
  const b = line([40, 0], [40, 25]);
  fix(a.start(), [0, 0]);
  fix(a.end(), [40, 0]);
  coincident(a.end(), b.start());
  fix(b.end(), [40, 25]);
});

const wall = extrude(15, profile).surface();   // a surface of two faces
const plate = thicken(2, wall);                  // a solid 2 thick, its corner mitred
```

`wall` is used up: the solid takes its place, and `wall` used by a later
statement now stands for the solid (`translate(…, wall)` moves it).

## Arguments

| Argument | Accepts |
|---|---|
| `thickness` | A length or a parameter, not zero. Positive goes along the faces' normals, negative against them. |
| `surfaces` | A surface (the object that built it: `extrude(…).surface()`, a `load()` of a STEP surface), a selection of faces of a surface or of a solid (`select(face()…)`, `box.sideFaces()`), a solid's face accessor, or a list of those: `thicken(2, [s1, s2])`. |

Edges, a curve or a sketch are refused: give faces. A whole solid is
refused too — its faces close on themselves, with no rim to thicken from;
give some of its faces.

## Which side

Positive goes the way the faces' normals point, negative the other way:

- **A face of a solid**: its normal points out of the material, so a
  positive thickness grows outward.
- **A surface**: its faces' normals as they were made. For a surface
  extruded from a sketch, positive goes to the left of each curve as it was
  drawn, seen from the end the extrusion goes to: a line drawn from
  `[0, 0]` to `[20, 0]` and extruded along +Z thickens toward +Y. An
  imported surface's normals are whatever the file gave it.

The preview in the dialog shows the side. To go the other way, change the
sign; to straddle the surface, use `.symmetric()`.

## Options (chained methods, in any order)

| Method | Meaning |
|---|---|
| `.symmetric()` | Half the thickness to each side of the surface. The sign no longer matters. |
| `.add()` | The default: the solid is fused with the solids it touches. |
| `.new()` | The solid is kept apart, a body of its own. |
| `.remove()` | The solid is cut out of the solids it passes through, leaving none of its own: a slot the shape of the surface. |
| `.scope(...solids)` | Combine (or cut) with these solids only. |

## What happens to the input

| Input | After thickening |
|---|---|
| A whole surface | Used up: the solid replaces it, and the surface's variable now names the solid (with `.remove()`, nothing: the surface became a void). A colour painted on the surface stays on the solid's start faces when the solid stands on its own (`.new()`, or nothing to fuse with); a fused or symmetric solid does not keep it. |
| Faces of a solid, or some faces of a surface | Left as they are. The solid is built on a copy of the faces. |

Faces that meet smoothly thicken face by face. Where faces meet at a sharp
edge, the thickened faces are extended or trimmed to meet again, so the
corner is mitred: an L outside its corner gets the square the two legs
meet in, inside it the legs are cut back where they meet. A free-form face
that cannot be extended far enough (a lofted wall round a flat bottom,
thickened outward) gets a rounded outside corner instead, its radius the
thickness.

Several surfaces in one statement (`thicken(2, [s1, s2])`) are
thickened each on its own, and the solids are then added together. Where
two meet smoothly (a lid tangent to the wall it closes), or overlap once
thickened (both thickened into the corner they make), they become one
solid; surfaces apart stay one solid each. Where two meet at a sharp edge
and are thickened away from it (a box's walls and a flat lid on its rim,
both outward), their solids would only touch along that edge, which makes
no one solid: the statement is refused. Thicken toward the inside of the
corner, or each surface in its own statement; `.new()` keeps them apart.

## The result

Accessors, as on an extrude:

| Accessor | Holds |
|---|---|
| `startFaces()` | the faces on the surface's side (with `.symmetric()`, half the thickness behind it) |
| `endFaces()` | the faces on the offset side |
| `sideFaces()` | the wall round the rim |
| `startEdges()`, `endEdges()`, `sideEdges()` | the edges of the start and end faces, and the wall's edges between them |

After a fuse they name the faces of the fused solid: a start face that lay
on the solid it was fused with names the face it merged into.

## Thickening faces of a solid

```fluid.js
import { sketch, line, extrude, thicken } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

sketch("xy", () => {
  const a = line([0, 0], [40, 0]);
  const b = line([40, 0], [40, 20]);
  const c = line([40, 20], [0, 20]);
  const d = line([0, 20], [0, 0]);
  fix(a.start(), [0, 0]);
  fix(a.end(), [40, 0]);
  coincident(a.end(), b.start());
  fix(b.end(), [40, 20]);
  coincident(b.end(), c.start());
  fix(c.end(), [0, 20]);
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
});
const box = extrude(10);

// A 1 mm skin round the four walls, outward, as a body of its own.
const skin = thicken(1, box.sideFaces()).new();
```

The box is left as it was; `skin` is a separate solid.

## Cutting with a thickened surface

```fluid.js
import { sketch, line, extrude, thicken, plane } from "fluidcad/core";
import { coincident, fix } from "fluidcad/constraints";

sketch("xy", () => {
  const a = line([0, 0], [60, 0]);
  const b = line([60, 0], [60, 30]);
  const c = line([60, 30], [0, 30]);
  const d = line([0, 30], [0, 0]);
  fix(a.start(), [0, 0]);
  fix(a.end(), [60, 0]);
  coincident(a.end(), b.start());
  fix(b.end(), [60, 30]);
  coincident(b.end(), c.start());
  fix(c.end(), [0, 30]);
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
});
const block = extrude(10);

// A slanted surface through the block, from below it to above it.
const path = sketch(plane("xy", -2), () => {
  const l = line([10, 5], [50, 25]);
  fix(l.start(), [10, 5]);
  fix(l.end(), [50, 25]);
});
const blade = extrude(14, path).surface();

// A 3 mm slot the shape of the surface, centred on it.
thicken(3, blade).symmetric().remove();
```

## Errors

| Situation | Message (hint) |
|---|---|
| Thickness 0 | `thicken: the thickness is zero.` (`Give a thickness, positive or negative.`) |
| The thickness reaches past the surface's tightest bend on the side it grows to (the inside of a curve tighter than the thickness) | `thicken: the thickness is larger than the surface's tightest bend allows on this side.` (`Use a smaller thickness, the other side, or .symmetric().`) |
| A closed surface (no rim) | `thicken: the surface is closed, so thickening it would enclose a void.` (`To make it a solid body, this needs a tool that is not available yet.`) |
| A whole solid | `thicken: a whole solid has no open rim to thicken from.` (`Give some of its faces, for example b.sideFaces(), or a surface.`) |
| Several surfaces meeting at a sharp edge, added, thickened away from it so that their solids only touch along it | `thicken: the surfaces meet at a sharp edge; thickened outward they only touch along it.` (`Thicken toward the inside (a negative thickness), or thicken each surface in its own statement.`); with a negative thickness, `inward` and `the outside (a positive thickness)` |
| The kernel made no sound solid | `thicken: could not build a solid from this surface (…what was wrong…).` (`Try the other side, a smaller thickness, or thicken the surface's faces in smaller groups.`) |
| Edges, a curve or a sketch | `thicken is an edge selection; it needs faces.` (or `a curve`, `a sketch`) |
| `.thin()`, `.draft()`, `.drill()`, `.region()`, `.endOffset()` | `thicken: .thin() does not apply.` (`Take .thin() out.`) |
| `.surface()` | `thicken: .surface() is not supported.` |
| `.remove()` with no solid in scope | `thicken has nothing to remove — no solid is in scope. …` |
