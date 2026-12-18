---
id: api/define-provider
title: "defineProvider(spec) — a named question the engine answers about the rendered scene, exported from a package's providers/*.provider.js"
summary: "From fluidcad/sdk: defineProvider({ id, compute(context, args), args?, fact?, dispose? }) returns a provider. Exported by name from a *.provider.js module in a package's providers/ folder, the engine registers it keyed by the package (@acme/parts-summary:parts) whenever a project that can use the package is open; a model never imports it. compute gets ProviderContext { scene, unit, model } (model: the rendered model, read-only: kind, unit, parts(), solids(), instances(), occurrences(); unit: what the answer's lengths are in, convert from model.unit) and the arguments args(raw) read, and returns plain JSON, kept per render, unit and arguments. ProviderArgsError(message) refuses arguments in the asker's words (a 400; also from compute for arguments that don't fit the scene). fact(scene, model) tells a scene fact after every render (a panel's when), cheaply. Asked by MCP query, GET /api/query/<id>?args=, a panel's data.query, server.query(id, args), and the outputs that write from it."
tags: [api, sdk, provider, package, query, type]
symbols: [defineProvider, ProviderSpec, ProviderContext, ProviderModel, ProviderPart, ProviderInstance, ProviderOccurrence, ProviderArgsError]
seeAlso: [concepts/providers-and-outputs, api/define-output, concepts/packages, api/sdk-kernel, concepts/units, concepts/flat-pattern]
---

# defineProvider

```ts
import { defineProvider, ProviderArgsError } from 'fluidcad/sdk';

defineProvider<A, R>(spec: ProviderSpec<A, R>): Provider<A, R>   // export it from providers/<name>.provider.js

type ProviderSpec<A, R> = {
  id: string;                                // plain: 'parts'; asked for as '@acme/parts-summary:parts'
  compute(context: ProviderContext, args: A): R;   // the answer, plain JSON
  args?: (raw: unknown) => A;                // the query's args (parsed JSON; undefined for none) → compute's
  fact?(scene: Scene, model: ProviderModel): boolean;   // after every render: whether the scene holds what it answers about
  dispose?(value: R): void;                  // frees what an answer holds of the kernel when its scene is gone
};
type ProviderContext = {
  model: ProviderModel;                      // the rendered model, read-only: kind, unit, parts(), solids(), instances(), occurrences()
  unit: LengthUnit;                          // the answer's lengths; the model's are in model.unit
  scene: Scene;                              // the engine's scene: unstable, for what the model does not reach
};

class ProviderArgsError extends Error {      // name 'ProviderArgsError': a 400 in the asker's words
  constructor(message: string, options?: ErrorOptions);
}
```

- **Export it; never register it.** The engine registers what a package's
  `providers/*.provider.js` modules export, keyed by the package's name and
  the plain id. `Providers.register` is the engine's own and is not exported
  from `fluidcad/sdk`. A spec field the provider doesn't have, a non-plain
  id or a `compute` that isn't a function is refused as the module loads.
- **The answer is plain JSON**, sent as it is, and kept: `compute` runs once
  per render, unit and arguments. It must not dispose shapes the scene
  holds.
- **Lengths are in `context.unit`.** The model's geometry is in
  `model.unit`; an output run may ask in another unit, so convert with
  `convertLength(value, model.unit, unit)` from `fluidcad/units`.
- **Refuse arguments with `ProviderArgsError`**: from `args` for a request
  that doesn't read, from `compute` for one that doesn't fit the scene ("No
  part "Lid" holds a solid. The parts are: Plate, Pin."). Any other error
  fails that query only.
- **`fact(scene, model)`** runs after every render whether anyone asks or
  not: look, don't compute. `model` is the view `context.model` gives. Its
  value is a scene fact named by the provider's key
  (`@acme/parts-summary:parts`), what a package workspace waits on with `when`.

What `context.model` holds (`ProviderModel`, `ProviderPart`,
`ProviderInstance`, `ProviderOccurrence`) and what a provider cannot read
yet, with a whole provider and output: [[concepts/providers-and-outputs]].
How it measures the model's solids (bounding boxes, `ShapeOps.orientedBox`,
`ShapeProps`, `Mesh.of`): [[api/sdk-kernel]]. A provider that reads the
model or those measures needs FluidCAD 0.3.0: its package block sets
`"minEngine": "0.3.0"`, since pack cannot tell.

## Asking it

| from | |
|---|---|
| MCP | `query` `{ provider: "@acme/parts-summary:parts", args: { part: "Pin" } }` → `{ value }` |
| HTTP | `GET /api/query` lists the ids and their packages; `GET /api/query/<id>?args=<json>` |
| a workspace | `data.query` `{ provider, args? }` (permission `scene:read`) |
| Node | `server.listProviders()`, `server.query(id, args)` |
| an output | `defineOutput({ from: provider, … })` ([[api/define-output]]) |
