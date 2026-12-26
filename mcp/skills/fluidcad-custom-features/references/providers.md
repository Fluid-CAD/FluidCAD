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
  compute({ model, unit }, args) { /* plain JSON from model.parts() and friends; lengths converted from model.unit to unit */ },
  fact(scene, model) { /* cheap: whether the model holds anything it answers about */ },
});

export const partsTable = defineOutput({
  id: 'parts-table', title: 'Parts table', formats: ['csv', 'json'], from: parts,
  options: { decimals: { type: 'integer', default: 2, min: 0, max: 6, label: 'Decimals', formats: ['csv'] } },
  write(rows, options, format, { unit, baseName }) {
    if (rows.length === 0) throw new OutputRefusal('This model holds no solid, so the parts table would be empty.', 422);
    // … return { files: [{ fileName: `${baseName}-parts.csv`, data, mime: 'text/csv' }], info: { parts: rows.length } };
  },
});
```

The repository's tested example is `server/tests/fixtures/parts-summary-project/providers/parts-summary.provider.js`; the website's Providers and Outputs page shows it whole.

## What a provider can read

`context.model` is the rendered model, read-only (types `ProviderModel`, `ProviderPart`, `ProviderInstance`, `ProviderOccurrence`, `ProviderMate`, `ProviderMateSide`, `ProviderSolution`, `ProviderPose`, `ProviderMateState` from `fluidcad/sdk`); `fact(scene, model)` is told the same one.

- `model.kind`: `'part'` or `'assembly'`. `model.unit`: the unit of the geometry. `context.unit` is the unit the answer is asked in: convert every length.
- `model.parts()`: a part file's `part()`s in model order; an assembly's parts, each once however often inserted, in the order first inserted. A part inserted with other values (a configuration, parameters) is another part. Each has `id`, `name`, `file` (from the project's root, `null` outside it), `material` (an id or `null`), `properties` (the `property()` values by name), `configuration` (in an assembly; `null` for the literals and in a part file) and `solids`, in the part's own frame.
- `model.solids()`: the solids outside every `part()`.
- `model.instances()`: an assembly's inserted parts, nested ones and replicas included: `{ id, name, owner, part, replica }`. `part` is the very object `parts()` lists, so count instances by it.
- `model.occurrences()`: an assembly's sub-assemblies: `{ id, name, assembly, parent }`.
- `model.mates()`: an assembly's mates as written, nested and replicated ones included: `{ id, name, owner, type, a, b, rotate, flip, offset, limits, propagate, replica }`. `type` is `fastened`, `revolute`, `slider`, `cylindrical`, `planar`, `parallel`, `pin-slot` or `tangent`. A side (`a`, `b`) is `{ kind, instance, name }`: `kind` is `connector`, `assembly-connector` (`instance` is `null`) or `exposed` (a tangent mate's), `instance` the very object `instances()` lists, `name` the connector's or the exposed geometry's. `rotate` is in degrees, `offset` in `model.unit`, `limits` `[min, max]` or `null` (degrees on a revolute, `model.unit` on a slider).
- `model.solution()`: where an assembly's mates put its instances, `null` for a part file: `{ status, dof, error, poses, mates, poseOf(instance), stateOf(mate) }`. `status` is `okay`, `inconsistent` (a mate does not hold) or `unsolved` (`error` says why; the poses are the `insert()` statements'). A pose is `{ instance, position, quaternion, axes }`: `position` `[x, y, z]` in `model.unit`, `quaternion` `[x, y, z, w]`, `axes` where the part's X, Y, Z point, so a point of `part.solids` sits at `position + x·axes[0] + y·axes[1] + z·axes[2]`. A mate's state is `{ mate, status, value, outsideLimits, gap, gapAxis, tilt }`: `status` `satisfied`, `failed` or `unenforced`; `value` a revolute's angle (degrees) or a slider's travel (`model.unit`), else `null`. `poses` follow `instances()`, `mates` follow `mates()`. The first ask runs the solve: never call it from a `fact`.
- Measure with `fluidcad/sdk/kernel` (`read_doc api/sdk-kernel`, Measuring), in the model's unit: `ShapeOps.getExactBoundingBox(solid)` and `ShapeOps.unionBoundingBoxes(boxes)` along the world axes (`getBoundingBox` is padded); `ShapeOps.orientedBox(solid, { deflection? })`, the smallest turned box (`size` longest first, `axes`, `center`), what a board is cut from; `ShapeProps.volume(solid)` (unit³), `ShapeProps.area(shape)` (unit²), `ShapeProps.centroid(solid)`; `Mesh.of(shape, { deflection? })` for the triangles. A size across curved sides reads short by up to the deflection on each side. Never dispose a solid of the model.
- `context.materials`: the materials table by id, `{ name, density, densityUnit, source }`, the list the Properties panel picks from (built-ins, the project's, the user's own as `source: 'global'`). A part's `material` is an id of it. Mass is the volume times the density, with the volume first turned into the cube of the density's length (`g/cm³`: cm, `kg/m³`: m, `g/mm³`: mm, `lbs/in³`: in) by `convertLength(1, model.unit, length) ** 3`. A part whose material is `null` or not in the table has no mass: say so rather than guess a density.
- `context.query(id, args?)`: another provider's answer, about the same scene and in the same unit. A plain id is your package's provider, or FluidCAD's (`flat-patterns`) when yours has none by it; another package's is `@scope/name:id`. Never ask in a circle: a provider that waits on its own answer fails with `ProviderCycleError` and the chain of ids.
- `context.scene` is the engine's own scene, unstable like the kernel: reach for it only for what the model lacks, and say so.

What it can't, and what to tell the user instead of working around it:

- **Where the user moved a part.** `model.solution()` is the assembly as it opens: one solve from the `insert()` poses. A part dragged along a free motion, or a joint the Animate bar drives, is not in the model. Relations are not listed.

An output writes only from its own package's providers; that provider may ask any other through `context.query`.

## Data a request hands it

An output with `input: true` writes from data a request hands it as well: a cut list from the rows a workspace's page laid out, a quote from the prices the user typed in. The data is plain JSON of at most 1 MiB, and `write` reads it as `context.input`; it is `undefined` when the request sent none.

```js
export const cutList = defineOutput({
  id: 'cut-list', title: 'Cut list', formats: ['csv'], input: true,
  write(_data, _options, _format, { baseName, input }) {
    if (!input) throw new OutputRefusal('The cut list is written from the Kerf workspace.', 400);
    return { files: [{ fileName: `${baseName}-cuts.csv`, data: input.rows.map(row => row.join(',')).join('\n'), mime: 'text/csv' }] };
  },
});
```

- **Without `from`**, the input is all it writes from and `data` is `undefined`. The Export dialog offers such an output only when a workspace opened it with `outputs.open { id, input }`: on its own the dialog has nothing to hand it. With `from` as well, it writes from both and is offered as any output is.
- **A workspace's page** opens the dialog with `window.fluidcad.workspace.outputs.open('@acme/kerf:cut-list', { input: { rows } })`. The dialog sends that input with each file it writes and with its preview, for that output and that opening only.
- **The terminal** reads it from a file: `fluidcad export csv --output @acme/kerf:cut-list --input rows.json`. **An agent** passes it as `input` to the MCP `export` tool.
- **An output without `input: true` refuses an input** (a 400), and so does the flat pattern.
- Nothing is kept by the input: each request writes its file afresh. The provider's answer is still kept per render, since the input never reaches the provider.
- It needs FluidCAD 0.3.0: pack refuses a lower `minEngine`, naming the output.

A provider that reads `context.model`, `context.materials` or `context.query`, or measures with `orientedBox`, `ShapeProps` or `Mesh.of`, needs FluidCAD 0.3.0: set `"minEngine": "0.3.0"` in the package block, since pack cannot tell.

## Checks

The package project loads its own `providers/` folder and loads it again when a file in it changes, so work there with a test model at the root, outside the folders:

1. `write_file` the module and the test model; `render.state` of the model is `rendered`.
2. `query` `{ provider: "@<scope>/<name>:<id>" }`: the answer, by hand against `measure` or the model's dimensions. Then each argument, and a wrong one: the refusal is your sentence.
3. `list_outputs`: the output with its formats and options (and `input: true` for one that takes input). `export` with `output`, each `format` and an option, and `input` for an output that takes input: read the file back (`saveAsPath`, then `read_file`), check the numbers and the unit.
4. `pack`: the result's `contents` lists `providers` and `outputs`. A module that throws, an id used twice, an output from a provider of another package, an output with neither `from` nor `input: true`, or a `minEngine` below 0.2.0 (0.3.0 with an output that takes input) is refused with a sentence naming the file.
5. Report what was asked and written, and that the Export dialog was not seen unless a browser drove it.

## A workspace's page

A workspace a package declares (`workspaces` in its `package` block) is an HTML page in its `ui/` folder that talks to FluidCAD through `window.fluidcad.workspace`; it asks the package's providers with `data.query`. The website's Custom Workspaces page has the declaration and every method.

- **`minEngine`.** Set `"minEngine": "0.3.0"` in the package block when the page calls `files.*`, `documents.create`, `clipboard.write`, `print`, `model.open`, `model.resetPose`, `model.screenshots`, `model.materials`, `outputs.open` with `input`, `model.screenshot` with `hide`, `focus` or `fitTo`, or `model.highlight` with `kind: 'solid'`: pack cannot tell what a page calls. It does refuse a lower one for the `files` permission, `"follows": "project"` and a button with `"hidden": true`.
- **Types.** `fluidcad/workspace` describes `window.fluidcad.workspace` to the editor: every method's params and answer, every event's data, and the codes a refusal carries. It holds types only; the page still imports nothing at run time. A page script names it on its first line, `/// <reference types="fluidcad/workspace" />`; a page built with its own `tsconfig.json` (a Vite or React app) lists it there instead, `"types": ["fluidcad/workspace"]`. `workspace.request(method, params)` checks the params against the method and types the answer; `data.query` answers `unknown`: say what your provider returns. A refusal is a `WorkspaceError`: an `Error` with a `code`.
- **Ids of shapes.** A provider returns a solid's `shape.id` (`solid.id` of a solid from `part.getShapes(undefined, 'solid')`) and an assembly instance's `instanceId` in its answer, so that the page can name what a row is about. `shape.id` and an instance's `instanceId` are what `model.screenshot`, `model.highlight` and the selection events name. They are one render's: ask again after a `scene` event. A key that survives a rebuild is the provider's own to return: a part's name, an instance's name; `lineageKey` is the engine's and not exposed yet.
- **Pictures.** With `scene:read`, `model.screenshot` draws the model on screen, and `model.screenshots({ width, height, view, shots })` up to 64 pictures in one request, each side at most 512 pixels, answered `{ pictures: [{ key, png } | { key, error }] }` in the order of `shots`. A picture can be about some shapes: `hide` leaves them out, `focus` draws everything else faint, `fitTo: { shapes, margin }` frames them; 1 to 64 ids a list, `hide` and `focus` never both, only the bodies drawn. An id the model doesn't hold is passed over; a `fitTo` with none of them is refused (`failed`), and the answer never says which ids the model holds. A picture per row of a provider's answer: `shots: rows.map(row => ({ key: row.name, focus: [row.shapeId], fitTo: { shapes: [row.shapeId] } }))`. A model built off screen (`workspace.model.build`) has `screenshot` and `screenshots` too, named by that build's own ids, the ones its `query` answers. Built again (a query not named in `queries`, or a build the engine let go of), its shape ids change and its instance ids stay: query it again before naming shapes.
- **Lighting the model.** With `selection`, `model.highlight` lights faces, edges and whole solids in the 3D view: `{ shapeId, kind: 'face' | 'edge', index }`, or `{ shapeId, kind: 'solid' }` with no `index` for every face of the shape. `instanceId` names the instance in an assembly. At most 2,000 entries, a solid counted once; an empty list clears them.
- **Opening a picked model.** `model.open({ path, exportName })` opens the tab of a file the user picked for the workspace, as Quick Open does, and the model comes on screen. Without `exportName`, any pick of that file will do. Call it in a click's handler; it needs no permission. A part of an installed package is refused: installed packages are read-only and have no tab.
- **Putting an assembly back.** `model.resetPose()` puts the instances of the assembly on screen back where the model opens them (its `insert()` statements and mates): what the user dragged in the view is undone, nothing is written, and the screen shows what a provider's `model.solution()` says. `{ instances: [instanceId] }` puts back only those (at most 2,000; unknown ids passed over). Call it in a click's handler; it needs no permission. Refused with `failed` when the model on screen is not an assembly, or while the user drags a part.
- **Which model it follows.** A `split` workspace follows the model by default (`"follows": "model"`): it closes when another model comes on screen, `model.open` included, unless it is open on that model too, and its model back opens it again. `"follows": "project"` keeps it open whatever model is on screen, for a workspace that works across several models. `scenes` and `when` close either kind while the model doesn't hold them.
- **Materials.** `workspace.model.materials()` (permission `scene:read`) answers `{ materials }`, the table the Properties panel picks from: `{ id, name, density, densityUnit, source }` each. A page that shows a mass asks its provider, which reads the same table as `context.materials`.
- **Files.** With the `files` permission, a page keeps files of its package's own in two folders, and reaches no other: `scope` `project` is `data/@acme/nest/` in the project, committed with it (saved quotes, nesting jobs); `user` is `data/@acme/nest/` in the FluidCAD folder, shared by every project on the computer (a price list, shop rates). A page never names a package. `workspace.files.list(scope, dir)` resolves to `{ entries: [{ path, size, mtimeMs, dir }] }`; `files.read(scope, path)` to `{ text }` (`{ as: 'base64' }` for `{ base64 }`); `files.write(scope, path, content)` replaces the whole file, `content` the text or `{ base64 }`; `files.delete(scope, path)`; `files.url(scope, path)` resolves to `{ url }`, a `data:` URL an `<img>` shows. A path is from the package's folder, with forward slashes; a file is data (`.json`, `.csv`, `.txt`, `.md`, or a type `ui/` ships; no pages and no scripts), at most 8 MB, and a folder holds at most 64 MB and 2,000 files. The page hears `files-changed` with `{ scope, paths }` when files of a folder change on disk by anything but its own writes. Use `state` for what nobody minds losing, such as a folded section or the last tab; use files for what the user would miss: saved work, settings they typed, anything to commit or share. `data/` is not packed.
- **Making documents.** With the `files` permission, a page makes new documents of its package's own kinds (`documents` in the `package` block): `workspace.documents.create({ id, name, text, open })`. `id` is one of the package's documents, by its plain id. The file is `<name><suffix>`, in the folder of the model on screen, or at the project's root with none; `name` is a file's name without the suffix and without a folder, at most 100 characters. A name that is taken gets a number before the suffix (`bench-2.quote.json`); no file is ever replaced. `text` is the whole file, at most 8 MB, and JSON for a `.json` kind. It resolves to `{ path }`, the file's path from the project's root; `open: true` then opens its tab, which opens the kind's workspace on it.
- **Title bar buttons.** A button's `label` is text shown beside the icon, and the button's name in **Find**. `"hidden": true` is a button that starts hidden: the page shows it with `command(id).set({ hidden: false })`, and each new page starts with it hidden again.
- **Exporting with the page's data.** `workspace.outputs.open(id, { args, input })` (`outputs.open`, no permission) opens the Export dialog on an output. `input` is the data an output with `input: true` writes from: plain JSON of at most 1 MiB, such as the rows the page laid out. The dialog sends it with each file it writes and with its preview, for that output and that opening only. An output with `input: true` and no `from` is offered in the dialog only when a workspace opened it this way; an output without `input: true` refuses an input (400).
- **Files and the clipboard.** The frame can't download or copy on its own. It asks FluidCAD, from a click in the page, and needs no permission: `workspace.files.save({ name, mime, text, base64, filters })` opens the Save dialog in the desktop app and resolves to `{ result: 'saved' }`, or `'cancelled'`; in a browser the file downloads and the result is `'downloaded'`. The file is `text`, saved as UTF-8, or `base64`, its bytes without a `data:` prefix: one of the two, at most 32 MB. `name` is offered as a file name, folders and characters a name can't hold taken out, cut to 200 characters. `filters` are the Save dialog's file types, at most 8: `{ name, extensions }`, each extension without its dot (`csv`), or `*` for any file. One file at a time: another while the Save dialog is up is refused with `busy`; a file that couldn't be written rejects with `failed`. `workspace.clipboard.write(text)` puts at most 1 MB of text on the clipboard. Both are refused with `denied` unless called in a click's handler in the page.
- **Printing.** `workspace.print({ html, title, pdf })` prints a document of the page's own, alone, with its own `@page` rules. The document's own scripts don't run, and it loads nothing: put styles in `<style>`, pictures and fonts in `data:` URLs, and draw everything before handing it over; at most 4 MB. `title` is its title when it has no `<title>`. In the desktop app it resolves to `{ result: 'printed' }` or `'cancelled'` when the print dialog closes; with `pdf: true` a Save dialog offers a PDF instead, and it resolves to `'saved'` or `'cancelled'`. In a browser it resolves to `'closed'` when the print dialog closes: a browser doesn't say whether it printed, and its dialog offers Save as PDF. One print at a time: another while the dialog is open is refused with `busy`. Like `files.save`, it is refused with `denied` unless called in a click's handler in the page.
- **Maximize.** Every `split` workspace's title bar has FluidCAD's maximize button: the workspace takes the model's place until it is pressed again or the workspace closes. Esc does the same while the keyboard isn't in the page itself. FluidCAD remembers it with the workspace's size. The page is never told of a press: it hears `layout` with `{ stacked, maximized }`.
- **Trying it.** In the package's own project, edit a file in `ui/`. The open workspace loads its page again by itself, 300 ms after the last change, so a build that writes several files (`vite build --watch`) reloads it once. **Reload** in the title bar does the same on demand. Both work only in the package's own project: an installed package's page never reloads.
