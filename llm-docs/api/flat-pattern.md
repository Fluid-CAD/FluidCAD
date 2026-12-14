---
id: api/flat-pattern
title: flatPattern([face])
summary: Chooses how a sheet metal part is unfolded — the wall that stays fixed, the face given lying on the bench. Builds no geometry; the flat pane, its bend table and the DXF / SVG flat pattern exports (export with flat true, get_flat_pattern) read it. Without it a part's first wall stays fixed on its sketch's face. The flat pattern itself is computed from the folded part on demand, so it is never out of date. Imported from fluidcad/sheet-metal, not fluidcad/core.
tags: [api, sheet-metal, flat pattern, unfold, development, bend table, dxf, laser, fixed face]
symbols: [flatPattern]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend, api/types/flat-pattern]
---

# flatPattern

Imported from `fluidcad/sheet-metal` (its own module, not `fluidcad/core`).
Written outside a sketch, after the part's sheet metal features; the UI's
**Set** in the flat pane writes it at the end of the part.

```ts
flatPattern(): IFlatPattern            // the defaults, stated: records nothing
flatPattern(face): IFlatPattern        // this wall stays fixed; this face lies on the bench
  .part(body)                          // the part, when flatPattern() has no face and the file holds several sheet metal parts
```

A sheet metal part always has a flat pattern (or a reason it has none):
nothing needs to be written to get one. The statement only chooses the
**fixed wall**, the one that stays where it is while every other wall is laid
flat around it, and which of its two faces lies on the bench.

- **Default:** the part's first wall, on the face its sketch is drawn on (a
  base `tab()`: the face on the sketch plane; a `contourFlange()`: the face on
  the drawn line). A part with no wall is fixed on its first bend.
- **`flatPattern(face)`:** `face` is one flat face of a wall (`startFaces()`,
  `endFaces()` of the feature that made the wall). Not a bend's face, not a
  face round the thickness.

## Up and Down

The flat is seen from above as it lies on the bench, the fixed face down. A
bend is **Up** when its flange rises toward the viewer, **Down** when it goes
away. Fixing the other face of the same wall mirrors the flat and turns every
Up into Down. The `BEND_UP` / `BEND_DOWN` layers of the export, the table's
Direction and `get_flat_pattern`'s `direction` all use this meaning.

## The face changes the area

The flat is made from the face on the bench. At a mitred corner a wall's
outside face runs one thickness further than its inside face, so each mitred
end adds `t × the wall's straight height` to the area. The size does not
change. A closed corner, or walls leaning toward each other, leave a slit on
the corner's bisector; a slit of no width is drawn as a line on the cut
layer.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange, flatPattern } from "fluidcad/sheet-metal";

sheetMetal(2);

// A tray: a base 100 × 60, four walls 20 high, mitred at the corners.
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
flange(20, base.endEdges());

// The floor (the base's top face) on the bench: the four bends are Down.
flatPattern(base.endFaces());
```

The tray's flat is 133.11 × 93.11 either way: the base between its bends
(100 − 2 × (R + t) = 92), two bends of allowance π/2 × (R + K t) = 4.555, two
walls straight for 20 − 4 = 16. Fixed on the bottom face (the default) its
area is 10 997.11 mm²; on the floor 10 741.11 mm², 8 mitred ends × 16 × 2 less.

## Reading and exporting it

- `get_flat_pattern` (MCP) returns per sheet metal part: the fixed wall and
  whether a statement chose it, the size, the area, the bend table (number,
  angle, direction, inside radius, K-factor, allowance, length) and any unfold
  error.
- `export` with `format: "dxf"` or `"svg"` and `flat: true` writes one part's
  flat (`part`: its solid's shape id or its part name, needed when there
  are several), seen from above with the fixed face on the
  bench, its lower-left corner at 0, 0, in the document's unit. Each kind of
  line has its own layer: `outer` OUTER 7 continuous, `inner` INNER 7
  continuous, `bend-up` BEND_UP 5 dashed, `bend-down` BEND_DOWN 1 dashed,
  `bend-extent` BEND_EXTENT 8 continuous and not exported. The project's
  saved table (`fluidcad.json` `flatExport.layers`) applies over the defaults;
  `layers` changes kinds for one export.
- CLI: `fluidcad export dxf --flat` (or `svg --flat`) writes every sheet metal
  part, one file each; `--layer bend-up=color:5,linetype:dashed` and
  `--bend-lines off` as above.

## Several parts

Each sheet metal part has its own flat pattern and its own statement: a face
names its part. `flatPattern()` with no face records nothing, it only states
the defaults; `.part(body)` names the part it is about when the file holds
several. Parts that are not sheet metal have no flat pattern.

## When a part has no flat pattern

The pane, `get_flat_pattern` and the export give the reason, and the faces in
the way: the flat overlaps itself (two walls named; e.g. flanges meeting at an
inside corner), the sheet closes on itself (a tube: leave a gap), an ordinary
feature such as `extrude()` added material that is not sheet metal (cuts are
fine), or a wall is not joined to the rest by a bend.

## Errors

| Situation | Message |
|---|---|
| Written inside a sketch | "flatPattern() is written outside a sketch: it chooses how a sheet metal part is unfolded." |
| Two arguments, or one that is not a scene object | "flatPattern() takes the face that lies on the bench, e.g. flatPattern(base.startFaces()); got …" |
| The selection holds several faces, or no face | "flatPattern() takes one face: the face of a wall that lies on the bench." |
| A bend's face, or a face round the thickness | `flatPattern: …` naming why, with a hint to pick the top or bottom face of a wall |
| A face of a body that is not sheet metal | "flatPattern: this face is not a face of a sheet metal part." |
| `.part(body)` and a face of another body | "flatPattern(): the face is not on the body .part() names." |
| An earlier feature removed the face | "flatPattern: the face is no longer in the part." |
