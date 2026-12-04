---
id: api/delete-face
title: deleteFace(...faces)
summary: Removes faces from a solid or a surface. Heal (default) extends the faces around the gap until they close it, taking a fillet, hole, boss or pocket away without touching the history before it — select every face of the feature. .mode('cap') closes each opening with one new face; .mode('open') leaves it open, so a solid becomes a surface whose rim boundaryEdges() answers.
tags: [api, 3d, surface, modifier, defeature, heal]
symbols: [deleteFace]
seeAlso: [api/fill, api/thicken, api/remove, api/shell, api/select, api/face-filter, api/types/delete-face, concepts/curves-and-surfaces]
---

# deleteFace

Imported from `fluidcad/core`. Written outside a sketch.

```ts
deleteFace(...faces): IDeleteFace
  .mode('heal' | 'cap' | 'open')   // what happens to the gap; default 'heal'
  .capFaces()                      // the new faces (cap mode)
  .boundaryEdges()                 // the rim left open (open mode)
```

`faces` are selections of faces of solids or surfaces: `select(face()…)`,
an accessor such as `e.endFaces()`, or lists of those. With none given, the
`select(…)` written just before is used. The faces may belong to several
bodies; each body is treated on its own.

The body is changed in place in the model's history, as a fillet changes
it: the feature that held it holds nothing any more, `deleteFace` holds the
result, and the first feature's variable still reaches it (`color("red", e)`
paints what `e` became). Faces that stay keep their colours.

| Mode | What happens | Result |
|---|---|---|
| `'heal'` (default) | The faces are removed and the faces around them are extended until they close the gap. | The same solid without the feature. Solids only. |
| `'cap'` | The faces are removed and each opening is closed with one new face through its rim: its plane where the rim is flat, else a surface fitted to it. | The same kind of body: a solid stays a solid, a surface a surface. |
| `'open'` | The faces are removed and nothing replaces them. | A solid becomes a surface; a surface may fall into several. |

## Heal

Heal takes a feature away as if it had never been built: a fillet, a
chamfer, a hole, a boss, a pocket. **Select the whole feature** — every
face of it. The faces around it are grown until they meet; when only part
of a feature is selected, they cannot meet, and the statement is refused,
saying how many of the selected faces could not be removed and where.
Nothing is ever half removed. A filter such as `face().cylinder(20)`
picks a whole hole; `face().notPlanar()` the fillets of a block.

```fluid.js
import { circle, cut, deleteFace, extrude, origin, plane, select, sketch } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";
import { face } from "fluidcad/filters";

const disc = sketch("xy", () => {
  const c = circle([0, 0], 80);
  coincident(c.center(), origin());
  diameter(c, 80);
});
extrude(10, disc);
sketch(plane("xy", 10), () => {
  const c = circle([0, 0], 20);
  coincident(c.center(), origin());
  diameter(c, 20);
});
cut();                                           // a hole through the plate

deleteFace(select(face().cylinder(20)));         // heal: the plate without the hole
```

A face whose neighbours run parallel (one side of a box) has nothing to
heal into: use `'cap'` or `'open'`, or [[api/remove]] for the whole body.

## Cap

Each opening the faces leave is closed by one new face through its rim, in
position with the faces around it. A through hole's wall leaves two
openings and gets two caps. The caps are faces of their own, answered by
`capFaces()`; they are not merged into a coplanar face beside them.

```fluid.js
import { circle, color, cut, deleteFace, extrude, origin, plane, select, sketch } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";
import { face } from "fluidcad/filters";

const disc = sketch("xy", () => {
  const c = circle([0, 0], 80);
  coincident(c.center(), origin());
  diameter(c, 80);
});
extrude(10, disc);
sketch(plane("xy", 10), () => {
  const c = circle([0, 0], 20);
  coincident(c.center(), origin());
  diameter(c, 20);
});
cut();

const plugged = deleteFace(select(face().cylinder(20))).mode("cap");
color("red", plugged.capFaces());                // a flat plug at each end of the hole
```

A rim that is not flat gets a fitted surface: the cap of a straight fillet
passes through the fillet's arcs at its ends, so it bulges much as the
fillet did. A band of faces between two rims — a round fillet on a
circular edge — leaves two rims no one face closes, and is refused: heal
it, or open it and close the gap with [[api/fill]] or [[api/loft]].

## Open

Nothing replaces the faces. A solid becomes a surface of the faces left
(one surface per connected set of them), with the faces exactly as they
were; `boundaryEdges()` answers the rim. This is how a solid is opened to
be worked on as a surface: fill the rim with another shape, and the fill
is joined to the surface along the rim, closing it into a solid again once
no opening is left.

```fluid.js
import { circle, deleteFace, extrude, fill, origin, sketch } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

const ring = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const can = extrude(30, ring);

const opened = deleteFace(can.endFaces()).mode("open");        // the wall and the bottom, as a surface
const domed = fill(opened.boundaryEdges()).continuity("g1");   // a dome tangent to the wall: a solid again
```

For thin walls all round, keep the lid a surface of its own with `.new()`
and [[api/thicken]] the walls and the lid together:

```fluid.js
import { circle, deleteFace, extrude, fill, origin, sketch, thicken } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

const ring = sketch("xy", () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const can = extrude(30, ring);

const opened = deleteFace(can.endFaces()).mode("open");              // the wall and the bottom, as a surface
const lid = fill(opened.boundaryEdges()).continuity("g1").new();     // a dome tangent to the wall, apart
thicken(2, [opened, lid]);                                           // a hollow can, its walls 2 mm thick
```

On a surface, `'open'` takes faces away and may split it in several
surfaces; `'cap'` replaces faces that have surface all round them.

## Result

| Accessor | Holds |
|---|---|
| `capFaces()` | the new faces, one per opening, in `'cap'` mode; nothing otherwise |
| `boundaryEdges()` | the rim the faces left, in `'open'` mode: every edge of the result that bounded a deleted face; nothing otherwise |

Both take indices or a filter, as every accessor does. Faces and edges
that stayed are still those of the feature that made them: `e.sideFaces()`
after `deleteFace(e.endFaces()).mode('open')` names the surface's walls.

## Errors

| Situation | Message |
|---|---|
| Heal cannot close the gap: part of a feature, or a face whose neighbours never meet | `deleteFace: the neighbouring faces cannot be extended to close the gap (1 of the 2 selected faces could not be removed: around (12, 12, 7.5)).` — for one face `(the selected face, around (20, 5, 5), could not be removed)`, for none removed `(none of the 3 selected faces could be removed)`. Hint: `Select the whole feature (all the faces of the fillet, hole or boss), or use .mode('cap') or .mode('open').` |
| Heal on a surface | `deleteFace: healing needs a solid.` Hint: `Use .mode('open') to remove faces from a surface.` |
| Cap cannot fit a face to an opening | `deleteFace: could not fit a face to the opening (…).` — the fill's own reason in brackets. Hint: `Use .mode('open') and fill the rim with fill(), which takes guides and continuity, or select fewer faces.` |
| Cap on a band between two rims (a round fillet) | `deleteFace: the caps do not close the solid again.` Hint: `Each rim the faces leave is closed on its own, and a band of faces between two rims (a round fillet) leaves no rim one face closes. Use .mode('heal'), or .mode('open') and close the gap with fill() or loft().` |
| Cap on faces of a surface that reach its edge | `deleteFace: the faces reach the edge of the surface, so the gap they leave has no closed rim to cap.` Hint: `Use .mode('open') to take them away, or select faces with surface all round them.` |
| Every face of a body is selected (the body itself, or all its faces) | `deleteFace: that would remove all of the solid from line 4; use remove().` |
| The selection is edges, a sketch or a curve | `deleteFace is an edge selection; it needs faces.` |
| A selection that matches no face | `deleteFace: the selection holds no faces.` |
| `.mode(…)` outside its set (thrown where the statement is written) | `deleteFace: .mode() takes 'heal', 'cap' or 'open'.` |
| No faces and no `select(…)` before it | `deleteFace: give the faces to delete.` |
| An argument that is no object | `deleteFace: argument 2 must be a selection of faces; got 3.` |
| Inside a sketch | `deleteFace: is written outside a sketch; it removes faces of a solid or a surface.` |
