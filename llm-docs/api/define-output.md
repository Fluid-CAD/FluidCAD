---
id: api/define-output
title: "defineOutput(spec) — a kind of file the engine writes from a provider's answer, offered by the Export dialog, the CLI and MCP export"
summary: "From fluidcad/sdk: defineOutput({ id, title, formats, from, write(data, options, format, context), input?, description?, options?, scenes?, args?, query? }) returns an output, exported by name from a package's providers/*.provider.js beside the provider it writes from (from must be one of the package's own); the engine registers it keyed by the package (@acme/parts-summary:parts-table). input: true takes the data a request hands it as well (plain JSON, at most 1 MiB: a workspace's outputs.open { id, input }, --input file.json, MCP export input), and lets from be left out (data is then undefined; the Export dialog offers it only when a workspace opened it with an input); an output without it refuses an input (400). write gets the provider's answer, the options the request set (one left out is absent), the format, and OutputContext { scene, unit, args, input, baseName }, and returns OutputWritten { files: OutputFile[] ({ fileName, data: string | Uint8Array, mime }), warnings?, info? }. options are OutputOptionSpec: a typed-in ParamSpec (no picker) or a LayerTableOptionSpec ({ type: 'layer-table', table }), each with formats? to apply to some formats only. OutputRefusal(message, 400 | 422, details?) refuses a request. Written from the Export dialog (a pill per new format, the output by title, from <package>), fluidcad export <format> --output <id> --option k=v, MCP export { output, format, args, options }, POST /api/export."
tags: [api, sdk, output, export, package, csv, type, input, workspace]
symbols: [defineOutput, OutputSpec, OutputContext, OutputFile, OutputWritten, OutputOptionSpec, LayerTableOptionSpec, OutputRefusal]
seeAlso: [concepts/providers-and-outputs, api/define-provider, concepts/packages, concepts/flat-pattern, api/feature-params]
---

# defineOutput

```ts
import { defineOutput, OutputRefusal } from 'fluidcad/sdk';

defineOutput<A, O>(spec: OutputSpec<A, O>): Output<A, O>   // export it from providers/<name>.provider.js

type OutputSpec<A, O> = {
  id: string;                          // plain: 'parts-table'; asked for as '@acme/parts-summary:parts-table'
  title: string;                       // what the Export dialog calls it: 'Parts table'
  description?: string;                // a sentence under the title
  formats: readonly string[];          // by extension, lower case: ['csv', 'json']
  from?: Provider;                     // the provider whose answer write gets: one of this package's; required unless input is true
  input?: true;                        // write from the data a request hands it as well (context.input)
  write(data: unknown, options: O, format: string, context: OutputContext<A>): OutputWritten;
  options?: Record<string, OutputOptionSpec>;   // by name, in the order the dialog lists them
  scenes?: readonly ('part' | 'assembly')[];    // where it is offered; left out, both
  args?: (raw: unknown) => A;          // the request's args → query's and write's
  query?: (args: A) => unknown;        // what `from` is asked; left out, the args as they are
};
type OutputContext<A> = { scene: Scene; unit: LengthUnit; args: A; input?: unknown; baseName: string };  // baseName: the model's file name less .part.js
type OutputWritten = { files: OutputFile[]; warnings?: string[]; info?: Record<string, unknown> };
type OutputFile = { fileName: string; data: string | Uint8Array; mime: string };
type OutputOptionSpec = (ParamSpec | LayerTableOptionSpec) & { formats?: readonly string[] };
type LayerTableOptionSpec = { type: 'layer-table'; table: LayerTable; label?: string; description?: string };

class OutputRefusal extends Error {    // name 'OutputRefusal'
  constructor(message: string, status?: 400 | 422, details?: Record<string, unknown>, options?: ErrorOptions);
}
```

- **Export it beside its provider.** `from` must be a provider one of the
  package's `providers/` modules exports: pack refuses an output from any
  other ("the output 'parts-table' writes from the provider 'parts', which
  no module of providers/ exports"). `Outputs.register` is the engine's own
  and is not exported.
- **`write` returns at least one file**, each with a name, a content and a
  media type. Name files after `context.baseName`
  (`${baseName}-parts.csv`). `warnings` are shown with the file; `info` is
  plain data sent back beside it.
- **Options** are typed-in values declared as a feature's
  ([[api/feature-params]]), without pickers (refused as the module loads),
  or a layer table. The engine checks each value a request sets against its
  declaration and refuses one that doesn't fit, an unknown name, or one set
  for a format it doesn't apply to ("decimals applies to CSV only, not to
  JSON."). An option the request left out is absent from `options`: `write`
  applies its default itself.
- **Refusals.** `OutputRefusal(message, 400)` for a request that doesn't
  read, `422` for a scene it can't write from (a model with no solid). The
  engine itself refuses a format the output doesn't write (400), a scene
  kind outside `scenes` (422), and turns the provider's `ProviderArgsError`
  into a 400.
- The numbers are in `context.unit`, which the request may set (the scene's
  unit by default); the provider converts.

## Data a request hands it: `input: true`

An output with `input: true` writes from data a request hands it as well: a
cut list from the rows a workspace's page laid out, a quote from the prices
the user typed in. The data is plain JSON of at most 1 MiB, and `write`
reads it as `context.input`; it is `undefined` when the request sent none.

```js
export const cutList = defineOutput({
  id: 'cut-list',
  title: 'Cut list',
  formats: ['csv'],
  input: true,
  write(_data, _options, _format, { baseName, input }) {
    if (!input) throw new OutputRefusal('The cut list is written from the Kerf workspace.', 400);
    const lines = input.rows.map(row => row.join(','));
    return { files: [{ fileName: `${baseName}-cuts.csv`, data: lines.join('\n'), mime: 'text/csv' }] };
  },
});
```

- **Without `from`**, the input is all it writes from and `data` is
  `undefined`. The Export dialog offers such an output only when a workspace
  opened it with `outputs.open { id, input }`: on its own the dialog has
  nothing to hand it. With `from` as well, it writes from both and is
  offered as any output is.
- **A workspace's page** opens the dialog with
  `window.fluidcad.workspace.outputs.open('@acme/kerf:cut-list', { input: { rows } })`.
  The dialog sends that input with each file it writes and with its
  preview, for that output and that opening only
  ([[concepts/packages]], Workspace pages).
- **The terminal** reads it from a file:
  `fluidcad export csv --output @acme/kerf:cut-list --input rows.json`.
  **An agent** passes it as `input` to the MCP `export` tool.
- **An output without `input: true` refuses an input** (a 400), and so
  does the flat pattern.
- Nothing is kept by the input: each request writes its file afresh. The
  provider's answer is still kept per render, since the input never
  reaches the provider.
- Pack writes `input: true` in the output's manifest entry, refuses an
  output with neither `from` nor `input: true`, and refuses a `minEngine`
  below 0.3.0, the first FluidCAD that loads an output that takes input.

## Writing it

| from | |
|---|---|
| the Export dialog | a pill for each format the dialog has none of (**CSV**, **JSON**); under it the output by its title, "from @acme/parts-summary", and a form of its options |
| CLI | `fluidcad export csv --output @acme/parts-summary:parts-table --option decimals=1`, `--input <file.json>` for an output that takes input; `fluidcad export --list-outputs` |
| MCP | `list_outputs`; `export` with `output`, `format`, `args`, `options`, `input` |
| HTTP | `GET /api/outputs`; `POST /api/export` with `{ output, format, args, options, input }` |
| Node | `server.listOutputs()`, `server.runOutput(id, { format, args, options, input })` |
| a workspace | `workspace.outputs.open(id, { args, input })`: the Export dialog on the output |

A whole provider and output: [[concepts/providers-and-outputs]].
