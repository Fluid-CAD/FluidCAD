---
id: api/contour-flange
title: contourFlange(profile[, edges])
summary: Folds an open sketch profile of lines and tangent arcs into sheet metal walls and bends — every straight segment a wall, every sharp corner a bend of the rules' radius, every arc a bend of its own radius. Alone it starts a sheet metal part, the profile swept along its sketch's normal by a distance (one direction, two, or symmetric) with the sheet to the left, right or centre of the profile; given straight edges of a wall it runs the profile along them, joined to the wall by a bend that starts on the edge, over the whole edge or part of it, mitred where edges meet. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, contour flange, profile, channel, hat, z, bend, wall, base flange]
symbols: [contourFlange]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend, concepts/flat-pattern, api/types/contour-flange]
---

# contourFlange

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the `sheetMetal()` statement.

```ts
contourFlange(profile): IContourFlange           // starts a part: chain .distance(d)
  .distance(d)                                    // swept d along the sketch plane's normal
  .distance(d1, d2)                               // d1 along the normal, d2 against it
  .symmetric()                                    // with .distance(d): d/2 each way
  .side("left" | "right" | "center")              // which side of the profile the sheet goes to; default "left"
contourFlange(profile, edges): IContourFlange    // runs the profile along straight edges of a wall
  .width(w) | .width(w).offset(o[, "end"]) | .inset(a, b)   // part of each edge, as flange()
  .miter(false)  .gap(g)  .cornerRelief("square" | "round" | "closed")   // corners of several edges, as flange()
  .radius(r)                                      // inside radius of the sharp corners' bends; default the rules'
  .kFactor(k)                                     // K-factor of every bend; default the rules'
  .rules(sm)                                      // follow these rules instead of the nearest sheetMetal()
  .add() | .new()                                 // join what it touches (default) | keep it as its own body
```

## The profile

One **open** chain of lines and arcs in a sketch, end to end, with no
branches. Every straight segment becomes a wall, and every **sharp corner**
between two segments a bend of the rules' inside radius (`.radius()` for
another). Every **arc** becomes a bend of its own radius — a drawn fillet, a
large rolled region, or a curled end. An arc must meet the segments beside
it tangentially, and turn 180° at most.

The drawn profile is **one face of the sheet**, so each wall lies on its
segment. At a corner that face is rounded by the bend's inside radius where
it is the inside of the bend, and by the radius plus the thickness where it
is the outside: drawing an L with the sheet inside the corner, its 50 and 30
segments are the outside faces, and the walls are 50 and 30 long outside.

## Starting a part

Without edges the profile is swept along its sketch plane's normal by
`.distance()`. The thickness is the rules'; with no `.side()` the sheet is
to the **left** of the profile, looking along it from its start with the
sketch's normal towards you (the start is where its first drawn segment
starts). `.side("right")` puts it on the other side, `.side("center")` half
each side.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, contourFlange } from "fluidcad/sheet-metal";

sheetMetal(2);

// A hat on the front plane: a 20 brim, 30 up, 40 across, 30 down, a 20 brim.
const hat = sketch("xz", () => {
  const a = line([0, 0], [20, 0]);
  const b = line([20, 0], [20, 30]);
  const c = line([20, 30], [60, 30]);
  const d = line([60, 30], [60, 0]);
  const e = line([60, 0], [80, 0]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  coincident(c.end(), d.start());
  coincident(d.end(), e.start());
  horizontal(a);
  vertical(b);
  horizontal(c);
  vertical(d);
  horizontal(e);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 20);
  distance(b.start(), b.end(), 30);
  distance(c.start(), c.end(), 40);
  distance(d.start(), d.end(), 30);
  distance(e.start(), e.end(), 20);
});

// Swept 120 along the front plane's normal: 5 walls and 4 bends of radius 2,
// the sheet above the brims and inside the hat (the profile's left).
const channel = contourFlange(hat).distance(120);
```

The front plane's normal points towards −y, so the channel runs from y = 0
to y = −120; `.distance(60, 60)` or `.distance(120).symmetric()` centres it
on the sketch.

## Along edges

Given one or more straight edges of a wall of a sheet metal part, the
profile is swept along each of them instead. Sketch it on a plane square to
**one of the edges**, **starting on that edge** — usually at one end of it;
which place that edge has in the list does not matter. The profile is then
the face the edge lies on, every edge gets the same section, and the sheet continues the
wall's thickness (`.side()` does not apply). Where the profile leaves the
edge at an angle, a bend of the rules' radius joins it to the wall,
**starting on the edge**: the wall is not trimmed, and the drawn profile
stands out from the edge by that bend's setback (2 for a right-angled bend
of radius 2 on its inside). A profile that leaves the edge in the wall's own
plane continues the wall without a bend.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, contourFlange } from "fluidcad/sheet-metal";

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

// On the side plane (x = 0, square to the front edge), from the edge's end
// at y = 0, z = 2: 30 up, then 20 out (towards −y).
const lip = sketch("yz", () => {
  const up = line([0, 2], [0, 32]);
  const out = line([0, 32], [-20, 32]);
  coincident(up.end(), out.start());
  vertical(up);
  horizontal(out);
  fix(up.start(), [0, 2]);
  distance(up.start(), up.end(), 30);
  distance(out.start(), out.end(), 20);
});

// Along the front edge of the plate's top face: a wall up and a lip out.
contourFlange(lip, base.endEdges(1));
```

`.width()`, `.offset()` and `.inset()` place it on part of each edge, as
on a flange (`read_doc api/flange`). Since the wall is never trimmed, no
bend relief is cut.

Several edges each get the same section. Where two of them meet at an
outside corner the sections are mitred on the line halving the corner, the
rules' gap apart (`.gap()`, `.miter(false)` for square ends), and where the
first bends meet a corner relief is cut and those bends are taken back
(`.cornerRelief()`), as a flange's. `contourFlange(lip, [base.endEdges(1),
base.endEdges(0)])` runs the lip round the front-left corner, and
`contourFlange(lip, base.endEdges())` round the whole plate.

## Accessors

| Accessor | Selects |
|---|---|
| `startFaces()` | The walls' faces on the profile's side (for `"center"`, the side `"left"` would put there). |
| `endFaces()` | The walls' faces on the other side. |
| `bendFaces()` | The faces of every bend, both sides. |
| `sideFaces()` | The narrow faces round the thickness. |
| `endEdges()` | The two long edges of the profile's far end: `endEdges(0)` on the profile's side, `endEdges(1)` on the other (along n edges: 0 … n − 1, then n … 2n − 1). A flange or another contour flange goes there next. |
| `startEdges()`, `sideEdges()` | The other edges of the start faces and of the narrow faces. |

## Errors

| Situation | Message |
|---|---|
| A closed profile | "contourFlange() needs an open profile." — use `tab()` |
| Branches, or several chains | "The profile must be one chain." |
| A spline or an ellipse | "Only lines and arcs can be folded." |
| A segment shorter than its bends need | "The profile's segment 2 (3 mm) is too short for its bends: it needs at least 4 mm." |
| An arc that meets a segment at a corner, or turns more than 180° | says which |
| An arc too tight for the sheet on the outside of its bend | names it and the radius it needs |
| Along edges: the sketch is square to none of the edges, or the profile starts on none of those it is square to | "The profile's sketch is not square to the edge." / "The profile does not start on the edge." |
| Starting a part without `.distance()`; `.distance()`, `.symmetric()` or `.side()` with edges; `.width()` and the corner options without | says which |
| No `sheetMetal()` before it | the rules' message, with the line to add |
