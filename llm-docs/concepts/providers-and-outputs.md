---
id: concepts/providers-and-outputs
title: "Providers and outputs — questions a package answers about any model, and the files it writes from the answers"
summary: "A provider is a named question the engine answers about the rendered scene (defineProvider: id, compute(context, args), args, fact, dispose), its answer plain JSON; an output is a kind of file written from one provider's answer (defineOutput: id, title, formats, from, write, options, scenes), offered by the Export dialog, fluidcad export <format> --output <id>, and the MCP export tool. Both come from fluidcad/sdk and live in a package's providers/ folder as *.provider.js modules that export them; the engine registers what they export, keyed by the package name (@acme/parts-summary:parts), and loads them whenever a project that can use the package is open (pins, the newest library version not pinned, the open package), so a model never imports them. Errors: ProviderArgsError (a 400 in the asker's words), OutputRefusal (400 or 422). A provider reads scene.getAllSceneObjects(), getParent(), getType(), getName(), getShapes(undefined, 'solid'), scene.unit (unstable) and measures with fluidcad/sdk/kernel; it cannot read assembly instances, the scene's kind, another provider's answer, or volume. A package with providers packs with minEngine 0.2.0 or later."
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
  [[api/define-output]].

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
  compute({ scene, unit }, args) {               // unit: what the answer's lengths are in
    const rows = [];
    for (const object of scene.getAllSceneObjects()) {
      if (object.getParent() !== null || object.getType() !== 'part') continue;
      const solids = object.getShapes(undefined, 'solid');
      if (solids.length === 0) continue;
      const box = ShapeOps.unionBoundingBoxes(solids.map((solid) => ShapeOps.getExactBoundingBox(solid)));
      const size = [box.maxX - box.minX, box.maxY - box.minY, box.maxZ - box.minZ]
        .map((value) => round(convertLength(value, scene.unit, unit)));
      rows.push({ name: object.getName(), solids: solids.length, size });
    }
    if (args.part === undefined) return rows;
    const found = rows.filter((row) => row.name === args.part);
    if (found.length === 0) throw new ProviderArgsError(`No part "${args.part}" holds a solid. The parts are: ${rows.map((row) => row.name).join(', ')}.`);
    return found;
  },
  fact(scene) {                                  // after every render: only look
    return scene.getAllSceneObjects().some((object) => object.getParent() === null && object.getShapes(undefined, 'solid').length > 0);
  },
});

export const partsTable = defineOutput({
  id: 'parts-table',
  title: 'Parts table',
  formats: ['csv', 'json'],
  from: parts,                                   // one of this package's own providers
  scenes: ['part'],
  options: { decimals: { type: 'integer', default: 2, min: 0, max: 6, label: 'Decimals', formats: ['csv'] } },
  write(rows, options, format, { unit, baseName }) {
    if (rows.length === 0) throw new OutputRefusal('This model holds no solid, so the parts table would be empty.', 422);
    if (format === 'json') {
      return { files: [{ fileName: `${baseName}-parts.json`, data: JSON.stringify({ unit, parts: rows }), mime: 'application/json' }] };
    }
    const decimals = options.decimals ?? 2;      // an option the request left out is absent
    const lines = [`part,solids,x (${unit}),y (${unit}),z (${unit})`,
      ...rows.map((row) => [row.name, row.solids, ...row.size.map((v) => v.toFixed(decimals))].join(','))];
    return { files: [{ fileName: `${baseName}-parts.csv`, data: `${lines.join('\n')}\n`, mime: 'text/csv' }], info: { parts: rows.length } };
  },
});
```

The repository keeps the full module (rows with `min`, `max` and `size`, a
"Model" row for solids outside every `part()`, CSV quoting) as a tested
fixture package: `server/tests/fixtures/parts-summary-project/`.

## Asking and writing

| from | provider | output |
|---|---|---|
| MCP | `query` `{ provider: "@acme/parts-summary:parts", args: { part: "Pin" } }` → `{ value }` | `list_outputs`; `export` with `output: "@acme/parts-summary:parts-table"`, `format: "csv"`, `options` |
| HTTP | `GET /api/query` (ids and their packages), `GET /api/query/<id>?args=<json>` | `GET /api/outputs`; `POST /api/export` with `{ output, format, args, options }` |
| CLI | — | `fluidcad export csv --output @acme/parts-summary:parts-table --option decimals=1`; `fluidcad export --list-outputs` |
| UI | a workspace's `data.query` (permission `scene:read`), or waits on its fact | the Export dialog: a pill per format the engine has none of (**CSV**, **JSON**), the output by its title, "from @acme/parts-summary", a form of its options |
| Node | `server.query(id, args)`, `server.listProviders()` | `server.listOutputs()`, `server.runOutput(id, { format, args, options })` |

- An answer is about the rendered model, kept per render, unit and
  arguments; `compute` runs again only when the model renders again.
- The engine asks in the scene's unit. An output run may ask for another
  (`unit` in its request), so a provider converts every length from
  `scene.unit` to `context.unit` ([[concepts/units]]).
- `ProviderArgsError` is a refusal of the request (400) in the asker's
  words; any other error from `compute` fails that query only.
  `OutputRefusal(message, 400 | 422, details?)` is a request that doesn't
  read (400) or a model the output can't write from (422).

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

`context.scene` is the engine's scene, unstable like the kernel
([[api/sdk-kernel]]). What a provider can rely on today:

| member | gives |
|---|---|
| `scene.getAllSceneObjects()` | every object the render made, in model order, the statements inside each `part()` included |
| `scene.unit` | the unit the geometry is in |
| `object.getParent()` | the container (`part()`, sketch) a statement sits in; `null` at the top level |
| `object.getType()` | `'part'` for a `part()`; the statement's type otherwise (`'extrude'`, `'sketch'`) |
| `object.getName()` | a part's name |
| `object.getShapes(undefined, 'solid')` | the kernel `Solid`s the object holds now; a part's are its statements' |

`fluidcad/sdk/kernel` measures them: `ShapeOps.getExactBoundingBox(solid)`,
`ShapeOps.unionBoundingBoxes(boxes)`. A provider never disposes a shape the
scene holds.

Not readable from a provider today:

- **An assembly's instances.** On an assembly, `getAllSceneObjects()` lists
  each inserted part once, in its own frame; how many times it is inserted,
  where, and whether the scene is a part file or an assembly are not
  readable (an output's `scenes` chooses where it is offered).
- **Another provider's answer.** `compute` gets no way to ask
  `flat-patterns`, and an output's `from` must be a provider of its own
  package: pack refuses one from elsewhere.
- **Volume, area, mass.** The kernel doesn't measure them; raw OpenCascade
  ([[api/sdk-occt]]) does, at its risk.
- A part's material, appearance or properties: the part holds them, but no
  member for them is documented.

## Packing

Pack evaluates each `providers/*.provider.js` module without registering
anything, and refuses, naming the file: a module that doesn't evaluate
(`defineProvider` and `defineOutput` refuse a malformed spec as it loads,
such as an output option that is a picker); one that exports neither; an id
that isn't plain (dot-separated words of letters, digits, `-` and `_`, each
starting with a letter) or that two providers, or two outputs, share; an
output `from` a provider no module of `providers/` exports; a
`*.provider.js` outside `providers/`, or another kind of module inside it
(`wrong-folder`). The manifest lists
`providers: [{ id, exportName, module, fact }]` and `outputs: [{ id,
exportName, module, title, formats, from }]`, and the summary prints
`providers/  1 provider, 1 output: parts, parts-table`.

**A package with providers needs FluidCAD 0.2.0** (`SDK_MINOR` 2, the first
`fluidcad/sdk` that exports `defineProvider` and `defineOutput`). A lower
`minEngine` in the package block is refused: "@acme/parts-summary can't
declare minEngine 0.1.0: providers/parts-summary.provider.js exports
'parts', a provider (defineProvider), which FluidCAD 0.2.0 is the first to
load. Set "minEngine" in the package block to 0.2.0 or later, then try
again." With no `minEngine` and no `engine` pin, the packing engine is the
`minEngine`; an engine older than 0.2.0 that packs is its own floor.
