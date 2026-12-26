---
id: concepts/flat-pattern
title: "The flat pattern of a sheet metal part — reading it, the face on the bench, exporting it"
summary: "Every sheet metal part has a flat pattern, computed from the folded part on demand: nothing is written in the model to get one, and there is no flat pattern statement. get_flat_pattern reads its size, area, walls and bend table, or why the part cannot be unfolded; export with flat true writes it as a DXF or an SVG with a layer per kind of line. By default the part's first wall stays fixed, its sketch-plane side on the bench; `face` on either tool lays another face down for that call. The flat is the blank a square cut makes, the same from either side: at a mitred corner a wall ends at its inside length, and a hole is what is open on both faces."
tags: [concept, sheet-metal, flat pattern, unfold, development, bend table, dxf, svg, laser, fixed face, mitre]
seeAlso: [api/sheet-metal, api/tab, api/flange, api/contour-flange, api/bend, api/jog, api/lofted-flange, api/hem, api/cutout, api/unbend, api/rebend]
---

# The flat pattern

A sheet metal part always has a flat pattern, or a reason it has none. It is
worked out from the folded part each time it is asked for, so it is never out
of date. **Nothing is written in the model to get one**: flattening is done
after the model, and `fluidcad/sheet-metal` has no flat pattern statement.

## The fixed wall and the face on the bench

When a part is unfolded one wall stays where it is, one of its two faces on
the bench, and every other wall is laid flat around it.

- **Default:** the part's first wall, on the face its sketch is drawn on (a
  base `tab()`: the face on the sketch plane; a `contourFlange()`: the face on
  the drawn line). A part with no wall is fixed on its first bend.
- **Another face:** `face` on `get_flat_pattern` and on `export` with
  `flat: true` (`args.fixed: { face }` with `output: "flat-pattern"`) — the index of a face of the folded solid, one of a wall's
  two. `get_flat_pattern` lists them as `walls[].faces`;
  `get_face_properties` tells the two apart by their normals. It applies to
  that call only: nothing is kept, and nothing is written to the file. In
  the app the same choice is the flat pane's **Set Face**, held by the pane
  while the file is open and never saved with it.
- A bend's face, or a face round the thickness, is refused
  (`fixed-not-wall`): pick the top or bottom face of a wall.

## Up and Down

The flat is seen from above as it lies on the bench, the fixed face down. A
bend is **Up** when its flange rises toward the viewer, **Down** when it goes
away. The other face of the same wall gives the same blank turned over: its
mirror image, every Up a Down. The `BEND_UP` / `BEND_DOWN` layers of the
export, the table's Direction and `get_flat_pattern`'s `direction` all use
this meaning.

## One blank from either side

A cutter cuts square through the sheet, so the flat is the blank a square cut
makes, and it is the same whichever face lies on the bench: the same size,
the same area, mirrored.

- Where the two faces of the sheet differ, the **outline** keeps the material
  both have. At a mitred corner a wall's outside face runs one thickness
  further than its inside face; the flat ends the wall at the inside length.
- A **hole** is what is open on both faces: a countersunk hole is its bore, a
  cut made at an angle to the wall is the opening that goes through, and a
  pocket that does not go through is no hole.
- So `area × thickness` is a little under the folded part's volume wherever
  the model has such a bevel: by `t² / 2` times the wall's height at each
  mitred end of a wall bent 90°.

```fluid.js
import { sketch, line } from "fluidcad/core";
import { coincident, distance, fix, horizontal, vertical } from "fluidcad/constraints";
import { sheetMetal, tab, flange } from "fluidcad/sheet-metal";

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
```

The tray's flat is 133.11 × 93.11: the base between its bends
(100 − 2 × (R + t) = 92), two bends of allowance π/2 × (R + K t) = 4.555, two
walls straight for 20 − 4 = 16. Its area is 10 741.11 mm² from either face:
the base less its four corner reliefs (92 × 52 − 4 × 16), the four bends
(2 × (44 + 84) × 4.555) and the four walls at their inside length
(2 × (56 + 96) × 16, less the gap at each end). On the default face the four
bends are Up; with the floor on the bench (`face`: the base's top face) they
are Down and the flat is mirrored.

## Reading and exporting it

- `get_flat_pattern` (MCP) returns per sheet metal part: the fixed wall and
  whether this call's `face` chose it, the size, the area, the walls with
  their face indices, the bend table (number, angle, direction, inside
  radius, K-factor, allowance, length) and any unfold error.
- `export` with `format: "dxf"` or `"svg"` and `flat: true` writes one part's
  flat (`part`: its solid's shape id or its part name, needed when there
  are several; `face`: the face on the bench), seen from above with the
  fixed face on the bench, its lower-left corner at 0, 0, in the document's
  unit. Each kind of line has its own layer: `outer` OUTER 7 continuous,
  `inner` INNER 7 continuous, `bend-up` BEND_UP 5 dashed, `bend-down`
  BEND_DOWN 1 dashed, `bend-extent` BEND_EXTENT 8 continuous and not
  exported. The project's saved table (`fluidcad.json` `flatExport.layers`,
  then `outputs.flat-pattern.layers`) applies over the defaults; `layers`
  changes kinds for one export.
- The flat pattern is one of the engine's outputs, id `flat-pattern`:
  `flat: true` is `output: "flat-pattern"`, with `part` and `face` as its
  arguments (`args.part`, `args.fixed: { face }`) and `layers`, `bendLines`
  (false leaves both bend lines out), `strokeWidth` and `margin` as its
  options. Both spellings send the same request. `list_outputs` (MCP) and
  `GET /api/outputs` list the outputs with their formats and options.
- CLI: `fluidcad export dxf --flat` (or `svg --flat`) writes every sheet metal
  part, one file each, on its default face: `<model>-flat.dxf`, or
  `<model>-<part>-flat.dxf` when there are several (with `-o`:
  `<out>-<part>.dxf`). Parts whose names make the same file name (bodies of
  one part, `Side panel` and `side-panel`) are numbered from the second on:
  `<model>-<part>-2-flat.dxf`. `--layer
  bend-up=color:5,linetype:dashed` and `--bend-lines off` as above. `--flat`
  is `--output flat-pattern`, and `--bend-lines off` is `--option
  bendLines=off`; `fluidcad export --list-outputs` prints the outputs. The
  command line cannot choose the face. `--manifest` (with `--flat`) also
  writes `<model>-flat-manifest.json` (with `-o`: `<out>-manifest.json`),
  each row's `file` the path the CLI wrote.

## Assemblies

On an assembly, `get_flat_pattern`, the `flat-patterns` provider and the
`flat-pattern` output list each sheet metal part the assembly inserts once,
in the part's own frame (not where it sits): its `label` is the part name,
with the configuration it was inserted with (`tray (Long)`), numbered when
two would share one (`tray 2`); `quantity` counts its instances (nested
sub-assemblies and replicas counted), and `configuration` and `instances`
(`{ id, name }`) are added. A part file's answer has none of the three.
Parts that are not sheet metal are left out. The flat pane is for part
files only; the Export dialog's whole assembly offers the flats.

The output `flat-manifest` (format `json`, part or assembly) lists the flat
files: `{ unit, parts: [{ part, file, quantity, instances?, configuration?,
material, properties, thickness, size, origin }] }`. `file` is the name the
flat pattern export gives the part (`options.files`: `dxf` default or
`svg`); `material` is the part's material id or null; `properties` its
`property()` values; `origin` `[x, y]` is the flat's lower-left corner
measured from the part's own origin along the flat's axes (add it to a point
of the file to get the part-frame point). `args.fixed` lays faces down as
for `flat-pattern`.

## Plain slabs: flat plates no sheet metal tool built

A flat plate of one thickness that was modelled with ordinary features (an
`extrude()` of its outline, an imported plate) is not a sheet metal part and
is left out by default. Asking for **slabs** unfolds such plates too: a slab
is a sheet with no bend, and its flat is its outline with its holes. This is
the route for laser-cut or routed panels, e.g. an assembly of panels modelled
as extrudes with finger joints.

- `get_flat_pattern` with `slabs: true`; the provider with
  `args: { slabs: true }`; `export` with `flat: true` or
  `output: "flat-manifest"` and `args: { slabs: true }`; CLI
  `fluidcad export dxf --flat --slabs` (also `svg`, `--manifest`, and
  `fluidcad export json --output flat-manifest --slabs`); HTTP
  `GET /api/flat-pattern?slabs=true`.
- A slab comes back as a part with `slab: true`, the `thickness` found (the
  distance between its two flat sides), one wall, no bends, `size`, `area`
  and the loops of its outline and holes. Its label is its part's name, else
  the feature that first made the body ("Extrude 1"). On an assembly it is
  listed once per part with `quantity`, like a sheet metal part.
- A body is a slab when it has two parallel flat sides and every other face
  runs square between them (straight edges, notches, fingers, holes and
  corners rounded in the plate's plane all qualify). The sides are the
  largest flat faces of the body, and the body must not be thicker than
  its sides are wide.
- The flat is drawn as the plate is usually looked at: from above for a
  plate lying in or tilted against XY, from the front (−Y) for one standing
  in XZ, from the right (+X) for one in YZ. `face` turns it over as for a
  sheet metal part.
- With slabs asked for, **every other solid is listed too**, with
  `slab: true` and an `error` of reason `not-a-slab` that says why, with the
  faces in the way. Such a body is not a part to cut: the CLI leaves it out
  with a note, the manifest leaves it out and names it in its warnings, and
  the flat pattern export refuses it when `part` names it.

| Body | `not-a-slab` message |
|---|---|
| A wedge, a drafted or chamfered plate | "a face is tilted against its largest flat face, as a taper, a draft or a chamfer is, so it has no single thickness" |
| A stepped plate, a pocket not cut through | "it has a step or a pocket, so more than one thickness" |
| A bent body (extruded L, a folded STEP import), a plate with a filleted edge | "it has rounded faces that do not run straight through it, as a bend or a rounded edge has". A bent part unfolds only when built with the sheet metal tools |
| A rod, a bar on end, a standoff | "it is thicker between its two flat faces than those faces are wide, as a rod, a bar or a standoff is" (thickness² above the area of a side) |
| A countersunk or domed plate | "it has curved faces that do not run straight through it, as a countersink or a domed face has" |

A request without slabs is answered exactly as before: sheet metal parts
only. The flat pane in the app shows sheet metal parts only. Unfolding a
folded body that the sheet metal tools did not build is not supported.

## Several parts

Each sheet metal part has its own flat pattern and its own face on the bench.
`face` is a face of one part: pass `shapeId` (or `part`) with it when the
scene holds several. Parts that are not sheet metal have no flat pattern.

## When a part has no flat pattern

The pane, `get_flat_pattern` and the export give the reason, and the faces in
the way: the flat overlaps itself (two walls named; e.g. flanges meeting at an
inside corner), the sheet closes on itself (a tube: leave a gap), an ordinary
feature such as `extrude()` added material that is not sheet metal (cuts are
fine), or a wall is not joined to the rest by a bend.

| Situation | What comes back |
|---|---|
| `face` is a bend's face | `fixed-not-wall`: "This face is a bend, not a flat wall." Hint: "Pick the top or bottom face of a wall." |
| `face` is round the thickness | `fixed-not-wall`: "This face is on the thickness of the sheet, not on a wall." with the same hint |
| `face` is past the solid's faces | refused, naming how many faces the part has |
| `face` with several sheet metal parts and no part named | refused, listing the parts |
