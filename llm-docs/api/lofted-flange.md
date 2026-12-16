---
id: api/lofted-flange
title: loftedFlange(first, second)
summary: Makes a sheet metal transition between two sketch profiles on parallel planes — a square-to-round, a cone, a hopper — that unfolds into a flat pattern. Straight sides become flat walls; curves become flat facets with a bend of the rules' radius between each two (.facets(n) or .tolerance(t)), or stay smooth with .rolled() where they are a cone or a cylinder; a sharp corner needs no rounding. Closed profiles are split by the rules' gap at the rip (.rip(point)). .side("inside" | "center") puts the thickness elsewhere. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, 3d, sheet-metal, lofted flange, transition, square to round, cone, hopper, duct, loft]
symbols: [loftedFlange]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/hem, api/cutout, api/unbend, api/rebend, api/jog, concepts/flat-pattern, api/types/lofted-flange]
---

# loftedFlange

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the two sketches it joins. It can start a
part (after `sheetMetal()`), like `tab()` and `contourFlange()`.

```ts
loftedFlange(first, second): ILoftedFlange   // a transition between two sketch profiles on parallel planes
  .facets(n)                       // bends per curved region; default from the tolerance
  .tolerance(t)                    // how far a facet may stand off its curve; default 0.1 mm (not with .facets())
  .rolled()                        // keep a curve smooth where it is a cone or a cylinder
  .rip([x, y, z])                  // closed profiles: where the sheet is split; default the middle of the longest straight side
  .side("outside" | "inside" | "center")   // where the thickness goes; default "outside"
  .kFactor(k)                      // K-factor of every bend; default the rules'
  .rules(sm)                       // follow these rules instead of the nearest sheetMetal()
  .new()                           // keep it as a body of its own
```

## The profiles

Two sketches on **parallel planes** (`sketch("xy", …)` and
`sketch(plane("xy", { offset: 80 }), …)`), each **one chain of lines and
arcs**, both open or both closed. A closed profile bulges outward
everywhere (a square, a rectangle, a circle, a stadium, a rounded
rectangle; no inward corner). Either may be drawn clockwise or
counter-clockwise, and either may be the first.

Walking both profiles the same way round, the sheet joins the places where
they run in the same direction:

- a straight side faces a parallel straight side (one flat wall between
  them), or the one point of a curve or the corner that runs its way (a
  triangular wall);
- a corner faces a corner that turns as far (one bend between two walls),
  or a curve, or part of a corner;
- a curve faces a curve, a corner or straight sides.

Two closed profiles always match: a square to a larger square, a square to a
circle, a rounded square to a circle, a circle to a circle, a stadium to a
stadium, a rectangle to another rectangle, a square to a square turned 45°
(eight triangular walls). Two open profiles must start and end in the same
directions and turn the same way between: an open L to an open L, a U to a
U; an L to a straight line is refused ("The profiles do not turn the same
way.").

## What it makes

- **A straight side** becomes one flat wall.
- **A corner facing a corner** becomes one bend of the rules' radius between
  the two walls: a hopper between two plain squares has four walls and four
  bends.
- **A curve** (an arc facing an arc, or facing a corner) is cut into flat
  facets at even steps of direction, each touching both profiles, with a
  bend of the rules' radius between each two. The bends follow the straight
  lines of the transition, so between a corner and a quarter circle they fan
  out from the corner.
- **A sharp corner facing a curve needs no rounding in the sketch**: it is
  rounded by the bend radius (a little more where the fanned bends need
  the room), and the facets start from that rounded corner. A plain 100 mm
  square to a Ø60 circle works as drawn. The same goes for a corner facing
  only part of another corner (a square to a turned square).
- **`.rolled()`** keeps a curve smooth where both arcs are on one axis: a
  cone (two radii) or a cylinder (the same radius). Round to round is one
  rolled cone. A curve that is no cone — the corner of a square-to-round —
  stays faceted, and the statement carries a warning: "a curved region is
  neither a cone nor a cylinder, so it stays faceted."

`.facets(12)` gives every curved region 12 bends: a circle facing a circle
becomes 12 flat facets; each corner of a square-to-round fans out along 12
bend lines. Without it the count comes from `.tolerance(t)`, the most a
facet may stand off the curve it replaces (0.1 mm by default: 10 bends for
a quarter of a Ø60 circle).

The sheet is as thick as the rules say (`sheetMetal(t)`); there is no
thickness of its own.

## The rip

Closed profiles would make a closed sheet, which cannot unfold: the sheet is
split along one straight line of the transition, by the rules' gap
(`sheetMetal(2).gap(0.5)`; 0.1 mm by default).

- By default: the middle of the longest straight side of the first profile
  (of the second, when the first has none); two circles are split where the
  first circle starts.
- `.rip([x, y, z])`: the point of the first profile nearest the given one.
  On a straight side the split crosses that wall there. On a curve facing
  straight sides (a circle to a square) it moves to the nearest place the
  curve faces a side. Round to round it can be anywhere.
- A split cannot run into a corner or through a curve facing a curve of
  another radius: "The sheet cannot be split there: the rip must cross a
  flat wall."

The wall it crosses becomes two walls. Round to round and faceted, the split
takes the place of one bend: 12 facets, 11 bends.

## Side

`.side()` says where the thickness goes from the profiles: `"outside"` (the
default) keeps the profiles as the inside of the part, `"inside"` as its
outside, `"center"` puts half each way. For open profiles the outside is the
outside of their corners (the right of a profile that turns neither way).

## Flat pattern

The part unfolds like any sheet metal part (`get_flat_pattern`, the Flat
Pattern pane, DXF / SVG export; see [[concepts/flat-pattern]]): the walls and
facets as drawn, each bend as a strip with its bend line. A rolled cone
develops into its annular sector, with true arcs in the export; in the bend
table a cone between walls is marked "cone", its angle the turn about the
cone's axis, its radius and allowance where the cone is widest. A part that
is one rolled cone has no bend line.

By default the profiles' face lies on the bench, so a transition with the
sheet outside is seen from outside and its bends read **Down**.

```fluid.js
import { sketch, plane, line, circle } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical, diameter } from "fluidcad/constraints";
import { sheetMetal, loftedFlange } from "fluidcad/sheet-metal";

sheetMetal(2);

// A plain 100 mm square on the top plane.
const base = sketch("xy", () => {
  const b = line([-50, -50], [50, -50]);
  const r = line([50, -50], [50, 50]);
  const t = line([50, 50], [-50, 50]);
  const l = line([-50, 50], [-50, -50]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [-50, -50]);
  distance(b.start(), b.end(), 100);
  distance(r.start(), r.end(), 100);
});

// A Ø60 circle 80 above it.
const top = sketch(plane("xy", { offset: 80 }), () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});

// Four flat sides and four fans of 8 bends, split in the middle of the front side.
loftedFlange(base, top).facets(8);
```

## With the other tools

- `flange(10, lf.startEdges(2))` / `hem(6, lf.endEdges(2))`: on the straight
  end edge of a wall. `startEdges()` are the long edges along the first
  profile, `endEdges()` along the second: one per wall and one per bend in
  the order the profiles run from the rip, on the profiles' face first, then
  on the other face.
- `cutout(sketch)` cuts through its walls; `jog(line, offset)` steps a wall.
- `unbend(lf.bendFaces(0))` … `rebend(u)` lays one of its bends flat and
  folds it back. A rolled cone is not unbent: "A rolled cone cannot be laid
  flat with unbend()."
- `repeat("linear" | "mirror", …, lf)` repeats it with its two sketches.

## Errors

| Situation | Message |
|---|---|
| One profile open, the other closed | "Both profiles must be open, or both closed." |
| Both sketches on one plane | "The profiles must be on different planes." |
| Planes that are not parallel | "The profiles' planes must be parallel." |
| Open profiles that start or end in different directions, or turn differently | "The profiles do not turn the same way." |
| A closed profile with an inward corner | "A closed profile must bulge outward everywhere." |
| A spline or an ellipse in a profile | "Only lines and arcs can be folded." |
| Branches, or several chains in one sketch | "Each profile must be one chain." |
| A curve tighter than the bend radius, or facets too narrow for their bends | "A wall of the transition has no flat left between its bends." Hint: a smaller bend radius, or `.rolled()` where the curve is a cone |
| A side shorter than the rounding of its corners | "A side of a profile is too short for the bends at its corners (radius 2 mm)." |
| A sharp corner between an arc and its neighbour, facing a curve | "A sharp corner between an arc and its neighbour faces a curve of the other profile." |
| A rip where no flat wall can be split | "The sheet cannot be split there: the rip must cross a flat wall." |
| A rolled region tighter than the thickness | "A rolled region of the transition is tighter than the sheet is thick." |
| `.facets(0)`, `.tolerance(0)`, `.facets()` with `.tolerance()`, `.side("left")`, `.kFactor(2)` | "loftedFlange: the number of facets must be a whole number of 1 or more; got 0." and the like |
| No `sheetMetal()` before it | the rules' message |

All are build errors on the statement's row; the render goes on.

## Accessors

| Accessor | Selects |
|---|---|
| `startFaces()` / `endFaces()` | The walls' faces on the profiles' side / on the other side of the sheet. |
| `bendFaces()` | The faces of the bends (and rolled regions), both sides. |
| `sideFaces()` | The narrow faces: along both profiles, and the two sides of the rip. |
| `startEdges()` / `endEdges()` | The long edges along the first / second profile. |
| `sideEdges()` | The other edges. |

## In the UI

**Sheet Metal ▸ Lofted Flange** (Quick Find: "lofted flange", "transition",
"square to round", "cone", "hopper", "duct"). Pick the two sketches
(**Profile 1**, **Profile 2**); the preview shows the transition and a
marker where it is split. **Shape**: Faceted or Rolled. **Facets**: by
tolerance or by count. **Rip point**: click a point on Profile 1 to move the
split. **Side**: Outside, Inside, Center. **Thickness**: in a part with no
rules yet, a field that writes `sheetMetal(t)` before the statement;
otherwise the rules' thickness with a link to the Rules dialog. **Override
rules**: the K-factor. A double-click on the "Lofted Flange 1" row edits it.
