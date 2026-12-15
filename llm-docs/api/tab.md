---
id: api/tab
title: tab(profile)
summary: Makes a flat wall of sheet metal from a closed sketch profile, as thick as the part's sheet metal rules say — it takes no thickness of its own. The first tab of a part is its base; a tab whose sketch was drawn on a wall of a sheet metal part is added inside that wall's thickness and merges with it (an ear). Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, tab, wall]
symbols: [tab]
seeAlso: [api/sheet-metal, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend, concepts/flat-pattern, api/sketch, api/extrude, api/repeat, api/mirror, api/types/tab]
---

# tab

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after a `sheetMetal()` statement of the same part.

```ts
tab(profile?): ITab                  // profile: a sketch; left out, the last sketch
  .flip()                            // thickness on the other side of the sketch plane
  .symmetric()                       // half the thickness to each side
  .region(...names)                  // only these declared regions of the sketch
  .rules(sm)                         // follow these rules instead of the nearest sheetMetal()
  .add() | .new()                    // fuse with what it touches (default) | keep apart
  .scope(...solids)                  // what it may fuse with
```

A tab is a flat wall: the closed profile of a sketch, filled, as thick as the
rules' thickness. There is **no thickness argument**: change the thickness on
the `sheetMetal()` statement and every tab follows.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab } from "fluidcad/sheet-metal";

sheetMetal(2);

// The base of the part: a 100 × 60 plate, 2 thick, upward from the sketch plane.
const profile = sketch("xy", () => {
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
const base = tab(profile);
```

## A tab on an existing wall

Draw the sketch **on a face of a wall** (`sketch(base.endFaces(), …)`) and
the tab is added inside that wall's thickness, whichever of the wall's two
faces the sketch is on. Where it overlaps the wall it merges with it, so the
wall grows an ear and stays one wall. `.flip()` and `.symmetric()` have no
effect there (the row carries a warning).

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab } from "fluidcad/sheet-metal";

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

// An ear over the right-hand edge of the plate: still one wall, 2 thick.
const ear = sketch(base.endFaces(), () => {
  const b = line([90, 20], [110, 20]);
  const r = line([110, 20], [110, 40]);
  const t = line([110, 40], [90, 40]);
  const l = line([90, 40], [90, 20]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [90, 20]);
  distance(b.start(), b.end(), 20);
  distance(r.start(), r.end(), 20);
});
tab(ear);
```

A tab drawn on a wall may reach another wall lying in the same plane: it
fuses the two into one body. A sketch on a plane offset from the wall
(`plane(face, 10)`) is not on the wall: that tab is a wall of its own.

## Arguments

| Argument | Accepts |
|---|---|
| `profile` | A sketch whose curves close a region; holes are allowed. Left out, the last sketch. Several separate regions give several walls. Anything but a sketch is refused. |

## Options (chained methods, in any order)

| Method | Meaning |
|---|---|
| `.flip()` | The thickness goes against the sketch plane's normal instead of along it. |
| `.symmetric()` | Half the thickness to each side of the sketch plane. |
| `.region(...names)` | Fill only the regions the sketch declared under these names, as on `extrude`. |
| `.rules(sm)` | Follow the rules `sm` (what a `sheetMetal()` returned) instead of the nearest one before the tab. |
| `.add()` | The default: the tab is fused with the solids it touches. |
| `.new()` | The tab is kept apart, a body of its own, even where it touches another. |
| `.scope(...solids)` | Fuse with these solids only. |

There is no `.remove()`: a tab adds material. Cut a sheet metal part with
`extrude(…).remove()` or `cut(…)`. `.thin()`, `.draft()`, `.endOffset()`,
`.drill()` and `.surface()` are refused.

## Result

| Accessor | Faces / edges |
|---|---|
| `startFaces()` | the face on the sketch plane's side |
| `endFaces()` | the face on the other side, the thickness away |
| `sideFaces()` | the narrow faces round the thickness: the outline's and those of every hole |
| `startEdges()`, `endEdges()` | the edges of those faces: where a flange will be bent from |
| `sideEdges()` | the edges that run through the thickness |
| `bendFaces()` | none: a tab is flat. Every sheet metal tool has the accessor. |

A tab can be repeated: `repeat("linear", "x", { count: 3, offset: 120 }, base)`,
`repeat("mirror", "yz", ear)`. Each copy is built again as a tab, so it is
sheet metal like the original.

## What makes the part sheet metal

A body is a sheet metal body because it was **built with sheet metal tools**
in a part that states rules; its walls are the ones those tools made. A
plate made with `extrude(2)` is an ordinary solid even when it is 2 thick: a
tab cannot be drawn on it, and later sheet metal tools will not take it.
Start the part with `tab()`.

Ordinary features go on working on a tab's body: `extrude(…).remove()`,
`cut()`, `hole()`, `fillet()` and `chamfer()` of its corners, `color()`.
`get_scene_summary` (MCP) lists a sheet metal body with
`sheetMetal: { thickness, walls, bends }`.

## Errors

| Situation | Message | Fix |
|---|---|---|
| No `sheetMetal()` before the tab in its part | `tab() needs sheet metal rules.` | Add `sheetMetal(2)` (the sheet thickness) before it. |
| The profile is open | `tab() needs a closed profile.` | Close the sketch, or use contourFlange() for an open profile. |
| The sketch is on a face of a body no sheet metal tool built | `This body was not made with sheet metal tools.` | Start it with tab() or contourFlange(). |
| The sketch is on a narrow face of the sheet | `A tab must be drawn on a flat wall.` | Sketch on the top or bottom face of a wall. |
| The wall under the sketch was built with other rules | `This wall was built 3 mm thick; these rules say 2 mm.` | Pass the wall's rules with .rules(). |
| `.remove()` | `tab() adds material; it has no .remove().` | Cut with extrude(…).remove() or cut(…). |
| Not a sketch | `tab() takes a sketch, e.g. tab(s)` | thrown where the statement is written |

The first six are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Tab** opens the Tab dialog: the Profile (a sketch, or
regions of it), the Side (one side, flipped, symmetric), **Add** or **New**
and the bodies to fuse with. The dialog has no thickness field: it shows the
rules' thickness with a link to the Rules dialog. In a part that states no
rules yet it asks for the thickness and writes the `sheetMetal()` statement
together with the tab. A double-click on a **Tab** row in the timeline edits
it.
