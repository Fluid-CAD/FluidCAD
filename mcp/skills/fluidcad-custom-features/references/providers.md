# Providers and outputs

Read before writing `defineProvider` or `defineOutput`. The API is in `read_doc api/define-provider` and `api/define-output`, the whole picture in `concepts/providers-and-outputs`; this file is the workflow, what a provider can read, and the checks.

## Which one

- **A provider** answers a question about the rendered model with plain JSON: each part with its box, the flat patterns of the sheet metal parts, a count. Agents ask it with `query`, workspaces with `data.query`, outputs write from it.
- **An output** is a kind of file written from one provider's answer: a CSV table, a JSON list, a nesting sheet. The Export dialog offers it under each of its formats, `fluidcad export <format> --output <id>` writes it, and so does `export` with `output`.
- **Neither**: geometry is a feature (sections 1 to 7); a value read once is `measure` or `get_scene_summary`, not a provider.

Both live in a package. A project that isn't one needs a `package` block first (section 8): there is no provider outside a package.

## The module

One `providers/<name>.provider.js` may hold several providers and the outputs that write from them. It imports from public entries only:

```js
import { defineProvider, defineOutput, ProviderArgsError, OutputRefusal } from 'fluidcad/sdk';
import { ShapeOps } from 'fluidcad/sdk/kernel';
import { convertLength } from 'fluidcad/units';

export const parts = defineProvider({
  id: 'parts',                                       // asked for as '@acme/parts-summary:parts'
  args(raw) { /* parsed JSON or undefined → what compute takes; ProviderArgsError for what doesn't read */ },
  compute({ scene, unit }, args) { /* plain JSON; lengths converted from scene.unit to unit */ },
  fact(scene) { /* cheap: whether the scene holds anything it answers about */ },
});

export const partsTable = defineOutput({
  id: 'parts-table', title: 'Parts table', formats: ['csv', 'json'], from: parts, scenes: ['part'],
  options: { decimals: { type: 'integer', default: 2, min: 0, max: 6, label: 'Decimals', formats: ['csv'] } },
  write(rows, options, format, { unit, baseName }) {
    if (rows.length === 0) throw new OutputRefusal('This model holds no solid, so the parts table would be empty.', 422);
    // … return { files: [{ fileName: `${baseName}-parts.csv`, data, mime: 'text/csv' }], info: { parts: rows.length } };
  },
});
```

The repository's tested example is `server/tests/fixtures/parts-summary-project/providers/parts-summary.provider.js`; the website's Providers and Outputs page shows it whole.

## What a provider can read

The scene is the engine's own object and unstable, like the kernel. What works today:

- `scene.getAllSceneObjects()`: every object of the render in model order, statements inside a `part()` included. Keep `getParent() === null` for the top level.
- `object.getType() === 'part'` for a `part()`, `object.getName()` its name, `object.getShapes(undefined, 'solid')` the solids it holds now. A solid outside every part sits on its own top-level statement.
- `scene.unit`, the unit of the geometry. `context.unit` is the unit the answer is asked in: convert every length.
- `ShapeOps.getExactBoundingBox(solid)` and `ShapeOps.unionBoundingBoxes(boxes)`; `getBoundingBox` is padded. Never dispose a scene's shape.

What it can't, and what to tell the user instead of working around it:

- **Assembly instances.** On an assembly the scene lists each inserted part once, in its own frame; counts and placements are not readable, nor whether the scene is an assembly. Set `scenes: ['part']` on an output that would be wrong there.
- **Another provider.** `compute` can't ask `flat-patterns`; an output writes only from its own package's providers.
- **Volume, area, mass.** Not in the kernel. Raw OpenCascade (`fluidcad/sdk/occt`, `read_doc api/sdk-occt`) can, at its risk: say so before using it.

## Checks

The package project loads its own `providers/` folder and loads it again when a file in it changes, so work there with a test model at the root, outside the folders:

1. `write_file` the module and the test model; `render.state` of the model is `rendered`.
2. `query` `{ provider: "@<scope>/<name>:<id>" }`: the answer, by hand against `measure` or the model's dimensions. Then each argument, and a wrong one: the refusal is your sentence.
3. `list_outputs`: the output with its formats and options. `export` with `output`, each `format` and an option: read the file back (`saveAsPath`, then `read_file`), check the numbers and the unit.
4. `pack`: the result's `contents` lists `providers` and `outputs`. A module that throws, an id used twice, an output from a provider of another package, or a `minEngine` below 0.2.0 is refused with a sentence naming the file.
5. Report what was asked and written, and that the Export dialog was not seen unless a browser drove it.

## A workspace's page

A workspace a package declares (`workspaces` in its `package` block) is an HTML page in its `ui/` folder that talks to FluidCAD through `window.fluidcad.workspace`; it asks the package's providers with `data.query`. The website's Custom Workspaces page has the declaration and every method.

- **Types.** `fluidcad/workspace` describes `window.fluidcad.workspace` to the editor: every method's params and answer, every event's data, and the codes a refusal carries. It holds types only; the page still imports nothing at run time. A page script names it on its first line, `/// <reference types="fluidcad/workspace" />`; a page built with its own `tsconfig.json` (a Vite or React app) lists it there instead, `"types": ["fluidcad/workspace"]`. `workspace.request(method, params)` checks the params against the method and types the answer; `data.query` answers `unknown`: say what your provider returns. A refusal is a `WorkspaceError`: an `Error` with a `code`.
- **Ids of shapes.** A provider returns a solid's `shape.id` (`solid.id` of a solid from `part.getShapes(undefined, 'solid')`) and an assembly instance's `instanceId` in its answer, so that the page can name what a row is about. `shape.id` and an instance's `instanceId` are what `model.screenshot`, `model.highlight` and the selection events name. They are one render's: ask again after a `scene` event. A key that survives a rebuild is the provider's own to return: a part's name, an instance's name; `lineageKey` is the engine's and not exposed yet.
- **Pictures.** With `scene:read`, `model.screenshot` draws the model on screen, and `model.screenshots({ width, height, view, shots })` up to 64 pictures in one request, each side at most 512 pixels, answered `{ pictures: [{ key, png } | { key, error }] }` in the order of `shots`. A picture can be about some shapes: `hide` leaves them out, `focus` draws everything else faint, `fitTo: { shapes, margin }` frames them; 1 to 64 ids a list, `hide` and `focus` never both, only the bodies drawn. An id the model doesn't hold is passed over; a `fitTo` with none of them is refused (`failed`), and the answer never says which ids the model holds. A picture per row of a provider's answer: `shots: rows.map(row => ({ key: row.name, focus: [row.shapeId], fitTo: { shapes: [row.shapeId] } }))`. A model built off screen (`workspace.model.build`) has `screenshot` and `screenshots` too, named by that build's own ids, the ones its `query` answers. Built again (a query not named in `queries`, or a build the engine let go of), its shape ids change and its instance ids stay: query it again before naming shapes.
- **Title bar buttons.** A button's `label` is text shown beside the icon, and the button's name in **Find**. `"hidden": true` is a button that starts hidden: the page shows it with `command(id).set({ hidden: false })`, and each new page starts with it hidden again.
- **Trying it.** In the package's own project, edit a file in `ui/`. The open workspace loads its page again by itself, 300 ms after the last change, so a build that writes several files (`vite build --watch`) reloads it once. **Reload** in the title bar does the same on demand. Both work only in the package's own project: an installed package's page never reloads.
