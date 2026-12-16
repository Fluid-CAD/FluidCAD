---
id: api/cutout
title: cutout(profile)
summary: Cuts a closed sketch profile through the walls of a sheet metal part square to the sheet, as a laser or a punch cuts it in the flat, wherever the sketch is drawn. The profile is projected along its sketch's normal onto every wall it meets and the footprint is cut through each wall along the wall's own normal, so the edges of the hole are square to the sheet even when the sketch is tilted to the wall. .extent() chooses the footprint where the sketch is tilted, .through("first") cuts only the wall nearest the sketch, .scope() limits the parts. A cut that would reach a bend is refused. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, cutout, cut-out, normal cut, punch, laser cut, slot, hole, square edges]
symbols: [cutout]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/unbend, api/rebend, concepts/flat-pattern, api/extrude, api/hole, api/types/cutout]
---

# cutout

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the walls it cuts.

```ts
cutout(): ICutout                     // the last sketch
cutout(sketch): ICutout               // a sketch with a closed profile; holes allowed
  .extent("union" | "near" | "far" | "middle")   // the footprint where the sketch is tilted; default "union"
  .through("all" | "first")           // every wall along the projection, or the nearest; default "all"
  .scope(...parts)                    // the parts it may cut; default every part
```

## When a plain cut is enough

`extrude(d).remove()` and `hole()` already cut a sheet metal part, and the
part stays sheet metal (its walls, bends and flat pattern read through the
cut). With the sketch **on a wall's face** (`sketch(base.endFaces(), …)`) the
cut goes along the wall's normal and its edges are square to the sheet;
`cutout()` of that sketch cuts the same.

Use `cutout()` when the sketch is **not on the wall**: a sketch on a plane
above a sloping flange, or one sketch whose profile lands on several walls.
A plain cut goes along the sketch's normal, so on a wall tilted to the
sketch it leaves slanted edges, which no laser or punch cuts; the flat
pattern draws only what is open through the sheet, less than the hole's
outline on either face. `cutout()` projects the
profile onto each wall and cuts it square to that wall.

## How the profile lands

The profile is projected along its sketch's normal, both ways, onto every
wall of the part it meets. On a wall parallel to the sketch the footprint is
the profile itself. On a wall tilted to the sketch by θ it is stretched by
1/cos θ across the tilt: a circle lands as an ellipse. A wall the sketch's
normal runs along (edge-on) is never met.

The profile lands differently on the wall's two faces where the sketch is
tilted: the footprint on the far face is slid `t · tan θ` from the one on the
near face (`t` the thickness). `.extent()` chooses what is cut:

| `.extent()` | Cut |
|---|---|
| `"union"` (default) | Everything a straight cut along the sketch's normal would touch: both faces' footprints and the band between them. The hole is the ellipse stretched by `t · tan θ` across the tilt. |
| `"near"` | The footprint on the face nearer the sketch. |
| `"far"` | The footprint on the other face. |
| `"middle"` | The footprint half way through the sheet: the exact projected shape, centred in the thickness. |

On a wall parallel to the sketch the four are the same.

## Which walls

| `.through()` | Cut |
|---|---|
| `"all"` (default) | Every wall the projection meets, on both sides of the sketch: through a closed hem it cuts the wall and the returning flat. |
| `"first"` | Only the wall nearest the sketch, per closed region of the profile. Over a closed hem, from above, the returning flat only; the plate 0.1 under it is not touched. |

## Bends

The cut is square to a flat wall, which a bend is not: a cut-out whose
footprint reaches a bend, or a profile that lands on a bend only, is refused
("The cut-out crosses a bend."). Cut it between `unbend()` and `rebend()` —
the bend lies flat there, and the cut folds back with it — or draw it on the
flat wall only.

```fluid.js
import { sketch, line, circle, plane } from "fluidcad/core";
import { coincident, diameter, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange, cutout } from "fluidcad/sheet-metal";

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

// A flange 30 long on the right edge, leaning out at 60°.
flange(30, base.endEdges(2)).angle(60);

// A circle on a plane above the flange: projected straight down, it lands on
// the sloping wall as an ellipse twice as long down the slope.
const marks = sketch(plane("xy", { offset: 50 }), () => {
  const c = circle([108, 30], 8);
  fix(c.center(), [108, 30]);
  diameter(c, 8);
});

// The hole's edges are square to the flange; the footprint is the middle layer's.
cutout(marks).extent("middle");
```

## The flat pattern

A cut-out is a cut: it adds no wall and no bend, and the walls it cuts keep
their place in the part's record. The flat pattern shows each hole with the
footprint's shape, the same on both faces of the sheet.

## Accessors

| Accessor | Selects |
|---|---|
| `sideFaces()` | The faces the cut made round each hole, through the thickness: the new rim, square to the sheet. |
| `sideEdges()` | The edges the cut made: round each hole on both faces of the sheet, and where the faces round a hole meet. |

A cut-out can be repeated: `repeat("linear", "x", { count: 4, offset: 20 }, c)`
projects each copy's profile where the copy lands.

## Errors

| Situation | Message |
|---|---|
| The profile is open | "cutout() needs a closed profile." |
| The profile misses every wall of every part in scope (or lands on a part no sheet metal tool built) | "The profile does not meet a sheet metal part." |
| The cut would reach a bend, or the profile lands on a bend only | "The cut-out crosses a bend." Hint: "Cut it between unbend() and rebend(), or draw it on the flat wall only." |
| Not a sketch (`cutout(base.endFaces())`) | "cutout() takes a sketch, e.g. cutout(s); …" |
| `.thin()`, `.draft()`, `.endOffset()`, `.drill()`, `.region()`, `.add()`, `.remove()`, `.new()`, `.symmetric()` | "cutout: .draft() does not apply." and the like |
| `.extent("outer")`, `.through("last")` | "cutout: "outer" is not an extent." / "cutout: "last" is not a choice of walls." |

All are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Cut-out** opens the Cut-out dialog with the active sketch (or
the last one) in the **Profile** slot; pick another sketch in the view or on
the timeline to change it. The preview shows the material the cut would
remove. **Extent** (Union, Near, Far, Middle) appears when the sketch is
tilted to the wall it meets. **Through** chooses All or First, and
**Scope** limits the parts. The dialog writes `cutout(...)` with the chain it
needs; a double-click on a **Cut-out** row in the timeline edits it.
