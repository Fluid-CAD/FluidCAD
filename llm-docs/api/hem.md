---
id: api/hem
title: hem(length, edges)
summary: Folds the border of a wall of a sheet metal part back on itself along each of one or more straight edges, to stiffen it and hide the sharp edge — closed (flat over the wall, the rules' minimal gap from it), open (a gap), teardrop (curled round a radius, the flat brought back to the wall) or rolled (a curl with no flat). By default the part keeps its size, the fold folds towards the face the edge belongs to, and hems meeting at a corner are mitred; options set the type, gap, radius, roll angle, side, position, a width narrower than the edge with its bend reliefs, and the K-factor. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, hem, fold back, safe edge, curl, rolled edge, teardrop]
symbols: [hem]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/cutout, api/unbend, api/rebend, concepts/flat-pattern, api/types/hem]
---

# hem

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the wall whose edge it folds.

```ts
hem(length, edges): IHem           // closed hem; edges: one straight edge of a wall, a list [e1, e2], or a selection of several
hem(edges): IHem                   // a roll: chain .type("rolled").radius(r)
  .type("closed" | "open" | "teardrop" | "rolled")   // default "closed"
  .gap(g)                          // closed: the rules' minimal gap; open: the thickness; teardrop: the rules' minimal gap
  .radius(r)                       // teardrop (default the rules' bend radius) and rolled (required)
  .angle(deg)                      // rolled only: more than 180 and less than 360; default 270
  .flip()                          // fold to the other side of the sheet
  .position("inside" | "outside")  // default "inside": the part keeps its size
  .width(w) / .offset(o, "start" | "end") / .inset(a, b)   // narrower than the edge, as flange
  .relief("rectangle" | "obround" | "tear", { depth, width })   // bend relief at each end of a partial hem
  .miter(false)                    // square ends where hems meet at a corner (default mitred)
  .kFactor(k)                      // K-factor of the fold; default the rules'
  .rules(sm)                       // follow these rules instead of the nearest sheetMetal()
```

## The edge

As `flange()`: one or more straight edges on the outline of walls of one
sheet metal body — an edge between a wall's top or bottom face and a narrow
face of the sheet. Usually an accessor of the tool that built the wall:
`base.endEdges(3)` (an edge of a tab's top), `wall.endEdges(0)` (the inside
top edge of a flange), a list `[e1, e2]`, or a selection holding several,
such as `base.endEdges()` (a tab's whole top outline).

The hem folds **towards the face the edge belongs to**: an edge of a tab's
top face folds over the top, a flange's `endEdges(0)` over the inside of the
flange, its `endEdges(1)` over the outside. `.flip()` folds it to the other
side.

## The four types

`length` is measured from the outside of the fold to the end of the hem.

| Type | Section | Takes | Defaults |
|---|---|---|---|
| `"closed"` | a 180° fold round half the gap, then a flat lying over the wall, `gap` from it | `length`, `.gap()` | gap: the rules' minimal gap (`sheetMetal({ gap })`, 0.1 mm by default): the layers never touch |
| `"open"` | the same with a visible gap | `length`, `.gap()` | gap: the thickness |
| `"teardrop"` | a curl of inside radius `r` through 180° + α, then a flat angled back so that its end is `gap` from the wall; α is solved from `r`, `gap` and `length` | `length`, `.radius()`, `.gap()` | radius: the rules' bend radius; gap: the rules' minimal gap |
| `"rolled"` | a curl of inside radius `r` through `.angle()`, no flat | `.radius()`, `.angle()` — no length | angle: 270 |

An option the type does not use is refused (`.radius()` on a closed hem,
`.gap()` on a roll, a length on a roll), so a statement always says what it
builds.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange, hem } from "fluidcad/sheet-metal";

sheetMetal(2);

// A plate 100 × 60.
const base = tab(sketch("xy", () => {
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
}));

// A tray: walls 20 high round the plate.
const walls = flange(20, base.endEdges());

// The back wall's top folded back over the inside, 6 long: a closed hem.
hem(6, walls.endEdges(3));

// The front wall's top rolled outward, radius 2, 270°.
hem(walls.endEdges(1)).type("rolled").radius(2).flip();
```

On a tray made by `flange(20, base.endEdges())`, `walls.endEdges(0)` to
`endEdges(3)` are the walls' inside top edges (left, front, right, back) and
`endEdges(4)` to `endEdges(7)` their outside ones.

## Position

| `.position()` | The fold | Overall size |
|---|---|---|
| `"inside"` (default) | the wall is shortened so that the outside of the fold lies in the plane of the edge | unchanged |
| `"outside"` | the fold starts at the edge, the wall untouched | larger by the fold: the inside radius plus the thickness (2.05 for a closed hem of a 2 mm sheet) |

## The flat pattern

A hem is a bend of 180° or more with a small radius; the flat pattern
unfolds it with the K-factor like any bend. A closed hem of length `L` on a
2 mm sheet (inside radius 0.05, K-factor 0.45), position inside, adds
`L − 2 × 2.05 + π × (0.05 + 0.45 × 2)` to the flat: 4.885 mm for `L = 6`.
Its flat does not overlap itself, only the folded part nests.

Every hem's fold is a bend line and a row of the bend table (180°,
180° + α, or a roll's angle). A rolled hem's strip lies at the edge of the
flat pattern, its bend line half its allowance from the wall, its start
line (the first bend extent) where the rolling begins; the strip's far
edge is the outline.

## Several edges

`hem(6, [e1, e2])` or a selection of several edges puts one hem on each,
alike. Where two meet at an outside corner they are mitred; `.miter(false)`
ends them square, the rules' minimal gap apart. Where their folds meet, the
rules' corner relief is cut.

## Narrower than the edge

`.width(w)` centres a hem of width `w` on the edge; `.offset(o)` places it `o`
from the edge's start (`.offset(o, "end")` from its end); `.inset(a, b)`
leaves `a` and `b` at the two ends. A partial hem gets the rules' bend relief
at each end of its fold (`.relief()` to choose another), as a flange does.

## Accessors

| Accessor | Selects |
|---|---|
| `startFaces()` | The returning flat's face towards the wall. |
| `endFaces()` | The returning flat's face away from the wall. |
| `sideFaces()` | The narrow faces round the thickness: the far end and the two sides. |
| `bendFaces()` | The two faces of the fold: inside, then outside. |
| `startEdges()` | The edges of the start face, except the one at the far end. |
| `endEdges()` | The two long edges of the far end: `endEdges(0)` on the inside of the fold, `endEdges(1)` on the outside (with `n` edges, `0 … n−1` inside, `n … 2n−1` outside). A flange on `endEdges(1)` of a hem grows from its far end. |
| `sideEdges()` | The other edges of the narrow faces. |

The part stays one sheet metal body: `get_scene_summary` (MCP) lists it with
`sheetMetal: { thickness, walls, bends }`, one more wall and one more bend per
edge.

A hem over its whole edge takes that edge away, so it is repeated together
with the wall it is on: `repeat("linear", "x", { count: 2, offset: 120 }, base, h)`
gives each copy its own part, hemmed alike.

## Errors

| Situation | Message |
|---|---|
| A roll with no radius | "A rolled hem needs a radius." |
| `.gap(0)` or less | "The gap must be larger than 0." |
| A teardrop whose radius and gap cannot close | "The teardrop does not close with this radius and gap: use a gap under 2 mm." (twice the radius) |
| A teardrop too short for its curl | "The teardrop does not close with this radius and length: use a length over 4 mm." (twice the radius plus the thickness) |
| A length shorter than the fold | "The hem is shorter than its fold (2.05 mm): use a length over 2.05 mm." |
| A roll that would turn into its wall | "The roll runs into its wall at 310°: use an angle under 300°." |
| A length on a roll; none on another type | "hem: a rolled hem takes no length." / "hem() needs a length." |
| An option the type does not use | "hem: .radius() applies to a teardrop or a rolled hem.", "hem: .angle() applies to a rolled hem.", "hem: .gap() does not apply to a rolled hem." |
| `.type("wavy")`, `.position("center")`, `.angle(180)` | "hem: \"wavy\" is not a type of hem." and the like |
| The hem runs into another part of the sheet | "The hem runs into the part." Hint: "Shorten it, flip it, or fold it on another edge." |
| A curved edge | "A hem needs a straight edge." |
| `.width()` wider than the edge | "The hem is wider than its edge (100 mm)." |
| `.offset()` without `.width()` | "hem: .offset() needs a width." |
| No `sheetMetal()` before it, or a body no sheet metal tool built | the rules' message / "This body was not made with sheet metal tools." |

All are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Hem** opens the Hem dialog: click the edge of a wall (each
click adds an edge or takes it off; a double-click takes the wall's whole
outline), then choose the **Type** — Closed, Open, Teardrop, Rolled, each
drawn as its section. The dialog shows the fields the type takes: **Length**,
**Gap**, **Radius**, **Angle**; left blank, Gap and Radius show what the
rules give. **Flip** folds to the other side, **Position** Inside / Outside,
**Width** narrows it as a flange's, **Mitre** shows with several edges, and
**Override rules** holds the K-factor and the bend relief. The fold is
previewed in green as it will be built. The dialog writes `hem(...)` with the
chain it needs; a double-click on a **Hem** row in the timeline edits it.
