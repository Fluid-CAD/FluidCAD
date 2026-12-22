---
id: concepts/providers-and-outputs
title: "Providers and outputs — questions a package answers about any model, and the files it writes from the answers"
summary: "A provider is a named question the engine answers about the rendered scene (defineProvider: id, compute(context, args), args, fact, dispose), its answer plain JSON; an output is a kind of file written from one provider's answer (defineOutput: id, title, formats, from, write, options, scenes), or with input: true from the data a request hands it as well (a workspace's outputs.open { id, input }, --input file.json, MCP export input; plain JSON, at most 1 MiB; then from may be left out), offered by the Export dialog, fluidcad export <format> --output <id>, and the MCP export tool. Both come from fluidcad/sdk and live in a package's providers/ folder as *.provider.js modules that export them; the engine registers what they export, keyed by the package name (@acme/parts-summary:parts), and loads them whenever a project that can use the package is open (pins, the newest library version not pinned, the open package), so a model never imports them. Errors: ProviderArgsError (a 400 in the asker's words), OutputRefusal (400 or 422). A provider reads context.model (ProviderModel: kind 'part' | 'assembly', unit, parts() with id, name, file, material, properties, configuration and solids, solids() outside every part, an assembly's instances(), occurrences() and mates(), each mate as written: id, name, owner, type, sides a and b ({ kind: 'connector' | 'assembly-connector' | 'exposed', instance, name }), rotate, flip, offset, limits, propagate, replica; and solution(), where the mates put the instances: status 'okay' | 'inconsistent' | 'unsolved', dof, error, poses ({ instance, position [x, y, z], quaternion [x, y, z, w], axes }) in instances() order, mates ({ mate, status 'satisfied' | 'failed' | 'unenforced', value, outsideLimits, gap, gapAxis, tilt }) in mates() order, poseOf(instance), stateOf(mate); null for a part file) and measures with fluidcad/sdk/kernel (bounding boxes, ShapeOps.orientedBox, ShapeProps.volume, area, centroid, Mesh.of); context.materials is the materials table by id ({ name, density, densityUnit, source }), so mass is volume times density in agreeing units; context.query(id, args) is another provider's answer about the same scene and unit (a plain id is the package's own, else FluidCAD's), and a ProviderCycleError refuses one that waits on its own answer; context.scene is the engine's scene, unstable. It cannot read relations, or where the user dragged a part: the solution is the assembly as it opens. A package with providers packs with minEngine 0.2.0 or later; one that reads context.model, context.materials, context.query or the kernel's measures needs 0.3.0."
tags: [concept, sdk, package, provider, output, export, query, csv]
seeAlso: [api/define-provider, api/define-output, concepts/packages, concepts/custom-features, concepts/flat-pattern, api/sdk-kernel, api/sdk-occt, concepts/units]
---

# Providers and outputs

A custom feature adds geometry to a model ([[concepts/custom-features]]). A
provider and an output read a model once it is rendered:

- A **provider** is a named question the engine answers about the rendered
  scene: the parts it holds and the box round each, the flat patterns of its
  sheet metal parts. Its answer is plain JSON. `defineProvider`,
  [[api/define-provider]].
- An **output** is a kind of file written from one provider's answer: the
  Export dialog offers it beside STEP, STL, DXF, SVG and PNG. `defineOutput`,
  [[api/define-output]]. An output with `input: true` writes from data a
  request hands it as well, such as what a workspace's page computed
  ([Data a request hands it](#data-a-request-hands-it)).

The engine's flat pattern is built this way ([[concepts/flat-pattern]]): the
`flat-patterns` provider unfolds each sheet metal part, the flat pattern pane
draws its answer, and the `flat-pattern` output writes one part as a DXF or
an SVG. A package adds its own.

## Where they live: `providers/`

```
parts-summary/
  fluidcad.json                      # "package": { "name": "@acme/parts-summary", … }
  providers/
    parts-summary.provider.js        # exports the provider and the output
  bench.part.js                      # a test model: outside the folders, never ships
```

- A `*.provider.js` module imports `defineProvider`, `defineOutput`,
  `ProviderArgsError` and `OutputRefusal` from `fluidcad/sdk`, and **exports**
  what it defines by name. It never registers anything itself: the engine's
  own `Providers` and `Outputs` registries are not exported.
- The engine registers each export keyed by the package's name and the plain
  id the module declares: `parts` in `@acme/parts-summary` is asked for as
  `@acme/parts-summary:parts`, so two packages can each have a `parts`. The
  engine's own ids (`flat-patterns`, `flat-pattern`) have no prefix.
- **A model never imports them.** The engine loads the provider modules of
  every package the project pins, of the newest version of each package in
  the library that the project doesn't pin, and of the package project
  that is open. They answer about whatever model is rendered, and their code
  runs with the user's permissions whenever such a project is open.
- In the open package, a save of a `providers/` file loads the folder again.
  A module that throws as it loads registers nothing: the engine logs the
  package and the file, and the package's features and parts still load.

## A provider and an output, whole

```js
// providers/parts-summary.provider.js
import { defineProvider, defineOutput, ProviderArgsError, OutputRefusal } from 'fluidcad/sdk';
import { ShapeOps } from 'fluidcad/sdk/kernel';
import { convertLength } from 'fluidcad/units';

const round = (value) => Math.round(value * 1e6) / 1e6;

export const parts = defineProvider({
  id: 'parts',
  args(raw) {                                   // the query's args (parsed JSON, or undefined)
    if (raw === undefined || raw === null) return {};
    if (typeof raw !== 'object' || Array.isArray(raw)) throw new ProviderArgsError('parts takes { part }.');
    const { part, ...rest } = raw;
    if (Object.keys(rest).length > 0) throw new ProviderArgsError(`parts takes only part; ${Object.keys(rest).join(', ')} is not one of its arguments.`);
    if (part !== undefined && typeof part !== 'string') throw new ProviderArgsError('part must be the name of one part.');
    return part === undefined ? {} : { part };
  },
  compute({ model, unit }, args) {               // unit: what the answer's lengths are in
    const counts = new Map();                    // an assembly's instances of each part
    for (const instance of model.instances()) counts.set(instance.part, (counts.get(instance.part) ?? 0) + 1);
    const rows = [];
    for (const part of model.parts()) {          // a part file's part()s; an assembly's parts, each once
      if (part.solids.length === 0) continue;
      const box = ShapeOps.unionBoundingBoxes(part.solids.map((solid) => ShapeOps.getExactBoundingBox(solid)));
      const size = [box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ]
        .map((value) => round(convertLength(value, model.unit, unit)));
      rows.push({ name: part.name, count: counts.get(part) ?? 1, solids: part.solids.length, size });
    }
    if (args.part === undefined) return rows;
    const found = rows.filter((row) => row.name === args.part);
    if (found.length === 0) throw new ProviderArgsError(`No part "${args.part}" holds a solid. The parts are: ${rows.map((row) => row.name).join(', ')}.`);
    return found;
  },
  fact(scene, model) {                           // after every render: only look
    return model.solids().length > 0 || model.parts().some((part) => part.solids.length > 0);
  },
});

export const partsTable = defineOutput({
  id: 'parts-table',
  title: 'Parts table',
  formats: ['csv', 'json'],
  from: parts,                                   // one of this package's own providers
  options: { decimals: { type: 'integer', default: 2, min: 0, max: 6, label: 'Decimals', formats: ['csv'] } },
  write(rows, options, format, { unit, baseName }) {
    if (rows.length === 0) throw new OutputRefusal('This model holds no solid, so the parts table would be empty.', 422);
    if (format === 'json') {
      return { files: [{ fileName: `${baseName}-parts.json`, data: JSON.stringify({ unit, parts: rows }), mime: 'application/json' }] };
    }
    const decimals = options.decimals ?? 2;      // an option the request left out is absent
    const lines = [`part,count,solids,x (${unit}),y (${unit}),z (${unit})`,
      ...rows.map((row) => [row.name, row.count, row.solids, ...row.size.map((v) => v.toFixed(decimals))].join(','))];
    return { files: [{ fileName: `${baseName}-parts.csv`, data: `${lines.join('\n')}\n`, mime: 'text/csv' }], info: { parts: rows.length } };
  },
});
```

The repository keeps the full module (rows with `min`, `max` and `size`, a
"Model" row for solids outside every `part()`, a part's configuration in its
row's name, CSV quoting) as a tested fixture package:
`server/tests/fixtures/parts-summary-project/`.

## Asking and writing

| from | provider | output |
|---|---|---|
| MCP | `query` `{ provider: "@acme/parts-summary:parts", args: { part: "Pin" } }` → `{ value }` | `list_outputs`; `export` with `output: "@acme/parts-summary:parts-table"`, `format: "csv"`, `options`, and `input` for an output that takes input |
| HTTP | `GET /api/query` (ids and their packages), `GET /api/query/<id>?args=<json>` | `GET /api/outputs`; `POST /api/export` with `{ output, format, args, options, input }` |
| CLI | — | `fluidcad export csv --output @acme/parts-summary:parts-table --option decimals=1`, and `--input <file.json>` for an output that takes input; `fluidcad export --list-outputs` |
| UI | a workspace's `data.query` (permission `scene:read`), or waits on its fact | the Export dialog: a pill per format the engine has none of (**CSV**, **JSON**), the output by its title, "from @acme/parts-summary", a form of its options; a workspace opens it on an output with `outputs.open { id, args, input }` |
| Node | `server.query(id, args)`, `server.listProviders()` | `server.listOutputs()`, `server.runOutput(id, { format, args, options, input })` |

- An answer is about the rendered model, kept per render, unit, arguments
  and materials table; `compute` runs again only when the model renders
  again or a material is edited.
- The engine asks in the scene's unit. An output run may ask for another
  (`unit` in its request), so a provider converts every length from
  `model.unit` to `context.unit` ([[concepts/units]]).
- `ProviderArgsError` is a refusal of the request (400) in the asker's
  words; any other error from `compute` fails that query only.
  `OutputRefusal(message, 400 | 422, details?)` is a request that doesn't
  read (400) or a model the output can't write from (422).

### Data a request hands it

An output with `input: true` writes from data a request hands it as well: a
cut list from the rows a workspace's page laid out, a quote from the prices
the user typed in. The data is plain JSON of at most 1 MiB, and `write`
reads it as `context.input`; it is `undefined` when the request sent none.

- **Without `from`**, the input is all it writes from and `data` is
  `undefined`. The Export dialog offers such an output only when a workspace
  opened it with `outputs.open { id, input }`: on its own the dialog has
  nothing to hand it. With `from` as well, it writes from both and is
  offered as any output is.
- **A workspace's page** opens the dialog with
  `window.fluidcad.workspace.outputs.open('@acme/kerf:cut-list', { input: { rows } })`.
  The dialog sends that input with each file it writes and with its
  preview, for that output and that opening only.
- **The terminal** reads it from a file:
  `fluidcad export csv --output @acme/kerf:cut-list --input rows.json`.
  **An agent** passes it as `input` to the MCP `export` tool.
- **An output without `input: true` refuses an input** (a 400), and so
  does the flat pattern.
- Nothing is kept by the input: each request writes its file afresh. The
  provider's answer is still kept per render, since the input never
  reaches the provider.

A whole one: [[api/define-output]].

### Ids of shapes

A provider returns a solid's `shape.id` and an assembly instance's
`instanceId` in its answer, so that a workspace's page can name what a row
is about:

```js
compute(context) {
  return context.scene.getAllSceneObjects()
    .filter(object => object.getType() === 'part')
    .flatMap(part => part.getShapes(undefined, 'solid').map(solid => ({ part: part.getName(), shapeId: solid.id })));
}
```

`shape.id` and an instance's `instanceId` are what `model.screenshot`,
`model.highlight` and the selection events name. They are one render's:
ask again after a `scene` event.

- A page draws a picture of each row with `model.screenshots`, `fitTo`
  and `focus` on its ids ([[concepts/packages]], "Workspace pages").
- The answers about a model a workspace built off screen name that
  build's ids, for that build's pictures.
- A key that survives a rebuild is the provider's own to return: a part's
  name, an instance's name. The engine tracks a body across renders by its
  `lineageKey`, but that is the engine's and not exposed yet.

## What a provider can read

`context.model` (`ProviderModel`, types from `fluidcad/sdk`) is the rendered
model, read-only, the same for every provider asked about one render; each
list is worked out once, when first asked. `fact(scene, model)` is told the
same model.

```ts
type ProviderModel = {
  kind: 'part' | 'assembly';
  unit: LengthUnit;                     // the geometry's unit; convert to context.unit
  parts(): ProviderPart[];              // part file: each part(), model order; assembly: each part inserted, once, first-insert order
  solids(): Solid[];                    // the solids outside every part() (a part file's loose extrudes)
  instances(): ProviderInstance[];      // assembly: every inserted part, nested and replicas included, insert order; [] for a part file
  occurrences(): ProviderOccurrence[];  // assembly: every inserted sub-assembly, parent first; [] for a part file
  mates(): ProviderMate[];              // assembly: every mate as written, nested and replicated included, statement order; [] for a part file
  solution(): ProviderSolution | null;  // assembly: where the mates put the instances; null for a part file. Runs the solve on first ask: never from a fact
};
type ProviderPart = {
  id: string;                           // the part's id in this render
  name: string;                         // part('Plate', …)
  file: string | null;                  // from the project's root, 'parts/plate.part.js'; null outside the project
  material: string | null;              // .material(id)
  properties: Record<string, JsonValue>;   // property() values by name; {} for none
  configuration: string | null;         // assembly: the configuration insert(def, 'Long') built it from; null for the literals and in a part file
  solids: Solid[];                      // now, after every later feature, in the part's own frame
};
type ProviderInstance = { id: string; name: string; owner: string; part: ProviderPart; replica: boolean };
//   owner: the occurrence it sits in ('asm-0'), '' at the top; part: the same object parts() lists
type ProviderOccurrence = { id: string; name: string; assembly: string; parent: string };
//   assembly: the assembly('Drawer', …) name; parent: the occurrence it sits in, '' at the top
type ProviderMate = {
  id: string;                           // 'mate-0', 'asm-0/mate-1'
  name: string | null;                  // .name()
  owner: string;                        // the occurrence it is written in, '' at the top
  type: 'fastened' | 'revolute' | 'slider' | 'cylindrical' | 'planar' | 'parallel' | 'pin-slot' | 'tangent';
  a: ProviderMateSide;                  // the two sides, in the order mate() was given them
  b: ProviderMateSide;
  rotate: number;                       // .rotate(), degrees; 0 without one
  flip: boolean;                        // .flip()
  offset: [number, number, number];     // .offset(x, y, z), in model.unit; [0, 0, 0] without one
  limits: [number, number] | null;      // .limits(min, max): degrees on a revolute, model.unit on a slider
  propagate: boolean;                   // false on a tangent mate after .noPropagate(); true otherwise
  replica: boolean;                     // made by replicate()
};
type ProviderMateSide = {
  kind: 'connector' | 'assembly-connector' | 'exposed';   // base.connectors.axle | connector('post', [x, y, z]) | cam.features.profile (tangent)
  instance: ProviderInstance | null;    // the same object instances() lists; null for an assembly connector
  name: string;                         // the connector's name, or the exposed geometry's
};
type ProviderSolution = {
  status: 'okay' | 'inconsistent' | 'unsolved';   // inconsistent: a mate does not hold, poses are the solver's nearest; unsolved: the solve could not run, poses are the insert() statements'
  dof: number | null;                   // the freedom the mates leave; null when unsolved
  error: string | null;                 // what stopped an unsolved solve
  poses: ProviderPose[];                // one per instance, in instances() order
  mates: ProviderMateState[];           // one per mate, in mates() order; [] when unsolved
  poseOf(instance: ProviderInstance): ProviderPose;
  stateOf(mate: ProviderMate): ProviderMateState | null;   // null when unsolved
};
type ProviderPose = {
  instance: ProviderInstance;
  position: [number, number, number];   // the part's origin in the assembly, model.unit
  quaternion: [number, number, number, number];   // [x, y, z, w]
  axes: [Vec3, Vec3, Vec3];             // where the part's X, Y, Z point; a part point p sits at position + p.x·axes[0] + p.y·axes[1] + p.z·axes[2]
};
type ProviderMateState = {
  mate: ProviderMate;
  status: 'satisfied' | 'failed' | 'unenforced';   // unenforced: a side did not build, it constrains nothing
  value: number | null;                 // a revolute's angle (degrees), a slider's travel (model.unit); null for other types
  outsideLimits: boolean;               // nothing was free to move the joint into its limits
  gap: number | null;                   // failed: the misclosure between the sides, model.unit
  gapAxis: 'x' | 'y' | 'z' | null;      // failed: the assembly axis the gap runs along, when it runs along one
  tilt: number | null;                  // failed: the error of orientation, degrees
};
```

- An assembly's part is a part as one `insert()` built it: inserted with
  other values (another configuration, other parameters) it is another
  part. Count instances by `instance.part`.
- The solids are kernel `Solid`s: `fluidcad/sdk/kernel` measures them
  ([[api/sdk-kernel]], Measuring): `ShapeOps.getExactBoundingBox(solid)` and
  `ShapeOps.unionBoundingBoxes(boxes)` along the world axes,
  `ShapeOps.orientedBox(solid)` the smallest turned box (`size` longest
  first, `axes`, `center`), `ShapeProps.volume`, `area` and `centroid`,
  and `Mesh.of(solid)` the triangles. The model owns the solids: a provider
  never disposes one.
- `context.scene` is still given: the engine's scene, unstable like the
  kernel ([[api/sdk-kernel]]), for what the model does not reach.

### Materials

`context.materials` (`ProviderMaterials`) is the materials table by id, the
list the Properties panel picks from and `GET /api/materials` answers:
FluidCAD's built-ins, the project's `fluidcad.json` map and the user's own
(Settings → Materials). Frozen; empty when the host told none (a unit test).

```ts
type ProviderMaterial = {
  name: string;
  density: number;
  densityUnit: 'g/cm³' | 'kg/m³' | 'g/mm³' | 'lbs/in³';
  source: 'builtin' | 'project' | 'global';   // global: the user's, not resolvable by .material(id) until picked into the project
};
```

A part's `material` is an id of the table (a package's own part resolves
against its package's `fluidcad.json`, which the table does not hold).
Mass is the volume times the density, the volume first turned into the
density unit's cube:

```js
const LENGTH = { 'g/cm³': 'cm', 'kg/m³': 'm', 'g/mm³': 'mm', 'lbs/in³': 'in' };
const material = part.material && materials[part.material];
const side = convertLength(1, model.unit, LENGTH[material.densityUnit]);   // fluidcad/units
const mass = part.solids.reduce((v, s) => v + ShapeProps.volume(s), 0) * side ** 3 * material.density;
```

An answer is kept per table: an edited material computes it again.

### Another provider's answer

`context.query(id, args?)` is another provider's answer about the same
scene, in the same unit, the one it keeps (computed first if nobody asked
yet). A plain id is a provider of the caller's own package, or FluidCAD's
(`flat-patterns`) when the package has none by it; a key
(`@acme/nest:sheets`) names another package's. The other provider's
`ProviderArgsError` passes through as the refusal; an id no provider
answers fails the caller (`Provider "@a/x:one" asked for "@a/x:nowhere",
which no provider answers…`). A request that would wait on its own answer
throws `ProviderCycleError` (`chain` holds the ids): `"@a/x:one" asks
"@a/x:two", which asks "@a/x:one": a provider cannot wait on an answer that
waits on its own.` An output's `from` is still a provider of its own
package; that provider may ask any other.

Not readable from a provider today:

- **Where the user moved a part.** `model.solution()` is one solve from
  the `insert()` statements' poses, the configuration the model opens in:
  with free motion left (`dof` above zero), a part the user dragged or a
  joint the Animate bar drives is not in the model. Relations
  (`relation()`) are not listed.

## Packing

Pack evaluates each `providers/*.provider.js` module without registering
anything, and refuses, naming the file: a module that doesn't evaluate
(`defineProvider` and `defineOutput` refuse a malformed spec as it loads,
such as an output option that is a picker); one that exports neither; an id
that isn't plain (dot-separated words of letters, digits, `-` and `_`, each
starting with a letter) or that two providers, or two outputs, share; an
output `from` a provider no module of `providers/` exports; an output with
neither `from` nor `input: true`; a
`*.provider.js` outside `providers/`, or another kind of module inside it
(`wrong-folder`). The manifest lists
`providers: [{ id, exportName, module, fact }]` and `outputs: [{ id,
exportName, module, title, formats, from?, input? }]` (`from` for an output
that has one, `input: true` for one that takes input), and the summary prints
`providers/  1 provider, 1 output: parts, parts-table`.

**A package with providers needs FluidCAD 0.2.0** (`SDK_MINOR` 2, the first
`fluidcad/sdk` that exports `defineProvider` and `defineOutput`). A lower
`minEngine` in the package block is refused: "@acme/parts-summary can't
declare minEngine 0.1.0: providers/parts-summary.provider.js exports
'parts', a provider (defineProvider), which FluidCAD 0.2.0 is the first to
load. Set "minEngine" in the package block to 0.2.0 or later, then try
again." With no `minEngine` and no `engine` pin, the packing engine is the
`minEngine`; an engine older than 0.2.0 that packs is its own floor.

**An output that takes input** (`input: true`) needs FluidCAD 0.3.0: a
lower `minEngine` is refused, naming the output ("… exports 'cutList', an
output that takes input (defineOutput with input: true), which FluidCAD
0.3.0 is the first to load. …").

**A provider that reads `context.model`** (or the model a `fact` is told),
`context.materials` or `context.query`, or measures with
`ShapeOps.orientedBox`, `ShapeProps` or `Mesh.of`, needs
FluidCAD 0.3.0 (`SDK_MINOR` 3). Pack cannot tell from the module's exports,
so the package block sets `"minEngine": "0.3.0"` itself.
