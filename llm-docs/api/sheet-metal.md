---
id: api/sheet-metal
title: sheetMetal(thickness)
summary: States the sheet metal rules of a part — the sheet's thickness, the inside bend radius, the K-factor, the bend and corner reliefs and the minimal gap. It builds no geometry; the sheet metal tools after it in the same part follow it. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, rules]
symbols: [sheetMetal]
seeAlso: [api/tab, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend, concepts/flat-pattern, api/part, api/param, api/types/sheet-metal-rules, concepts/units]
---

# sheetMetal

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written in a part, outside a sketch.

```ts
sheetMetal(thickness): ISheetMetalRules
  .radius(r)                         // inside bend radius; default: the thickness
  .kFactor(k)                        // 0…1; default 0.45
  .relief(type)                      // bend relief: "rectangle" (default) | "obround" | "tear"
  .reliefSize({ depth, width })      // either or both; defaults: depth = radius / 2, width = thickness
  .cornerRelief(type)                // "square" (default) | "round" | "closed"
  .gap(g)                            // minimal gap at mitres and rips; default 0.1 mm
```

A sheet metal part is one sheet of constant thickness folded along straight
bends. `sheetMetal()` states, once per part, the values every sheet metal
tool of that part shares. The statement builds nothing and shows as a
**Rules** row in the timeline.

```fluid.js
import { sketch, circle, extrude } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";
import { sheetMetal } from "fluidcad/sheet-metal";

const t = 2;

// 2 thick; the bend radius follows the thickness, the K-factor is 0.45.
sheetMetal(t);

// Ordinary features go on working beside the rules: a round blank, t thick.
sketch("xy", () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});
extrude(t);
```

Every rule is a chained method, and one left out keeps its default:

```fluid.js
import { part, param, sketch, circle, extrude } from "fluidcad/core";
import { diameter, fix } from "fluidcad/constraints";
import { sheetMetal } from "fluidcad/sheet-metal";

export const bracket = part("Bracket", () => {
  const t = param("Thickness", 1.5);

  const sm = sheetMetal(t)
    .radius(2)                               // inside radius of every bend
    .kFactor(0.4)
    .relief("obround")
    .reliefSize({ depth: 0.5, width: 1.5 })
    .cornerRelief("round")
    .gap(0.2);

  sketch("xy", () => {
    const c = circle([0, 0], 40);
    fix(c.center(), [0, 0]);
    diameter(c, 40);
  });
  extrude(t);
});
```

## The rules

| Rule | Method | Accepts | Default |
|---|---|---|---|
| Thickness | `sheetMetal(t)` | a length greater than 0 | required |
| Bend radius | `.radius(r)` | a length greater than 0; always the **inside** radius | the thickness |
| K-factor | `.kFactor(k)` | 0 to 1 | 0.45 |
| Bend relief | `.relief(type)` | `"rectangle"`, `"obround"`, `"tear"` | `"rectangle"` |
| Relief size | `.reliefSize({ depth, width })` | depth 0 or more, width greater than 0; either may be left out | depth: half the bend radius; width: the thickness |
| Corner relief | `.cornerRelief(type)` | `"square"`, `"round"`, `"closed"` | `"square"` |
| Minimal gap | `.gap(g)` | a length greater than 0 | 0.1 mm, in the document's unit |

- **K-factor.** Bending stretches the outside of the sheet and compresses the
  inside; one layer in between keeps its length. The K-factor says where it
  lies through the thickness: 0 on the inside face, 1 on the outside face.
  The flat length of a bend of `angle` (in radians) is
  `angle × (radius + kFactor × thickness)`: for a 90° bend with radius 2 and
  thickness 2 at 0.45, `π/2 × 2.9 = 4.555`.
- **Bend relief** is the cut made at the end of a bend that is narrower than
  the edge it leaves, so the sheet can fold: a square-ended cut, a
  round-ended one, or a tear (a slit with no width). The depth is how far it
  runs past the bend.
- **Corner relief** is the cut made where two or more bends meet.
  `"closed"` brings the walls together, the minimal gap apart. `flange()`
  cuts it where the bends of two of its edges, or its bend and an earlier
  flange's, meet at an outside corner (`read_doc api/flange`).
- **Minimal gap** is kept wherever two walls would otherwise touch.

Lengths are in the document's unit, as everywhere.

## Which rules a tool follows

A part may state rules more than once. A sheet metal tool follows the nearest
`sheetMetal()` **before it in the same part**. Rules stated in one part are
not seen from another part, nor from the file's top level inside a part.

```js
import { sheetMetal } from "fluidcad/sheet-metal";

sheetMetal(2);            // followed by the tools written here
sheetMetal(3).radius(1);  // followed by the tools written from here on
```

## What a sheet metal part cannot take

A part that states rules is a sheet metal part. `translate()`, `rotate()` and `copy()` refuse its bodies (`translate: a sheet metal part cannot be moved with translate().`): draw its first sketch where the part belongs, repeat its features with `repeat()`, or place the part in an assembly with `insert()`. Sketches, curves and connectors of the part still move and copy. `mirror()` of a body works as a new body only: `mirror(plane, body).new()` gives a second sheet metal body with the same walls and bends; without `.new()` it fails (`mirror: a sheet metal part can only be mirrored as a new body.`), since the image joined to the part would be material no sheet metal tool built. Mirror features into the same body with `repeat("mirror", plane, feature)`.

## What is not a sheet metal part

A body is sheet metal because sheet metal tools built it, never because of
its shape. A plate made with `extrude()` (the round blank above), a box
hollowed with `shell()`, a thickened surface, or a folded part imported from
STEP with `load()` is an ordinary solid, also in a part that states rules and
also when it is one constant thickness. Every sheet metal tool that acts on a
wall refuses it ("This body was not made with sheet metal tools.", hint
"Start it with tab() or contourFlange()."), `cutout()` finds no sheet metal
part to cut, and it has no flat pattern (`get_flat_pattern` and the Flat
Pattern pane leave it out). Build such a part again with `tab()`,
`contourFlange()` or `loftedFlange()`; its outline can be drawn over the
imported body or projected from it.

## Errors

| Situation | Message |
|---|---|
| A thickness, bend radius, relief width or gap that is not greater than 0 | `sheetMetal: the thickness must be greater than 0; got -1.` (the rule and the value are named) |
| A K-factor outside 0…1 | `sheetMetal: the K-factor must be between 0 and 1; got 1.2.` |
| A negative relief depth | `sheetMetal: the relief depth must be 0 or more; got -1.` |
| An unknown relief | `sheetMetal: "oval" is not a bend relief.` with the words it takes |
| No thickness, or one that is not a number | thrown where the statement is written: `sheetMetal() takes the thickness of the sheet, e.g. sheetMetal(2)` |
| Written inside a sketch | `sheetMetal() is written outside a sketch` |
| Written at the top level of an `*.assembly.js` file | `sheetMetal() belongs in a part.` |

The value errors are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Rules** opens the Rules dialog. In a part with no rules it
writes `sheetMetal(…)` at the top of the part body, below its `param()`
declarations, and adds the import; in a part that has rules it opens them
for editing, as a double-click on the **Rules** row does. A field left blank
shows its default and writes no chained method.
