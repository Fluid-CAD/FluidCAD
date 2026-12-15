---
id: api/bend
title: bend(lines)
summary: Folds a flat wall of a sheet metal part along a straight line drawn on it — a sketch line on the wall's face, or a straight edge of a curve lying on it. Material is folded, not added, so the part's flat pattern is the same before and after. The side with more material stays and the other turns 90° up toward the face the line is drawn on, the bend centred on the line; .angle(), .flip(), .keep("other"), .align("start" | "end"), .radius() and .kFactor() change that. Several lines in a list each get a bend, alike. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, bend, fold, sketched bend, bend line, crease, hold side]
symbols: [bend]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend, concepts/flat-pattern, api/types/bend]
---

# bend

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the wall it folds.

```ts
bend(line): IBend                  // fold the wall the line is on, 90°, the larger side staying
bend([l1, l2]): IBend              // one bend on each line, all alike
  .angle(deg)                      // how far the moving side turns; default 90, more than 0 and less than 180
  .flip()                          // fold away from the face the line is drawn on instead of toward it
  .keep("larger" | "other")        // which side stays where it is; default "larger"
  .align("center" | "start" | "end")   // where the bend sits on the line; default "center"
  .radius(r)                       // inside radius; default the rules'
  .kFactor(k)                      // K-factor; default the rules'
  .rules(sm)                       // follow these rules instead of the nearest sheetMetal()
```

## The line

Draw the line in a sketch on the **face of a flat wall**
(`sketch(base.endFaces(), …)`) and have the sketch return it, so the bend can
name it: `bend(marks.geometries.fold)`. A straight edge of a curve lying on
the wall works too: `bend(intersect(base.endFaces(), plane("yz", { offset: 30 })))`
folds where the plane cuts the wall.

The line is carried on, both ways, to the wall's outline, so it can be shorter
than the wall. Carried on, it must **cross the wall from edge to edge**,
staying on that one wall: a line that runs into a bend, or past the wall onto
another, is refused. An edge of the part itself lies on its wall's outline, so
it never crosses the wall: draw a line instead.

The sketch may come before other bends: the line is then found on its face as
those bends left it, so one sketch can hold the lines of several `bend()`
statements. A line that moved with an earlier bend is refused ("bend: the face
its line was drawn on is no longer in the part.").

## Which side moves

The line divides the wall, and everything joined to it beyond the line, into
two sides. With no `.keep()` the side with **more material** stays and the
other moves; `.keep("other")` keeps the other one. Flanges and walls on the
moving side move with it, and so do holes. When the two sides are equal, the
side to the right of the line, seen from the face it is drawn on looking
along it from its start, stays.

The moving side turns **up**, toward the face the line is drawn on, by the
angle. `.flip()` turns it down, away from that face.

## Where the bend sits

The bend takes a strip of the flat wall as wide as its bend allowance:
`BA = angle × (r + k × t)`, the angle in radians, `r` the inside radius, `k`
the K-factor, `t` the thickness. With the rules of `sheetMetal(2)` (radius 2,
K-factor 0.45) a 90° bend takes π/2 × (2 + 0.45 × 2) = 4.555 mm.

| `.align()` | The line is | The strip |
|---|---|---|
| `"center"` (default) | the bend's centre line | BA/2 to each side of the line |
| `"start"` | the edge of the bend on the side that stays | from the line toward the side that moves |
| `"end"` | the edge of the bend on the side that moves | from the line toward the side that stays |

The strip must be flat material, on that one wall: a line too near the
wall's edge or another bend, or a strip that would reach where the wall gets
wider (a line on the root of an ear, centred), is refused with the width it
needs. When the strip would fit at another alignment, tried in the order
center, start, end, the message names it: on the root of an ear, centred, it
ends `: use .align("start").`, so the bend lies in the ear. When none fits,
the message names none and its hint says to move the line or use a smaller
radius.

## Several lines

`bend([l1, l2])` makes one bend on each line, with the same options, one
after the other. A later line on the side that moves moves with it. To fold
one ear up and another down, write two statements.

## The flat pattern

The flat pattern after a bend is the outline before it, with a bend line
where the bend is: the same size, the same area, the same holes. The side
that stays keeps the wall's place in the part, so the flat pattern's default
fixed wall (the part's first wall) is still the wall it was. A hole in the
strip is carried round the bend, and the flat shows it round again.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, bend } from "fluidcad/sheet-metal";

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

// The bend line on the top face, 60 from the left end; the sketch returns it.
const marks = sketch(base.endFaces(), () => {
  const fold = line([60, 0], [60, 60]);
  vertical(fold);
  fix(fold.start(), [60, 0]);
  distance(fold.start(), fold.end(), 60);
  return { fold };
});

// The 60 wide side stays; the 40 wide side turns 45° up.
bend(marks.geometries.fold).angle(45);
```

## Accessors

| Accessor | Selects |
|---|---|
| `bendFaces()` | The faces of the bends the statement made, both sides of the sheet. |
| `movedFaces()` | The faces of the sheet's two sides that moved: the walls and bends beyond each line, in their folded place. |
| `fixedWall()` | The wall on the side of the line that stayed: its skin on the side the line was drawn on. `fixedWall("back")` is the other skin. |
| `farWall()` | The wall beyond the line, in its folded place; `farWall("back")` its other skin. |

### Sketching on a wall after a bend

After a bend the face the line was drawn on is two walls on two planes with
the bend between them, so the accessor that named it (`base.endFaces()`) no
longer names one plane. Name the wall through the bend:

```js
const b = bend(marks.geometries.fold);
sketch(b.farWall(), () => { /* on the folded side, inside the fold */ });
sketch(b.fixedWall(), () => { /* on the side that stayed */ });
```

- No argument is the skin on the side of the sheet the line was drawn on;
  `"back"` is the other skin. The walls are read from what the bend built,
  not found by their position.
- A bend of several lines takes the line first, counted from 0 in the order
  written: `b.farWall(1)`, `b.fixedWall(1, "back")`. Each is the wall as
  the whole statement leaves it: in a channel folded by two lines,
  `fixedWall(0)` and `fixedWall(1)` are both the base. A line the bend does
  not have is refused: "bend: farWall(2) names the wall at line 2, and this
  bend has 2 lines."
- They follow later features: a cut, a flange, an `unbend()` … `rebend()`
  round trip, a later bend that moves the wall.
- A sketch or plane on a selection whose faces are not on one plane is
  refused: "The selection names 3 faces that are not on one plane, so it
  gives no plane to build on." Hint: "A fold left that face as walls on
  different planes. Name one wall through the fold: bd.fixedWall() or
  bd.farWall(), with bd the bend "Bend 1"."
- In the UI a click on a wall to start a sketch writes these accessors,
  binding the bend to a variable if it has none.

The part stays one sheet metal body: `get_scene_summary` (MCP) lists it with
`sheetMetal: { thickness, walls, bends }`, one more wall and one more bend
per line. Faces and edges picked on the moving side before the bend (a
flange's edge, a face given to a later feature) still resolve after it.

A bend can be repeated: `repeat("linear", "x", { count: 2, offset: 40 }, b)`
folds again where the repeat moves the line, which must land on a flat wall.

## Errors

| Situation | Message |
|---|---|
| The line is not on a flat wall of a sheet metal part (drawn on a plane, on a bend, on another body) | "Draw the bend line on a flat wall." |
| Carried on, the line does not cross the wall from edge to edge (an edge of the part, a line along the outline) | "The bend line must cross the wall from edge to edge." |
| The line runs into a bend or onto another wall | "A bend line must stay on one wall." |
| The strip is too near the wall's edge or a bend, or reaches where the wall gets wider, and fits at another alignment | "There is not enough flat material around the line for this bend (needs 4.555 mm): use .align("start")." (the alignment that fits; the dialog says "use alignment Start.") |
| The same, and no alignment fits | "There is not enough flat material around the line for this bend (needs 4.555 mm)." Hint: "Move the line away from the edge or the bend next to it, or use a smaller radius." |
| Two lines of one statement too close | "There is not enough flat material around the line for this bend: another line of the statement lies in its bend." |
| The moving side, folded, runs into the side that stays | "The folded side runs into the part." |
| A curved line | "bend() takes straight lines." |
| Lines on two bodies | "All lines of one bend must be on the same part." |
| The line moved with a bend before it (or its face is gone) | "bend: the face its line was drawn on is no longer in the part." |
| `.angle(180)`, `.radius(0)`, `.kFactor(2)`, `.keep("smaller")`, `.align("middle")` | "bend: the angle must be more than 0° and less than 180°; got 180." and the like |
| A repeat moves the line off every wall | "bend: the line of this copy is not on a wall of the part." |
| No `sheetMetal()` before it, or a body no sheet metal tool built | the rules' message / "This body was not made with sheet metal tools." |

All are build errors on the statement's row; the render goes on.

## In the UI

**Sheet Metal ▸ Bend** opens the Bend dialog: click lines drawn in a sketch
on a wall (each click adds a line or takes it off), then set the Angle and
Flip. The side that moves is previewed folded, and an arrow on the model
points to the side that stays: click it, or choose **Fixed side** Larger /
Other, to swap. **Alignment** (Center, Start, End) places the bend on the
line. **Override rules** holds this bend's radius and K-factor. The dialog
writes `bend(...)` with the chain it needs; a double-click on a **Bend** row
in the timeline edits it. To fold one line up and another down, apply two
bends.
