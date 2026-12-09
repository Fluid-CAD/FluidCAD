---
id: api/flange
title: flange(length, edge)
summary: Adds a wall along a straight edge of a sheet metal part, joined to the wall the edge is on by a bend of the rules' radius. Options set the bend angle, the side it bends to, where the flange sits relative to the edge (material inside, material outside, bend outside), what the length is measured from, a target to end on, and a width narrower than the edge (centred, from the start, from the end, from both ends) with the bend reliefs that needs. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, flange, bend, wall, relief]
symbols: [flange]
seeAlso: [api/sheet-metal, api/tab, api/repeat, api/types/flange]
---

# flange

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the `sheetMetal()` statement and the wall
(`tab()`, another `flange()`) it grows from.

```ts
flange(length, edge): IFlange        // edge: ONE straight edge of a wall, e.g. base.endEdges(1)
flange(edge).upTo(target)            // no length: the wall ends on a flat face, a plane or a vertex
  .angle(deg)                        // bend angle, 0 < deg < 180; default 90
  .flip()                            // bend to the other side of the sheet
  .position("material-inside" | "material-outside" | "bend-outside")   // default "material-inside"
  .from("outer" | "inner" | "bend")  // what the length is measured from; default "outer"
  .radius(r)  .kFactor(k)            // this bend only, instead of the rules'
  .width(w)                          // narrower than the edge, centred on it
  .width(w).offset(o)                // … o from the edge's start
  .width(w).offset(o, "end")         // … o from the edge's end
  .inset(a, b)                       // a from the start, b from the end; the width is what remains
  .relief("rectangle" | "obround" | "tear", { depth, width })   // this flange's bend relief
  .rules(sm)                         // follow these rules instead of the nearest sheetMetal()
  .add() | .new()                    // join the part (default) | keep the bend and wall as their own body
```

The flange bends **towards the face the edge belongs to**: an edge of a
wall's top face bends up, an edge of its bottom face bends down. `.flip()`
reverses that. The thickness, and unless overridden the bend radius and the
K-factor, are the rules'.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange } from "fluidcad/sheet-metal";

sheetMetal(2);

const plate = sketch("xy", () => {
  const b = line([0, 0], [100, 0]);
  const r = line([100, 0], [100, 60]);
  const t = line([100, 60], [0, 60]);
  const l = line([0, 60], [0, 0]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [0, 0]);
  distance(b.start(), b.end(), 100);
  distance(r.start(), r.end(), 60);
});
const base = tab(plate);

// A wall 30 high along the whole back edge. The base's top-face edges are
// base.endEdges(i): 0 at x = 0, 1 at y = 0, 2 at x = 100, 3 at y = 60.
const back = flange(30, base.endEdges(3));

// A narrower one on the front edge: 25 from the edge's start, 15 from its
// end, with a bend relief cut at each end of its bend.
const lip = flange(30, base.endEdges(1)).inset(25, 15);
```

Both walls stand 30 over the base's bottom face, and the part is still
100 × 60: with the default position the base is trimmed back to make room
for each bend.

## The edge

| Argument | Accepts |
|---|---|
| `length` | A length greater than 0. Left out when `.upTo(target)` gives it. |
| `edge` | **One** straight edge on the outline of a wall of a sheet metal part: an edge between a wall's top or bottom face and a narrow face of the sheet. Usually an accessor of the tool that built the wall: `base.endEdges(1)`, `base.startEdges(0)`, `wall.endEdges(0)`. A narrow face of the wall (`base.sideFaces(0)`) is taken as its edge on the part's first side (for a tab on a plane, the side on the sketch plane). |

Several edges in one statement are not supported: write one `flange()` per
edge.

`wall.endEdges()` of a flange are the two long edges of its far end:
`endEdges(0)` on the face it bent towards — a flange there bends on the same
way, making a U — and `endEdges(1)` on the outside face, where a flange
bends back, making a Z.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange } from "fluidcad/sheet-metal";

sheetMetal(2);

const plate = sketch("xy", () => {
  const b = line([0, 0], [100, 0]);
  const r = line([100, 0], [100, 60]);
  const t = line([100, 60], [0, 60]);
  const l = line([0, 60], [0, 0]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [0, 0]);
  distance(b.start(), b.end(), 100);
  distance(r.start(), r.end(), 60);
});
const base = tab(plate);

const wall = flange(40, base.endEdges(0));
// A return lip on the wall's far end, leaning in at 60°.
flange(15, wall.endEdges(0)).angle(60);
// The bottom edge of the opposite side bends down.
flange(20, base.startEdges(2));
```

## Position

With P the plane of the sheet's narrow face at the picked edge:

| `.position(…)` | Where the flange sits | The wall it grows from |
|---|---|---|
| `"material-inside"` (default) | Inside P: the flange's outside face touches P, so the part reaches no further than before. | Trimmed back by the bend's outside setback (radius + thickness at 90°). |
| `"material-outside"` | The flange's inside face lies on P. | Trimmed back by the inside setback (the radius at 90°). |
| `"bend-outside"` | The bend starts on P. | Untouched; the part grows by radius + thickness. |

At an angle other than 90° "touches P" means: up to 90°, the corner the
flange's outside (inside) face makes with the base's lies on P; past 90°,
the outermost line of the bend's outside (inside) does.

## Length

`.from(…)` says what `length` is measured from, along the new wall:

| `.from(…)` | Measured from |
|---|---|
| `"outer"` (default) | The corner the outside faces of the two walls would make were the bend sharp. At 90° a `flange(40, e)` stands 40 over the base's outside face. |
| `"inner"` | The corner of their inside faces. |
| `"bend"` | The end of the bend: the length is the flat wall alone. |

Past 90° those corners run away (at 180° the faces never meet), so the
setback is taken at the supplementary angle: it is the same as at 90° and
falls to nothing at 180°.

`flange(edge).upTo(target)` ends the wall where its mid-thickness line meets
the target instead: a flat face, a `plane()` (or an origin plane by name:
`.upTo("xy")`), or a vertex. No length is given and `.from()` is not used.

## Width

Without a width option the flange takes its whole edge. The four partial
placements:

| Code | Placement |
|---|---|
| `.width(w)` | `w` wide, centred on the edge |
| `.width(w).offset(o)` | `w` wide, starting `o` from the edge's start |
| `.width(w).offset(o, "end")` | `w` wide, ending `o` from the edge's end |
| `.inset(a, b)` | from `a` past the edge's start to `b` before its end |

The **start** of the edge is the end that keeps the wall on the left when
you look at it from the side the flange bends to. For the tab above and a
flange bending up: the front edge (`endEdges(1)`, y = 0) starts at x = 0.
Flipped, the same edge starts at its other end.

## Bend relief

Where an end of the bend stops inside the wall — a partial flange in the
positions that trim the wall — a relief is cut from the wall beside it, so
the sheet can fold. It is cut automatically, with the rules' type and size
(`sheetMetal(2).relief("obround").reliefSize({ depth: 1, width: 2 })`), or
this statement's:

| `.relief(…)` | The cut |
|---|---|
| `"rectangle"` | A slot `width` wide from the edge to `depth` past the line the bend starts on. |
| `"obround"` | The same with a round end. It keeps its full width up to the bend's line, so it reaches at least half its width past it. |
| `"tear"` | A cut the rules' minimal gap wide that stops on the bend's line; it takes no size. |

An end of the flange on the edge's own end gets no relief, and
`"bend-outside"` needs none: the wall is not trimmed.

## Result

| Accessor | Faces / edges |
|---|---|
| `startFaces()` | the new wall's face on the side the flange bent towards |
| `endFaces()` | the new wall's face on the outside of the bend |
| `bendFaces()` | the bend's two faces |
| `sideFaces()` | the narrow faces: the far end and the two sides |
| `endEdges()` | the two long edges of the far end: `0` inside, `1` outside |
| `startEdges()`, `sideEdges()` | the other edges of the wall and of the narrow faces |

The part stays one sheet metal body: `get_scene_summary` (MCP) lists it with
`sheetMetal: { thickness, walls, bends }`, one more wall and one more bend
per flange. Ordinary features go on working on it: `extrude(…).remove()`,
`cut()`, `hole()`, `fillet()`, `chamfer()`, `color()`.

A flange can be repeated. Narrower than its edge, it can be repeated along
that edge: `repeat("linear", "x", { count: 3, offset: 30 }, lip)`; a flange
over its whole edge takes the edge away, so repeat it together with the wall
it is on.

## Errors

| Situation | Message | Fix |
|---|---|---|
| No `sheetMetal()` before the flange in its part | `flange() needs sheet metal rules.` | Add `sheetMetal(2)` before the part's first wall. |
| The edge is on a body no sheet metal tool built (an extruded plate, an import) | `This body was not made with sheet metal tools.` | Start it with tab() or contourFlange(). |
| The edge is curved | `A flange needs a straight edge.` | For a curved edge use a contour or lofted flange. |
| The edge runs through the thickness, lies on a bend, or between two walls | `This edge is not on the outline of a flat wall.` | Pick the edge of a wall's top or bottom face. |
| The length does not clear the bend | `3 mm is shorter than the bend (4 mm).` | A longer flange, a smaller radius, or `.from("bend")`. |
| The trim would reach the far side of the wall | `The wall is too narrow for this bend.` | Use position bend-outside or a smaller radius. |
| The new wall shares volume with the part | `The flange runs into the part.` | Change the angle, flip it, or shorten it. |
| `.upTo()` target is behind the wall or parallel to it | `The flange never reaches the target.` | Another target, angle or side. |
| Width and distance do not fit the edge | `The flange is wider than its edge (100 mm).` | The hint gives the room left. |
| `.inset(a, b)` leaves no width | `Nothing is left of the edge (100 mm) after 25 mm and 80 mm.` | Smaller distances. |
| A relief wider than the edge left beside the flange | `The rectangle bend relief is 2 mm wide; only 1 mm of the edge is left beside the flange.` | Use a smaller relief or position bend-outside. |
| The wall was built with other rules | `This wall was built 2 mm thick; these rules say 3 mm.` | Pass the wall's rules with .rules(). |
| `.remove()`, `.scope()` | `flange() adds material; it has no .remove().` / `flange: .scope() does not apply.` | A flange joins the part its edge is on. |

All are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Flange** opens the Flange dialog: click an edge of a wall,
then set the Length (or **Up to** a plane or face), Angle, Flip, Position,
Measure from and the Width placement (Full, Centred, From start, From end,
From both ends). With a partial width the distances along the edge are
drawn on the model: click a value to type it, or drag the arrow at an end
of the flange. **Override rules** holds this bend's radius, K-factor and
relief. A double-click on a **Flange** row in the timeline edits it.
