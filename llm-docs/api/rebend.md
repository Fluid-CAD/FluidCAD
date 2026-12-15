---
id: api/rebend
title: rebend(unbend)
summary: Folds back the bends an unbend() laid flat, each as the unbend recorded it (the same axis, radius, angle, direction and K-factor), with what was cut through its strip while it lay flat, so a slot cut across a bend line in the flat goes round the bend. rebend(u) folds back u; rebend() the nearest unbend before it that no rebend folds back yet. Only material one sheet thick in the sheet's plane may be added on a strip; anything else is refused. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, rebend, refold, fold back, unbend, cut across bend]
symbols: [rebend]
seeAlso: [api/unbend, api/sheet-metal, api/flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, concepts/flat-pattern, api/types/rebend]
---

# rebend

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after an [[api/unbend]] and the cuts made while
its bends lay flat.

```ts
rebend(u): IRebend     // fold back the bends of u (const u = unbend(...))
rebend(): IRebend      // fold back the nearest unbend before it that no rebend folds back yet
```

## How the pair stays paired

`rebend(u)` names its unbend; write it so whenever a file holds more than
one pair. `rebend()` takes the nearest unbend before it that no other rebend
folds back yet, so pairs nested inside each other close inner first:

```ts
const u1 = unbend(left);
const u2 = unbend(right);
// … cuts …
rebend(u2);            // rebend() here would take u2 too
rebend(u1);
```

An unbend folds back once: a second `rebend(u)` of the same unbend is
refused. An unbend no rebend folds back builds flat, with a warning on its
row.

## What it folds

Each bend is folded back from the unbend's record, not from the geometry:
its axis, radius, angle, direction and K-factor, the strip's place in the
flat and how the side beyond moved. The thickness is the rules'. The last
bend laid flat folds first. The part's walls and bends come back with their
places in the part's record, so faces picked before the unbend (a face of
the flange) are the same faces after the rebend, and the flat pattern's
fixed wall is the one it was.

With nothing cut between, the part comes back as it was: the same volume,
box, faces, walls, bends and flat pattern, each wall and bend in its place
and named after the tool that made it, as before the unbend.

## What may happen between

**Only cuts carry across a bend reliably.** A cut straight through the
sheet on a strip ([[api/cutout]], `extrude().remove()` or `hole()` on the
flat face) folds with it: it goes round the bend, square to the sheet, and
the flat pattern shows it straight. Material added on a strip folds back
only when it is one sheet thick, in the sheet's plane (a tab filling part of
a slot). The rebend refuses a strip that is no longer a flat strip one sheet
thick (a block standing on it, a pocket half through it), naming the
feature, and material that joins the strip to the part beyond its edges.

The example in [[api/unbend]] cuts a slot across an L's bend line and folds
it back.

## Errors

| Situation | Message |
|---|---|
| No unbend before it to fold back | "There is no unbend to fold back." Hint: "Add unbend() before it, or pass the unbend: rebend(u)." |
| The unbend is folded back already | "That unbend is already folded back." Hint: "Fold an unbend back once: remove this rebend, or unbend again first." |
| The unbend is in error | "rebend: its unbend did not build." |
| A feature between replaced the flat walls (the part is gone) | "The flattened bends are no longer in the part." |
| Material on a strip other than a flat strip one sheet thick | "The flattened bend can no longer be folded: Extrude 1 left it more than a flat strip one sheet thick." Hint: "Between unbend and rebend, only cut straight through the sheet." |
| Material joins the strip to the part beyond its edges | "The flattened bend can no longer be folded: material joins it to the part beyond its strip." |
| Folded back, the side beyond runs into what was added | "The folded side runs into the part." |
| Not an unbend (`rebend(f)`) | "rebend() takes the unbend to fold back, or nothing for the nearest one before it, e.g. rebend(u) or rebend(); …" |

All but the last are build errors on the statement's row; the render goes
on.

## In the UI

**Sheet Metal ▸ Rebend** opens the Rebend dialog with the nearest open
unbend in its **Unbend** slot; the list holds, in file order, every unbend
no rebend folds back yet. The preview shows the bends folded back, cuts and
all; what the build would refuse is said in the dialog in its words. The
dialog writes `rebend(...)`; a double-click on a **Rebend** row in the
timeline edits it.
