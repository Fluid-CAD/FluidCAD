---
id: api/part
title: "part(name, callback)"
summary: "Declares a named part — a lazy definition whose body builds the geometry, with param() as its parameter interface, connector() as its mating interface and expose() as its published geometry. Chain .name() to rename it and .material(id) to give it a material (built-in fluidcad-… ids or a key of the fluidcad.json materials map) for mass in Shape Properties. Every part is exported (export const x = part('X', …) at the top level of its file) and its name is unique within the file; a part breaking either is a build error. Inside it shapes fuse with each other and never with siblings outside."
tags: [api, part, assembly]
symbols: [part]
seeAlso: [api/param, api/connector, api/expose, api/insert, concepts/assemblies, concepts/scene-graph, concepts/units, concepts/global-parameters]
---

# part

Imported from `fluidcad/core`.

```ts
part(name: string, callback: () => void): PartDefinition
  .name(value: string): PartDefinition       // display name override
  .material(id: string): PartDefinition      // material id, for mass
```

Declares a **part**: a named container for modelling statements. Returns a
lazy definition — the callback runs when the file renders on its own (so an
open part file is what-you-see-is-what-you-get) and once per **variant**
when an assembly inserts it (`insert(def)` and `insert(def, { Length: 380 })`
are two builds; equal overrides share one).

Rules of thumb:

- A standalone model does not require `part()`, but one is recommended: a
  `.part.js` file with bare statements renders, while a `part()` gives the
  model parameters, properties and a material, and is what an assembly can
  insert.
- **Every part is exported**: `export const bracket = part("Bracket", () => { … })`
  at the top level of its file (a `.name()` / `.material()` chain, an
  `export { bracket }` clause, or an exported function returning the part
  count too). A `part()` nothing exports, one exported only as `default`,
  and one written inside another `part()` / `assembly()` body are a build
  error on that part: `part 'Bracket': a part must be exported — write it
  as export const bracket = part('Bracket', …) at the top level of the
  file.` Convention: one part per `.part.js` file, `bracket.part.js`
  exports `bracket`.
- **Part names are unique within a file.** A second `part()` of a name the
  file already used is a build error and its body does not run: `part
  'Bracket': another part in this file is already named 'Bracket' — give
  each part its own name.` The name is the part's identity for its
  parameters, panel values and `configurations()` table. MCP `write_file`
  / `edit_range` refuse both with code `part-rules` before writing.
- Inside a part, shapes auto-fuse with each other and never with anything
  outside it — several components in one file each get their own part.
- Read parameters with `param()` inside the callback; declare `connector()`
  and `expose()` directly in the body (not inside a nested callback). A
  dimension shared with other parts is imported from `project.params.js`
  ([[concepts/global-parameters]]), not declared again per part.
- The callback's return value is ignored; publish geometry with `expose()`
  and read it back as `def.features.<name>`.
- The part's numbers are in its file's unit; an assembly rescales it into
  the project unit on insert.

## `.name()` and `.material()`

Both chain on the definition and set part metadata; neither is a timeline
row and their order does not matter.

- `.name('Bracket')` overrides the display name given as the first argument.
- `.material('fluidcad-aluminum-6061')` assigns the part's material by
  **id**. Shape Properties (Part mode, and any of the part's solids in Solid
  mode) shows it read-only with its density and reports the part's mass; the
  MCP `get_shape_properties` with `partId` returns `massG`, and
  `get_scene_summary` lists it as `material` on the part object.

```fluid.js
import { part, sketch, circle, extrude } from "fluidcad/core";

export const bracket = part("Bracket", () => {
  sketch("xy", () => {
    circle([0, 0], 20);
  });
  extrude(5);
}).material("fluidcad-aluminum-6061");
```

The id is one of (the MCP `list_materials` tool returns the whole list —
built-ins, the project's and the user's own from Settings → Materials —
with each entry's name, density and `source`):

- a **built-in** — `fluidcad-steel-1020`, `fluidcad-stainless-304`,
  `fluidcad-aluminum-6061`, `fluidcad-aluminum-1060`,
  `fluidcad-aluminum-7075`, `fluidcad-brass-c260`, `fluidcad-copper`,
  `fluidcad-titanium-6al4v`, `fluidcad-cast-iron-gray`, `fluidcad-bronze`,
  `fluidcad-pc`, `fluidcad-abs`, `fluidcad-pla`, `fluidcad-nylon-pa6`,
  `fluidcad-carbon-fiber`, `fluidcad-pine`, `fluidcad-carbon-steel`;
- a key of the **`materials` map in the project's `fluidcad.json`**:

```json
{
  "unit": "mm",
  "materials": {
    "alloy-steel": { "name": "Alloy Steel", "density": 7.7, "densityUnit": "g/cm³" }
  }
}
```

`densityUnit` is optional (`g/cm³`; also `kg/m³`, `g/mm³`, `lbs/in³`). A
project entry reusing a built-in id overrides it. There is no inline object
form and no free density: a material that is not in either list is added to
`fluidcad.json` first (by hand, or automatically when one of the user's own
materials from Settings → Materials is picked through **Set material…**),
then referenced by id.

An id in neither list is a **warning, not a build error**: the geometry
builds, the part's timeline row carries a warning triangle,
`get_scene_summary` lists `warnings: ["Unknown material: <id>"]` on the row,
and Shape Properties shows no mass. There is no `.material()` on a
top-level solid; material is part metadata, like the name.

The UI writes this chain: right-click the part's timeline row → **Set
material…** opens a dialog over the merged list (Built-in / Custom groups;
None removes the chain; Apply writes it).

## Example

```fluid.js
import { part, param, sketch, circle, extrude, connector, origin } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";

export const extrusion = part("Extrusion", () => {
  const length = param("Length", 150, "number", { min: 20 });
  sketch("xy", () => {
    const c = circle([0, 0], 20);
    coincident(c.center(), origin());
    diameter(c, 20);
  });
  const e = extrude(length);
  connector("start", e.startFaces());
  connector("end", e.endFaces());
});
```

Two separate solids in one file:

```fluid.js
import { cylinder, extrude, line, origin, part, sketch, xAxis, yAxis } from "fluidcad/core";
import { coincident, distance, horizontal, symmetric, vertical } from "fluidcad/constraints";

export const base = part("base", () => {
  sketch("xy", () => {
    const b = line([-60, -40], [60, -40]);
    const r = line([60, -40], [60, 40]);
    const t = line([60, 40], [-60, 40]);
    const l = line([-60, 40], [-60, -40]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(t);
    vertical(l);
    symmetric(b.start(), b.end(), yAxis());   // bottom side centred on Y (and horizontal)
    symmetric(r.start(), r.end(), xAxis());   // right side centred on X (and vertical)
    distance(b.start(), b.end(), 120);
    distance(r.start(), r.end(), 80);
  });
  extrude(20);
});

export const pillar = part("pillar", () => {
  cylinder(15, 50).translate(0, 0, 20);
});
```

See [[concepts/assemblies]] for how parts are inserted and mated.
