---
id: api/jog
title: jog(line, offset)
summary: Makes a step in a flat wall of a sheet metal part along a straight line drawn on it — two opposite bends of the same radius and angle with a short wall between them, so the far side ends up parallel to where it was, shifted by the offset. The larger side stays and the other steps toward the face the line is drawn on, with two 90° bends, the offset measured between the skins that face each other across the step; material is preserved (the flat pattern is unchanged, the far side comes closer). .measure("outside" | "overall"), .angle(), .flip(), .keep("other"), .fixedLength(), .radius() and .kFactor() change that. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, jog, joggle, offset bend, step, z bend, double bend]
symbols: [jog]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/hem, api/cutout, api/unbend, api/rebend, api/lofted-flange, concepts/flat-pattern, api/types/jog]
---

# jog

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the wall it steps.

```ts
jog(line, offset): IJog            // step the wall the line is on by offset, two 90° bends, the larger side staying
  .measure("inside" | "outside" | "overall")   // what the offset is measured between; default "inside"
  .angle(deg)                      // the angle of both bends; default 90, more than 0 and at most 90
  .flip()                          // step away from the face the line is drawn on instead of toward it
  .keep("larger" | "other")        // which side stays where it is; default "larger"
  .fixedLength()                   // the far side keeps its place: material is added, the flat grows
  .radius(r)                       // inside radius of both bends; default the rules'
  .kFactor(k)                      // K-factor of both bends; default the rules'
  .rules(sm)                       // follow these rules instead of the nearest sheetMetal()
```

## The line

The line is drawn and found exactly as `bend()`'s (`read_doc api/bend`): in a
sketch on the **face of a flat wall** (`sketch(base.endFaces(), …)`) that
returns it, `jog(marks.geometries.step, 10)`, or a straight edge of a curve
lying on the wall. It is carried on to the wall's outline and must **cross the
wall from edge to edge**, staying on that wall. One jog takes one line; for
two jogs write two statements.

## What it makes

The line divides the wall, and everything joined to it beyond the line, into
two sides. The side with **more material** stays (`.keep("other")` keeps the
other one; on equal sides the side to the right of the line, seen from the
face it is drawn on looking along it from its start, stays). The other side
steps **up**, toward the face the line is drawn on (`.flip()`: down), through
two bends turning opposite ways:

- the first bend is centred on the line, as a bend's is;
- a short middle wall follows, square to the walls at 90°, sloping at a
  smaller angle;
- the second bend turns back, so the far side is parallel to the wall it
  came from, shifted by the offset.

Both bends have the same radius, angle and K-factor (the rules', or
`.radius()` / `.kFactor()`). There is no `.align()`: the first bend is always
centred on the line.

## The offset

`.measure()` says which skins of the sheet the offset is measured between,
square to the walls:

| `.measure()` | From the wall that stays | To the side that stepped |
|---|---|---|
| `"inside"` (default) | the skin facing the step | the skin facing back: the gap between them |
| `"outside"` | the skin away from the step | the skin on the same side of the sheet: how far the sheet moved |
| `"overall"` | the skin away from the step | the skin away from the wall that stays: the height of the whole step |

With a sheet `t` thick these differ by `t`: `jog(l, 10)` moves the sheet 12,
`.measure("outside")` 10 and `.measure("overall")` 8.

The two bends need room: the offset must be more than the step two bends of
this radius and angle make with no wall between them, `(2r + t)(1 − cos θ)`
less `t` (inside), less nothing (outside) or plus `t` (overall). With the
rules of `sheetMetal(2)` (radius 2) at 90° that is 4 inside, 6 outside, 8
overall; at 45° it is 0, 1.757 and 3.757. A smaller offset, or exactly that
one (there would be no middle wall), is refused with the bound it must exceed.

## Material

By default **material is preserved**: the flat pattern is the outline before
the jog, with two bend lines; the far side comes closer by the developed
length of the step less its length seen from above. With the rules of
`sheetMetal(2)` (radius 2, K-factor 0.45) a 90° jog of 10 inside takes
2 × 4.555 + 6 = 15.111 of flat sheet and spans 6, so the far side ends 9.111
nearer.

`.fixedLength()` keeps the far side where it was seen square to the walls:
the flat pattern gets longer by that amount (9.111 here) instead. (At a
small angle with a small K-factor the step can take less flat than it spans;
then the flat gets shorter.)

The flat pattern's bend table lists the jog's two bends, one up and one down.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, jog } from "fluidcad/sheet-metal";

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

// The jog line on the top face, 60 from the left end; the sketch returns it.
const marks = sketch(base.endFaces(), () => {
  const step = line([60, 0], [60, 60]);
  vertical(step);
  fix(step.start(), [60, 0]);
  distance(step.start(), step.end(), 60);
  return { step };
});

// The 60 wide side stays; the 40 wide side moves 10 up, bottom skin to
// bottom skin, and ends 7.111 nearer (the flat is unchanged).
jog(marks.geometries.step, 10).measure("outside");
```

## Where it works

- A flat wall of any sheet metal part: a plain tab, or a wall of a part that
  has bends and flanges already. Walls, flanges and holes on the side that
  steps move with it; faces and edges picked there before the jog (a
  flange's edge) still resolve after it.
- The jog's bends are bends like any other: `unbend(j.bendFaces(0))` lays
  one flat, `rebend()` folds it back.
- A jog can be repeated: `repeat("linear", "x", { count: 2, offset: 40 }, j)`
  steps again where the repeat moves the line, which must land on a flat
  wall.

The part stays one sheet metal body: `get_scene_summary` (MCP) lists it with
two more walls and two more bends per jog.

## Errors

| Situation | Message |
|---|---|
| The offset is too small for the two bends | "The offset must be more than 4 mm for two bends of this radius and angle." Hint: "Use an offset of more than 4 mm, or a smaller radius or angle." |
| The step needs more flat wall past the line than there is, and a smaller offset fits | "The jog runs off the wall (needs 7.833 mm past the line, has 7 mm): use an offset under 4.166 mm." |
| No offset fits, and the other side has room | "The jog runs off the wall (needs 7.833 mm past the line, has 6 mm): use .keep("other")." (the dialog says "use Fixed side Other.") |
| The step reaches a bend past the line | "The jog runs into a bend (needs 7.833 mm of flat wall past the line, has 6 mm)…", with the same endings |
| The first bend's strip is too near an edge or a bend | "There is not enough flat material around the line for the jog's first bend (needs 4.555 mm)." |
| The side that steps runs into the part | "The jog runs into the part." |
| The line is not on a flat wall (a plane, a bend, another body) | "Draw the jog line on a flat wall." |
| Carried on, the line does not cross the wall from edge to edge | "The jog line must cross the wall from edge to edge." |
| The line runs into a bend or onto another wall | "A jog line must stay on one wall." |
| More than one line | "jog() takes one line; got 2." |
| `jog(l, 0)`, `.angle(120)`, `.measure("middle")`, `.keep("smaller")`, `.radius(0)`, `.kFactor(2)` | "jog: the offset must be greater than 0; got 0." and the like |
| A repeat moves the line off every wall | "jog: the line of this copy is not on a wall of the part." |
| No `sheetMetal()` before it, or a body no sheet metal tool built | the rules' message / "This body was not made with sheet metal tools." |

All are build errors on the statement's row; the render goes on.

## Accessors

| Accessor | Selects |
|---|---|
| `bendFaces()` | The faces of the jog's two bends, both sides of the sheet: four faces, the first bend's first. |
| `fixedWall()` | The wall on the side of the line that stayed: its skin on the side the line was drawn on. `fixedWall("back")` is the other skin. |
| `middleWall()` | The wall between the two bends; `middleWall("back")` its other skin. |
| `farWall()` | The wall beyond the jog, where it stepped to; `farWall("back")` its other skin. |

### Sketching on a wall after a jog

After a jog the face the line was drawn on is three walls on three planes,
with the two bends between them, so the accessor that named it
(`base.endFaces()`) no longer names one plane. Name the wall through the
jog:

```js
const j = jog(marks.geometries.step, 10);
sketch(j.farWall(), () => { /* on the stepped side */ });
sketch(j.fixedWall("back"), () => { /* under the side that stayed */ });
```

- No argument is the skin on the side of the sheet the line was drawn on;
  `"back"` is the other skin. The walls are read from what the jog built,
  not found by their position, so `.flip()`, `.keep("other")` and the angle
  do not change which is which.
- They follow later features: a hole cut in the far wall, a flange on its
  edge, an `unbend()` … `rebend()` round trip, a bend that moves the whole
  jog.
- A sketch or plane on a selection whose faces are not on one plane is
  refused: "The selection names 5 faces that are not on one plane, so it
  gives no plane to build on." Hint: "A fold left that face as walls on
  different planes. Name one wall through the fold: jg.fixedWall(),
  jg.middleWall() or jg.farWall(), with jg the jog "Jog 1"." The same
  refusal names a later fold's walls when that fold split the wall asked
  for.
- In the UI a click on a wall to start a sketch writes these accessors,
  binding the jog to a variable if it has none.

## In the UI

**Sheet Metal ▸ Jog** opens the Jog dialog: click the line drawn in a sketch
on a wall, and type the **Offset**. The side that steps is previewed in its
new place, and an arrow on the model points to the side that stays: click
it, or choose **Fixed side** Larger / Other, to swap. **Measure** (Inside,
Outside, Overall) says what the offset is measured between. **Angle** and
**Flip** set both bends' angle and the direction of the step. **Preserve
material** is on by default; turned off, the dialog writes `.fixedLength()`.
**Override rules** holds the bends' radius and K-factor. A refused jog shows
the reason under the dialog while you choose, and Apply refuses the same. The
dialog writes `jog(...)` with the chain it needs; a double-click on a **Jog**
row in the timeline edits it.
