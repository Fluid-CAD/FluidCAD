---
id: api/unbend
title: unbend(bends)
summary: Lays bends of a sheet metal part flat, so something can be cut across a bend line in the flat; rebend() folds them back. Each bend becomes a flat strip as wide as its bend allowance and the walls beyond it lie flat beside it, as in the flat pattern. unbend() lays every bend of the part flat; unbend(f) the bends of a feature, unbend(f.bendFaces()) or a picked bend face those bends. .fixed(face) keeps another wall in place. Only cuts carry across a bend reliably. An unbend no rebend() folds back builds with a warning. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, unbend, unfold, flatten bend, cut across bend, rebend, refold]
symbols: [unbend]
seeAlso: [api/rebend, api/sheet-metal, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, concepts/flat-pattern, api/types/unbend]
---

# unbend

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the bends it lays flat. Pair it with a
[[api/rebend]] after the cuts.

```ts
unbend(): IUnbend                  // every bend of the part (the scene must hold one sheet metal part)
unbend(f): IUnbend                 // the bends feature f made, as they stand (a flange, a bend, a hem, a contour flange)
unbend(f.bendFaces()): IUnbend     // the bends whose faces are picked; any one face of a bend names it
unbend([a, b]): IUnbend            // several of the above, all on one part
  .fixed(face)                     // keep the wall holding this face in place; default the part's first wall
```

## What it does

Each bend becomes a **flat strip** as wide as its bend allowance
(`BA = angle × (r + k × t)`), and everything beyond it lies flat beside the
strip, as the flat pattern lays it: an L becomes a plate as long as its flat
pattern. The side holding the part's first wall stays where it is;
`.fixed(face)` keeps the side holding another wall's face instead, and the
rest moves.

The part stays sheet metal while flat: walls joined by an unbent bend and its
strip read as one wall, named after the unbend, and the bends not unbent stay
bends. Its flat pattern is the same as before. The thickness is always the rules'.

`unbend()` with no bends needs one sheet metal part in the scene; with
several, name the bends.

## Cut, then fold back

Cut what is easy to cut flat (a slot across a bend line, a hole half on the
bend) with [[api/cutout]], `extrude().remove()` or `hole()` on the flat face,
then fold the bends back with `rebend()`. The cut folds with the strip: it
goes round the bend, square to the sheet, and the flat pattern shows it
straight.

**Only cuts carry across a bend reliably.** Material added on a strip folds
back only when it is one sheet thick, in the sheet's plane (a tab filling a
slot); anything else (a block standing on the strip, a pocket half through
it) is refused by the rebend, naming the feature.

```fluid.js
import { sketch, line, plane } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange, cutout, unbend, rebend } from "fluidcad/sheet-metal";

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

// A flange 40 up on the right edge: an L.
const f = flange(40, base.endEdges(2));

// The bend laid flat: the plate is now 136.6 long, its top at z = 2.
const u = unbend(f);

// A slot 20 × 10 across the old bend line, from x = 90 to 110.
const slot = sketch(plane("xy", { offset: 2 }), () => {
  const b = line([90, 25], [110, 25]);
  const r = line([110, 25], [110, 35]);
  const t = line([110, 35], [90, 35]);
  const l = line([90, 35], [90, 25]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [90, 25]);
  distance(b.start(), b.end(), 20);
  distance(r.start(), r.end(), 10);
});
cutout(slot);

// Folded back: the slot runs from the plate round the bend up the flange.
rebend(u);
```

## The record

The unbend keeps, per bend, what the rebend needs to fold it back exactly:
its axis, radius, angle, direction and K-factor, the strip's place in the
flat and how the side beyond moved. `rebend()` folds from that record, not
from the geometry, so a rebend with nothing cut between brings back the part
as it was: the same volume, box, faces, walls, bends and flat pattern. Faces
picked before the unbend (a face of the flange given to a later feature)
are the same faces after the rebend.

`get_scene_summary` (MCP) lists the part with `sheetMetal: { thickness,
walls, bends }` while flat: the L above reads one wall and no bend between
`unbend` and `rebend`, two walls and one bend after.

## An unbend left flat

An unbend with no `rebend()` after it builds, flat, with a warning on its
row: "The bends stay flat: no rebend() folds them back." Leave it so only on
purpose; the flat pattern is the way to see the part flat.

## Repeats

An unbend can be repeated with the part it unbends: `repeat("linear", "y",
{ count: 2, offset: 100 }, base, f, u, slot, r)` gives each copy its unbend,
its cut and its rebend, each copy's bends read where the repeat moves them.

## Errors

| Situation | Message |
|---|---|
| No sheet metal part in the scene | "There is no sheet metal part to unbend." |
| `unbend()` with several sheet metal parts | "unbend() with no bends lays every bend of the part flat, and there are 2 sheet metal parts." Hint: "Pick the bends to unbend: unbend(f.bendFaces())." |
| The part has no bend | "This part has no bend to unbend." |
| A face that is no bend's (a wall's face, an edge) | "Pick the curved face of a bend." Hint: "Pick the round face where the sheet turns, or give the feature that made it: unbend(f)." |
| A feature whose bends are no longer in the part | "Flange made no bend that is still in the part." Hint: "Pick the bends to unbend." |
| Bends of two parts | "All bends of one unbend must be on the same part." |
| Laid flat, the side beyond would run into the part | "Laid flat, the wall of Flange 2 would run into the part." Hint: "Unbend fewer bends, or keep another wall in place: .fixed(face)." |
| A cut through the bend at a slant, or material across it | "This bend cannot be laid flat: Cut 1 changed it." Hint: "Unbend before that feature, or remove it." |
| Material other than the bend joins its two sides | "This bend cannot be laid flat: material other than the bend joins its two sides." |
| `.fixed()` given a face that is not a wall's (a bend's, another body's) | "The fixed face must be a face of a wall of the part." Hint: "Pick a flat face of the part that stays where it is." |
| A repeat moves the bends off every part | "unbend: the bends of this copy are not on a part." Hint: "Repeat the unbend together with the part it unbends." |

All are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Unbend** opens the Unbend dialog with **All bends** on.
Click the curved faces of the bends to lay only those flat in the **Bends**
slot (each click adds a bend or takes it off). The **Fixed** slot is optional: pick a
wall's face to keep that wall in place. The preview shows the part laid
flat; what the build would refuse is said in the dialog in its words. The
dialog writes `unbend(...)` with the chain it needs; a double-click on an
**Unbend** row in the timeline edits it, its bends shown one per chip. Then
cut, and close the pair with **Sheet Metal ▸ Rebend**.
