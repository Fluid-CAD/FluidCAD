# Writing FluidCAD documentation

FluidCAD is a hybrid CAD: you model in the viewport and the source file is
written for you, and you can also write the source by hand. The documentation
reflects that. **Every feature page leads with the UI interaction** — which
button, which dialog fields, what you click in the viewport — shows the
result, and then puts the generated, commented code in a collapsed accordion
under the example. A reader who never opens the accordion still learns the
tool; a reader who writes code by hand gets the exact statements and what each
one means.

This file is the contract for everyone (people and agents) adding pages.

## Structure

```
website/docs/
  introduction.mdx, installation.mdx, project-configuration.mdx, user-interface.mdx, cli.mdx
  getting-started/   part-container → basic-sketch → 3d-features → connectors →
                     export → insert-into-assembly → joints → animate-joint
  datums/            axes, planes
  sketching/         introduction; primitives/, compound/, tools/, constraints/{positional,dimensional}
  3d-operations/     introduction, selection-and-filters, extrude, revolve, sweep, loft,
                     shell, fillet, chamfer, wrap, rib, helix, split
  curves/            introduction (what a curve is, the curve tools), intersect, project, offset, bridge,
                     composite
  surfaces/          introduction (what a surface is, the Solid / Surface tabs, the surface tools: one
                     table row per tool as it lands; a tool that is a tab of a 3D operation is
                     documented on that operation's page, under a "Surface" heading), thicken, offset, fill,
                     trim (trimming a surface with Split, Keep Front / Back; split itself stays in 3d-operations/)
  sheet-metal/       introduction (what a sheet metal part is, the rules and the Rules dialog), tab, flange, contour-flange, bend, hem, cutout,
                     unbend-rebend (the pair on one page), jog, lofted-flange,
                     flat-pattern (the flat pane, the bend table, the fixed face; its export is on import-export/export),
                     workflow (a whole part, an enclosure, from tab to DXF); one page per sheet metal tool
  booleans/          introduction, fuse, common, subtract
  transforms/        introduction, translate, rotate, mirror
  patterns/          copy, repeat
  appearance/        color
  extra/             reusable-objects, units
  import-export/     import, export
  part/              introduction, part, param, connector, expose
  assembly/          introduction, parameters, configurations, grounded, fastened, slider, revolute,
                     cylindrical, planar, tangent, replicate, gear, generated (inserting generated
                     parts and assemblies from the Custom dropdown)
  drawings/          introduction (what a *.drawing.js file is, the sample, the drawing tab, Export drawing, the limits),
                     sheets (sizes, first and third angle, several sheets, border and title block),
                     views (orientation, .at(), scale, hidden lines, tangent edges, projected views, configurations, row errors),
                     section-views (the Section view tool and a section's properties, then in code: where it cuts, half / offset /
                     unfolded, from the part's section(), hatch and letters, placement, dimensions on a section, row errors, limits),
                     detail-views (the Detail view tool, then in code: circle and rectangle, scale, a detail of a section),
                     auxiliary-crop-break (auxiliary views, crops and breaks: each with its mouse workflow first, then auxiliaryView(),
                     .crop() and .break(); the dimension across a break),
                     These pages follow the rule like every other: the result and its accordion, `## With the mouse`, then `## In code`
                     (on a page of several features, `### With the mouse` then `### In code` under each feature).
                     dimensions (the Dimension tool and what each pick makes, dragging a value, the properties, dimension / diameter /
                     radius / angle in code, the value, placement, row errors), references (view.feature / exposed / edges / faces,
                     what survives an edit, dangling, Re-attach, what a rename follows), centerlines (what a view draws by itself,
                     the Centerline tool, centerline / centerMark), notes (the Note tool, note().at().leader()),
                     styles (the two standards' styles, sheet style overrides, annotations in SVG and DXF).
                     The mouse workflow's figures are captures of the real drawing tab, 2880 x 1800, in `static/img/docs/ui/drawing-*.png`.
                     Figures are the sheets themselves: each `_examples/*.drawing.js` exported with
                     `fluidcad export svg` and turned into a PNG (`magick -density 150`), not screenshots;
                     every example carries `// @screenshot skip`. Its export is on import-export/export and cli
  custom-features/   index (using and writing a *.feature.js feature), inputs, geometry,
                     named-faces-and-edges, generated-parts-and-assemblies (definePart,
                     Generator + defineAssembly), providers-and-outputs (defineProvider, defineOutput),
                     workspaces (a package's own pane: the `workspaces` / `commands` / `documents` /
                     `permissions` keys, the page in `ui/`, `window.fluidcad.workspace`)
  packages/          index (one page: installing, using and making packages)
  tutorials/         (unchanged)
  api/               (generated — never edit by hand; `npm run generate-api-docs`)
```

- `sidebars.ts` lists the sections in order. Page order inside a section is
  the page's `sidebar_position`; sub-folders carry a `_category_.json`.
- Every section has ONE `_examples/` folder directly under it
  (`docs/sketching/_examples/`), shared by all its sub-pages. Import with the
  right number of `../`.
- All documentation screenshots must use **light mode with the grid hidden**.
  Set the capture viewer to `fluidcad-light`, pass `showGrid: false`, and
  use an opaque light background (`transparent: false`) so the image stays
  light in both website themes. Add `hideGrid` to example screenshot directives.
- Screenshots: `docs/<section>/.../_examples/<name>.js` renders to
  `static/img/docs/<section>/<name>.png`, referenced as
  `/img/docs/<section>/<name>.png`. Hand-made UI screenshots live in
  `static/img/docs/ui/`.
- Links between pages are absolute: `/docs/sketching/tools/offset`. Never link
  to `/docs/guides/...` (gone) or `/docs/getting-started/your-first-model`.

## Page template

```mdx
---
sidebar_position: 3
title: "Extrude"
---

import {ExplainedCode} from '@site/src/components/docs/ExplainedCode';
import {ModeTable} from '@site/src/components/docs/ModeTable';
import extrudeBasic from '!!raw-loader!./_examples/extrude-basic.js';

# Extrude

One sentence: what the feature does and when you reach for it.

## In the viewport

1. With a closed sketch in the file, click **Extrude** on the toolbar.
2. The Extrude dialog opens docked on the right. The **Add / Remove / New**
   tabs choose how the new material meets the model; the **Profile** slot is
   filled by clicking the sketch in the timeline or its wires in the viewport;
   **Distance** takes a number or an expression …
3. Click **Apply**. The timeline gains an Extrude row and the statement is
   written to the file.

![Basic extrude](/img/docs/3d-operations/extrude-basic.png)

<ExplainedCode code={extrudeBasic} fileName="box.part.js" />

## Symmetric

…same shape: what to do in the dialog, the picture, the accordion.
```

Rules:

- The UI walkthrough is written as steps a person performs. Name buttons,
  tabs, slots and toggles exactly as the UI labels them (bold). Do not invent
  UI: if you are not sure a control exists, look it up in `ui/src` (the
  reference below covers most of it) or describe the code form instead.
- Under every example: the screenshot, then `<ExplainedCode>` with the
  example file. The code must carry comments that explain the statements the
  UI produced — that IS the code documentation. Comment the first example on a
  page thoroughly; later variants comment only what is new.
- Keep the "Accessing geometry" reference blocks (`e.endFaces()` …) as plain
  fenced code — they are not examples.
- Prose: short sentences, no marketing adjectives, no "simply". Say what a
  thing does, not what it is "designed to". Numbers go in tables.
- Admonitions (`:::note`, `:::tip`, `:::caution`) for real caveats only.

## Components

- `ExplainedCode` (`@site/src/components/docs/ExplainedCode`):
  `<ExplainedCode code={src} fileName="box.part.js" title="The code behind it" open={false}>optional prose</ExplainedCode>`.
  Strips `// @screenshot` lines itself.
- `ModeTable` (`@site/src/components/docs/ModeTable`): side-by-side results.
  ```mdx
  <ModeTable columns={[
    {title: 'Add', code: 'extrude(20)', image: '/img/docs/3d-operations/extrude-scope-add.png', description: 'Fuses with the solid it touches.'},
    {title: 'New', code: 'extrude(20).new()', image: '…', description: '…'},
    {title: 'Remove', code: 'cut(20)', image: '…', description: '…'},
  ]} />
  ```
- `UiFigure` (`@site/src/components/docs/UiFigure`): screenshot with numbered
  callouts, `markers={[{n: 1, x: 12, y: 8, label: 'Tabs', description: '…'}]}`
  (x/y in percent of the image). Use it for UI screenshots.
- `ViewerEmbed` / `OpenInViewer` (existing): click-to-render viewer for a
  complete single-file model (`code={src}` — the source travels in the URL).
  Use at the top of tutorial pages and under "Full code" — not on every
  example. For multi-file models (assemblies) or a per-step walkthrough, use a
  **published package** instead: `<ViewerEmbed packageId={pkgs["step"].id}
  poster="/img/docs/<section>/<name>.png" alt="…" />`. With a `poster` the
  step's screenshot stands in for the idle viewer and nothing loads until the
  reader presses play, so a page can carry one embed per step. Packages are
  declared in the section's `_examples/viewer-packages.json` (key →
  `{ entry, as?, name }`; `as` renames the entry to the file name the tutorial
  uses, relative imports are packed along) and published with
  `node website/scripts/publish-viewer-packages.mjs <section>` — it packs each
  entry, uploads new ones to the viewer's R2 package store through wrangler
  (needs the `../FluidCAD-Viewer` checkout and a wrangler login), and writes
  the content-derived `id` back into the JSON, which the page imports.
- Docusaurus `<details>` is also fine for any other collapsed content.

## Example files

Every example is a complete runnable file in the section's `_examples/`:

- Imports at the top, one line per module:
  `import { sketch, line, extrude } from 'fluidcad/core';`
  `import { coincident, distance } from 'fluidcad/constraints';`
  `import { face, edge } from 'fluidcad/filters';`
- Name it `<page>-<variant>.js` (`extrude-scope-new.js`, `constraint-tangent-junction.js`).
- Comments explain intent: what the statement does and why it is there
  (`// pin the corner so the whole profile cannot slide`), not what JavaScript
  is. Use `// highlight-next-line` / `// highlight-start` … `// highlight-end`
  to emphasise the lines the page is about.
- Optional first line `// @screenshot …` with any of: `showAxes`, `hideGrid`,
  `hideDimensions` / `hidePositional` (the sketch dialog's Show-constraints toggles —
  positional-constraint pages hide the dimension readouts so the badges stand out),
  `view iso-ftr` (any named view: front, top, right, iso-ftr …), `size 1200x800`,
  `aspectRatio 1.5`, `noAutoCrop`, `crop 0,0,100,16` (keep a percent region x,y,w,h after
  auto-crop — for scenes where a far construction point stretches the frame), `framePlanes` (fit and crop around the
  `plane()` quads too — they are left out of the framing by default, so a page about planes needs it), `delay 8000` (ms to wait for the browser to
  mesh the scene; `text()` examples wait 10 s automatically), `skip`. Do not
  use `waitForInput` — it blocks an unattended run. Axes show automatically
  when the code contains `revolve(`, `mirror(` or `rotate(`. An example that
  fails to compile is reported as FAILED (the previous scene would otherwise
  be captured as a silent duplicate), so every existing example must stay on
  the current API.
- Mode tables (Add / New / Remove, thin in the same three) use one base part
  and change ONLY the mode between the three files, so the pictures compare.
- Assembly examples need their part files next to them. Put the parts in the
  same `_examples/` folder as `<name>.part.js`-style siblings and import them
  relatively (`import { bracket } from './hinge-bracket.part.js'`). The
  screenshot script renders each `_examples/*.js` on its own, so give an
  assembly example `// @screenshot skip` unless it is self-contained, and
  capture its picture by hand (see below).

### Verifying an example

A scratch FluidCAD server is running for this purpose. Write the file into
its project through the MCP tool and read the render state back:

```
mcp__FluidCAD__write_file
  project: /private/tmp/claude-501/-Users-marwan-projects-FluidCAD/852ede68-edf5-4beb-90df-2f0d8eec7ba8/scratchpad/ws
  path: <section>-<name>.part.js        (or .assembly.js)
  content: <the example>
```

`render.state` must be `rendered`; `build-error` lists the failing feature in
`render.objectErrors`, `compile-error` carries the message. Fix the example
until it renders. Prefix scratch file names with your section so parallel
authors do not overwrite each other, and write an assembly's part files
before the assembly. Multi-file assembly imports resolve relative to the
project root, so the part files in the scratch project must carry the
same names the assembly imports.

Do not run `generate-screenshots.mjs`, `publish-viewer-packages.mjs` or `npm run build` yourself — both are
run once at the end for the whole site (they need a browser, and concurrent
builds collide). Do not edit `sidebars.ts`, `docusaurus.config.ts`, or
`scripts/generate-screenshots.mjs`.

## UI reference (what exists, by its label)

Verified against `ui/src` at the time of writing. Use these names.

**Top bar** — logo, project name, the open files as tabs (right-click a tab:
rename; drag to reorder; **+** = *Open a file* — a quick-open box that opens
an existing file or creates a new one when the name does not exist),
**Import** (STEP), **Export** (menu of solids; in an assembly it leads with
*Whole assembly*, and a part with several solids adds *Whole part*), **Packages** (the *Packages in this project* dialog: each
pinned package with *From your library* / *Copied into this project's packages/
folder*, **Copy into project** / **Use from library**, the missing-package banner
with **Install from file…**, **Install package…**; a red dot while a pin is
missing), the **Settings** gear (tabs **Appearance / Editor / Sketch /
Timeline / Units / Materials / Packages / Advanced**; **Packages** = **Library
folder** (Browse… in the desktop app), **New packages go to** (*My library* /
*This project*), **Installed in my library** with a bin and **Install
package…**; every tab is a draft until the
dialog's **Save**, Cancel drops it; **Materials** = the user's own materials
kept in the preferences file: list rows name / id / density / unit with pencil
and bin, an **Add material** form with **Name**, **Density** + **Unit**
(g/cm³ / kg/m³ / g/mm³ / lbs/in³) and **Id** auto-slugged from the name until
edited, **Add**; an entry may reuse a built-in id and then overrides it in the
project it is copied into), theme toggle. On narrow windows these collapse
into one **Actions** menu.

**Panel rail** (left edge) — latch buttons: **Code editor** (<kbd>Ctrl</kbd>+<kbd>B</kbd>;
docks left and takes width from the scene) and **Feature tree** (the
History/timeline panel; in an assembly the rail calls it **Parts**).

**Timeline / History panel** (part mode) — one row per feature in file order.
Single click a row: rollback preview to that feature. Double-click a row:
places a breakpoint after it and opens the feature's edit dialog. Right-click
a row: **Rename** (edits `.name('…')`), **Edit feature**, **Breakpoint here**
(a `breakpoint()` after the row, so features you add next land there),
**Remove** (deletes the statement; if later features depend on it, a dialog
lists them and deletes the closure on confirm); a connector row nothing
copies yet also offers **Copy…** (the Copy dialog with that connector); a
part row offers **Set material…** (the **Set material** dialog: a filter box,
**None**, then **Built-in** and **Custom** groups — the project's
`fluidcad.json` entries tagged *in project* plus the user's global materials
from Settings → Materials — current one checked and first in its group,
density at the right, *Loading materials…* until the list arrives and a
**Retry** when it fails, **Apply** / double-click / Enter writes
`.material('id')`, **Manage materials…** bottom-left opens Settings →
Materials; a global material that the project lacks is copied into
`fluidcad.json` before the statement is written). A part row also carries a
**⋮** button at its right edge that opens the same menu under it without
activating the part. A part row whose material id is unknown carries a
warning triangle.
Sketch rows fold their constraints behind an *N constraints* toggle row;
part rows fold *N connectors* (declared connectors only; a Copy row stays
among the features) and *N exposed*. Feature status glyph: check = served from cache,
refresh = recomputed. The panel's **⋯** menu: **Recompute scene** (clears the
cache and rebuilds everything) and **Show execution time**. **Undo / Redo**
sit above it.

**Shapes panel** — one row per solid; eye toggle, **Transparency**, **Export**
(row menu). Clicking a row selects the solid.

**Shape properties** (scale icon, bottom right) — **Part | Solid** tabs;
**Length Unit** / **Mass Unit**; **Material** and **Density** are read-only
rows for a solid inside a part (the part's `.material()`) and in Part mode,
a **Built-in / Custom** dropdown only for a solid outside any part
(transient, never written) with a **Manage materials…** link under it that
opens Settings → Materials;
**Calculate** → **Volume**, **Surface Area**, **Mass**, **Center of Mass**.
Part mode sums the part's final solids. There is no density input.

**Parameters panel** — one control per `param()` (number, slider, text,
select, checkbox, color); **+** adds a parameter through a dialog (writes the
`param()` statement), reset restores defaults. Values edited here are written
back to the source.

**Measure** — no tool to arm: click a face, edge or vertex (ctrl/shift-click
adds up to 8). A status bar shows the result; expand it for the panel: per
entity *Type / Length / Radius / Diameter / Area*, and for pairs *Min dist /
Max dist / Center dist / Axis dist / Parallel dist / Angle*, plus *Total
length / Total area*. Works the same on assembly instances. Unit menu:
document unit / mm / in / *Same as project*.

**Feature toolbar** (part mode), left to right — **Undo** / **Redo**,
**Find** (Quick Find), **Part** (appends `part('Part N', () => {})`), then
**Sketch** (pick a face or plane), **Plane**, **Extrude**, **Revolve**,
**Sweep**, **Loft**, **Shell**; the modify tools **Fillet**, **Chamfer**,
**Draft**; **Wrap**, **Rib**, **Hole**; **Repeat**, **Copy**; **Boolean**
(Fuse / Subtract / Common), **Split**; the **Transform** menu (**Mirror**,
**Translate**, **Rotate**), the **Curves** menu (**Helix**, **Intersect**,
**Project**, **Offset**, **Bridge**, **Composite**), the **Surfaces** menu
(**Thicken**, **Offset**, **Fill**, **Delete face**), the **Sheet Metal**
menu (**Rules**, **Tab**, **Flange**, **Contour Flange**, **Lofted Flange**,
**Bend**, **Jog**, **Hem**, **Cut-out**, **Unbend**, **Rebend**, **Flat
Pattern**); **Color**,
**Connector**, and the **Custom** menu. Extrude, Revolve, Sweep and Loft
open on **Solid** / **Surface** tabs. A menu tool pinned from its cell sits
right after its menu's button. A tool that cannot run now is greyed
(faded), never hidden: no tool disappears because of what the scene
holds. The pick
tools show a small panel with one value (**Radius** / **Distance** /
**Thickness**, defaults 1 / 1 / -2) and take edge or face clicks in the
viewport; right-clicking a pick opens the multi-select menu (tangent chain,
same-type edges, the feature's other buckets such as *Extrude End Edges*,
*Select other*). Every create dialog docks on the right and has **Apply** /
**Cancel**; a translucent ghost previews the result while the dialog is open.
`translate()` and `color()` have no dialog in part mode — they are written in
code (instances in an assembly are moved with the gizmo instead).

Dialog fields:
- **Sketch**: a **Face / Plane** pick slot — the first pick writes the
  `sketch()` statement and enters the sketch. Sketch options: **Section
  view**, **Lock camera**, **Snap to vertices**, **Snap to grid**,
  **Auto-constraints → Infer while drawing** (coincident on snapped vertices,
  horizontal/vertical on near-axis lines; hold <kbd>Ctrl</kbd> to skip one),
  **Show constraints → Dimensional / Positional**. The green **Finish sketch**
  button ends the sketch and offers the follow-up feature (Extrude, …).
- **Extrude**: tabs **Solid / Surface**, then **Add / Remove / New**; the
  **Sketch** slot (a sketch, or a flat face of a solid) with **Pick
  regions** under it; **Direction** **One direction / Symmetric / Two
  directions / Up to face / Up to first face / Up to last face**;
  **Distance** (or **Depth** on Remove; **Through all** on Remove); **Draft
  angle**; **End offset**; **Drill holes** toggle; **Thin walls** toggle
  with thickness; **Scope**. On **Surface** the Add / Remove / New row,
  Scope, Draft angle, Drill holes, Through all and the up-to-face
  directions leave the dialog, Thin walls is greyed out, and the Sketch
  slot gives way to a **Profile** row: a sketch or a curve whole, or edges
  of a body (double-click / right-click grow the edges), with the prompt
  *Pick a sketch, a curve, or edges of a body*. An open sketch under Solid
  shows the message *extrude: the profile is open, so it encloses nothing
  to fill. Close it, turn on Thin walls, or choose Surface to make a
  surface from it.* It opens on Solid; a curve or edges of a body selected
  before clicking Extrude open it on Surface with them in the Profile row (a
  selected face opens on Solid as the profile face). The Profile row holds
  several things together (a sketch, curves, edges): a click adds, a click
  on what it holds or its chip's ✕ takes off, and the statement gets one
  argument each (`extrude(25, s, br).surface()`). Under the row the link
  **Pick sketch edges** / **Done** (hint *Click edges of a sketch*) makes a
  click on a sketch's wire or on an entity's timeline row that one edge
  (chip *Spline · s*, written `s.geometries.sp1`) instead of the whole
  sketch; Revolve's and Sweep's Profile rows have the same link.
- **Revolve**: tabs **Solid / Surface**, then **Add / Remove / New**; the
  **Sketch** slot with **Pick regions** under it; **Axis** slot (a world
  axis clicked in 3D, an `axis()` line or row, a straight edge, a
  connector); **Angle (°)**; **Symmetric**; **Thin walls**; **Scope**. On
  **Surface** the Add / Remove / New row and Scope leave the dialog, Thin
  walls is greyed out, and the Sketch slot gives way to the **Profile** row
  of Extrude's Surface tab; the Axis, Angle and Symmetric stay. An edge
  click goes to whichever of Axis and Profile is armed. An open sketch under
  Solid shows *revolve: the profile is open, so it encloses nothing to fill.
  Close it, turn on Thin walls, or choose Surface to make a surface from
  it.*; a profile crossing the axis *revolve: the profile crosses the axis.
  Keep it on one side; it may touch the axis.* It opens on Solid with the
  Axis armed; a curve, or two or more edges of a body, selected before
  clicking Revolve open it on Surface with them in the Profile row and the
  Axis still armed. One edge selected alone is not taken (it may be the
  axis).
- **Sweep**: tabs **Solid / Surface**, then **Add / Remove / New**; the
  **Sketch** slot with **Pick regions** under it; **Path** (a sketch, a
  helix or any other curve, or picked edges); **Extend** with **Start** /
  **End**; **Thin walls**; **Scope**. On **Surface** the Add / Remove / New
  row and Scope leave the dialog, Thin walls is greyed out, and the Sketch
  slot gives way to the **Profile** row of Extrude's Surface tab (with
  **Pick sketch edges**); the Path and Extend stay. Edge clicks, sketch
  wires and timeline rows go to whichever of Path and Profile is armed. An
  open sketch under Solid shows *sweep: the profile is open, so it encloses
  nothing to fill. Close it, turn on Thin walls, or choose Surface to make a
  surface from it.*; a path with a sharp corner under Surface *sweep: a
  surface cannot be swept around a sharp corner yet. Round the corner in
  the path, or sweep each straight run separately.* It opens on Solid with
  the Path armed. What is selected before clicking Sweep is sorted by
  whether it is closed: a closed curve, or edges of a body closing a loop
  (one round edge alone among them), open it on Surface with them in the
  Profile row and the Path still armed, on a source the profile does not
  hold; a helix, an open curve, one edge or an open chain of edges fill
  the Path as clicks there would. A path selected alone leaves the dialog
  on Solid with the Sketch slot armed; selected with something closed, both
  are filled and the Path, the second slot, stays armed. More than one open
  curve or chain, a fork, a face, a vertex or a sketch take nothing. A
  path that forks
  shows the refusal with its point in the dialog; so does a Rib spine that
  forks.
- **Loft**: tabs **Solid / Surface**, then **Add / Remove / New**;
  **Sketches — in loft order** (reorderable; faces picked in 3D too);
  **Guides — optional, up to 2** (prompt *Pick guide sketches or curves*);
  **Connections**; **Start condition** / **End condition** (None / Normal /
  Tangent) with a magnitude; **Thin walls**; **Scope**. On **Surface** the
  Add / Remove / New row and Scope leave the dialog, Thin walls is greyed
  out, and the list reads **Profiles — in loft order** with the prompt
  *Pick sketches, curves or edges of a body* and the **Pick sketch edges** /
  **Done** link under it; each row is one profile, one argument: a sketch
  or a curve whole, a single sketch edge (chip *Arc · s*), or edges of a
  body, which join the last row while they carry on its chain (*Picked
  edges (4)*) and start the next profile otherwise. While a profile is open
  the Guides and Connections slots are greyed out with *Guides need closed
  profiles: profile 2 is open.* / *Connections need closed profiles: …*
  (their chips kept, not written) and Tangent is disabled (*A tangent
  takeoff needs closed profiles: …*). An open sketch under Solid shows
  *loft: profile 1 is open, so it encloses nothing to fill. Close it, turn
  on Thin walls, or choose Surface to make a surface from it.*; a curve, a
  sketch edge or body edges picked among the profiles under Solid *Profile
  2 is a curve, and a solid fills what its profiles enclose. Take it off,
  or choose Surface.* (a curve the edited statement has is left to the
  engine); a face under
  Surface *Profile 1 is a face, and a surface is made from curves. Take it
  off, or choose Solid.* It opens on Solid; two or more curves or chains of
  edges selected before clicking Loft open it on Surface with each a
  profile in the order selected, two or more faces on Solid; one alone,
  a mix, a vertex or a fork take nothing.
- **Rib**: **Spine sketch**, thickness, parallel / extend / draft, scope.
- **Wrap**: sketch, **Cylindrical face** slot, thickness, Add / Remove / New.
- **Helix**: **From axis** / **From face** source, **Radius**, **Pitch**,
  **Turns**, height, **end radius**, **start offset / end offset**.
- **Intersect** (Curves menu): two rows, **First** and **Second**, each
  taking several picks — a face of a solid as that face, a face of a
  surface as the whole surface, a surface's timeline row. First opens
  armed; its first pick arms Second. Double-click / right-click grow the
  armed row by a face's group. No datum planes (code only).
- **Project** (Curves menu; tip *Project a curve onto faces*): rows
  **Curves** (sketches and curves whole, edges of bodies), **Onto** (faces,
  surfaces whole), **Mode** (**Along direction** / **Normal to surface**),
  **Direction** (shown along a direction only; empty = the curves' plane
  normal; a world axis, an axis, a straight edge, a connector, a plane or a
  planar face; armed by a click on it) and **Keep** (**Nearest** / **All**).
  Curves opens armed; its first pick arms Onto. Not the sketch toolbar's
  **Project**, which lays geometry onto the sketch plane.
- **Offset** (Curves menu; tip *Offset a curve along faces*; dialog title
  **Offset curve**): rows **Edges** (edges of bodies, sketches and curves
  whole), **On faces** (faces, surfaces whole) and **Distance** (a number
  or an expression, never zero; negative = the other side). Edges opens
  armed; its first pick arms On faces, which is never filled from the
  edges. Not Surfaces › **Offset** nor the sketch toolbar's **Offset**.
- **Bridge** (Curves menu; tip *Join two curve ends smoothly*): **From** and
  **To** end rows, each followed by its **Continuity** (**Position** /
  **Tangent** / **Curvature**, default Tangent) and **Magnitude** (default
  1, hidden at Position). Hovering an edge floats its nearer end; a click
  takes it (a sketch's edge as the vertex at that end); a vertex dot takes
  that point, and a corner of a solid or surface or a sketch point locks
  its end's continuity at Position with a hint. From opens armed; its
  first pick arms To.
- **Composite** (Curves menu, last; tip *Join curves and edges into one
  curve*; dialog title **Composite Curve**; timeline row *Composite Curve
  n*): one row, **Pieces**, taking any number of picks in the order the
  curve is walked — an edge of a solid or a surface as that edge, a sketch
  or a curve whole — with the hint *The curve starts at the first piece.*
  under it. No options. Pieces that do not touch are noted (*The pieces
  form N separate curves.*), not refused; pieces that fork are refused
  with the point. An edit opens on one chip per piece as written, each
  with its ✕; a piece taken out and picked again goes back at the end as
  it was written.
- **Thicken** (Surfaces menu, first; tip *Give a surface a thickness: make
  a solid of it*; dialog title **Thicken**, edit title **Edit thicken**;
  timeline row *Thicken n*): **Add / Remove / New** tabs; **Surfaces**
  (several picks: a face of a surface or a surface's timeline row takes the
  whole surface, a face of a solid that face; double-click / right-click
  grow the faces of a solid; prompt *Pick surfaces, or faces of a solid*);
  **Thickness** (a number or an expression, never zero, hint *A negative
  thickness goes to the other side.*); **Symmetric** toggle; **Scope**
  (hidden on New). Opens on Add with Surfaces armed; surfaces or faces
  selected before clicking Thicken fill the row, all or none. The preview
  is the solid in the add or remove colour; a refusal (a thickness past the
  surface's tightest bend, a closed surface) shows in place of it. An edit
  opens on one chip per surface as written. On the Surface tab of Extrude,
  Revolve, Sweep and Loft, the greyed Thin walls toggle's tooltip reads *A
  surface has no walls — thicken it afterwards with Surfaces › Thicken*.
- **Offset** (Surfaces menu, second; tip *Offset faces into a new surface*;
  dialog title **Offset surface**, edit title **Edit offset surface**;
  timeline row *Offset Surface n*): **Faces** (several picks: a face of a
  surface or a surface's timeline row takes the whole surface, a face of a
  solid that face; double-click / right-click grow the faces of a solid;
  prompt *Pick faces of a solid, or surfaces*); **Distance** (a number or
  an expression; zero is taken and copies the faces; hint *A negative
  distance goes to the other side; zero copies the faces.*). No operation,
  no scope. Opens with Faces armed; faces or surfaces selected before
  clicking Offset fill the row, all or none. The preview is the surface in
  green; a refusal (a distance past the faces' tightest bend, an offset the
  kernel could not make) shows in place of it. An edit opens on one chip
  per face argument as written, or *Current: last selection* for a
  statement that names none (it offsets the `select(…)` before it). There
  is no toolbar Offset button any more: the old face-outline tool is gone.
- **Fill** (Surfaces menu, third; tip *Fill a closed loop of edges with a
  surface*; dialog title **Fill**, edit title **Edit fill**; timeline row
  *Fill n*): **Boundary** (several picks, side by side: an edge of a solid
  or a surface as that edge, a line / arc / circle / ellipse / spline of a
  sketch as that one curve (chip *Line · Sketch*, written
  `s.geometries.l1`), a curve object whole; a side of a rect or another
  one-statement shape takes its sketch, and so does a sketch's timeline
  row; double-click a surface's rim edge for its loop or a sketch line for
  its chain, right-click an edge of a body for loops and tangent chains;
  prompt *Pick the edges and curves that form one closed loop*); **Continuity** tabs
  **Position** (default) / **Tangent** / **Curvature**; **Adjacent faces**
  (optional, single faces only, a surface's too; hidden on Position; hint
  *Empty: the faces along a surface's rim*); **Guides** (optional: what
  Boundary takes, and vertices). No operation, no scope. Opens with
  Boundary armed and stays there: click Adjacent faces or Guides to arm
  them. Edges selected before clicking Fill go into Boundary, all or none.
  The preview is the surface in green; while the loop is open it is a
  stand-in closed by straight sides, with the open ends in an orange line
  under the statement preview, and Apply repeats that message instead of
  writing; a single straight edge shows the message alone, in red. Warnings (an edge of a solid matched by
  position only, a continuity not reached) show in an orange box under the
  statement preview and do not stop Apply; the applied row carries a
  warning mark. An edit opens Boundary and Adjacent faces on *Current: …*
  chips and Guides on one chip per guide as written; with a guide written
  as a point the edit shows no preview.
- **Plane**: type **Offset / Mid plane / From edge**, **Base** slot (a face,
  an origin plane quad in the viewport, or a plane row in the timeline),
  **Distance**, edge position 0–1, per-axis rotation.
- **Axis** slots (revolve, repeat, copy, rotate): an axis or edge picked in 3D,
  or the X / Y / Z quick buttons; `axis()` statements with transform options are code-only.
- **Mirror** (3D): tabs Add / Remove / New; **Solids** slot; **Plane** slot.
- **Copy / Repeat**: kind (linear / circular / mirror), **Axis** slots,
  count, offset / length / angle, centered, skip. Copy's **Type** is
  **Linear / Circular / Along a repeat**; its targets slot is **Solids &
  connectors** (connector triads and rows too), and **Along a repeat**
  (offered while every target is a connector) swaps the axis, count,
  spacing and skip fields for a **Pattern** slot (a repeat row, or a
  feature it repeated). Repeat refuses connectors and points to Copy.
- **Rotate**: tabs **Move** (turn in place) / **Copy** (keep originals, add
  turned copies); **Solids** slot; **Axis** slot; **Angle**.
- **Split** (toolbar button beside Boolean, tip *Split solids and
  surfaces*, Quick Find also by *trim*, *cut surface*, *split surface*; no
  Surfaces menu cell — surfaces are trimmed here with Keep Front / Back;
  dialog title **Split**, edit title **Edit split**; timeline row *Split n*): **Cut** row (prompt *Pick a plane, a
  sketch line, a surface or a curve*: an origin plane quad, a `plane()` quad
  or row, a sketch line / arc / circle / ellipse / spline by its wire or row
  (chip *Sketch line — line n*), a face of a surface or a surface's row
  (the whole surface), a curve's edge or row (the whole curve), faces of a
  solid or edges of a body one by one — one kind at a time, a pick of
  another kind replaces it; the origin planes show while it is armed);
  **Targets** row (solids and surfaces whole, numbered; empty = all solids
  in scope, prompt *All solids — or pick the solids and surfaces to split*);
  **Keep** dropdown last (**Both sides / Front side / Back side**). No offset
  field — offset the plane itself. Opens with Cut armed; a timeline row the
  armed row cannot take lands in the other one. A selection made before it
  opens fills Targets, a clicked plane fills Cut. The preview draws the cut
  (a curve as a line) and the pieces: removed ones red, a surface's kept
  ones green. *split: the cut does not divide any of the targets.* shows in
  the orange warnings box; a refusal (a surface or a curve given a solid)
  in red, and Apply repeats it instead of writing. An edit opens Cut on a
  *Current: …* chip whatever the cut is.
- **Boolean**: **Fuse / Subtract / Common**, **Target** and **Tool** solids.
- **Connector**: **Source** slot (hover faces/edges to see anchor candidates
  — face centre, edge centre / start / end — as a translucent frame; click to
  take one), **Name**, frame-local **Offset** x/y/z, and a rotation stepper
  (90° about the frame's own Z per click).

**Sketch toolbar** (while a sketch is open) — **Line**, **Polyline**,
**Bezier**, **Circle**, **Polygon** (menu: *Circumscribed* / *Inscribed*),
**Rectangle** (menu: *Rounded*, *Centered*), **3-Point Arc**, **Center Arc**,
**Slot**, **Text**, **Fillet**, **Offset**, **Project**, **Copy**, **Rotate**,
and a **Guide** latch (geometry drawn while it is on gets `.guide()`).
Every tool's anchor point shows an **X / Y** coordinate pill: type a value,
<kbd>Tab</kbd> between fields, expressions and `param()` names allowed;
double-click a point to reposition it. <kbd>Esc</kbd> leaves the tool.
Dragging unconstrained geometry re-solves live.

**Constraint toolbar** (appears under the sketch toolbar once you select
sketch entities) — **Coincident**, **Horizontal**, **Vertical**, **Parallel**,
**Perpendicular**, **Tangent**, **Equal**, **Concentric**, **Collinear**,
**Midpoint**, **Symmetric**, **Fix**, **Dimension**, **Angle**. Buttons enable
according to what is selected (e.g. Equal needs two or more lines or two or
more circles/arcs). Dimension labels: double-click to edit the value in
place.

**Sketch colours** — green = fully constrained, default = free (draggable),
red = conflicting. The status readout gives the remaining DOF and names
redundant/conflicting statements.

**Assembly toolbar** (in a `.assembly.js` file) — **Insert** (a two-step
wizard: a grid of every part / sub-assembly in the project with thumbnails,
click a tile to queue an instance, then one parameter page per queued
instance that declares `param()`s; *Insert N* commits them all), the mates
**Fastened**, **Revolute**, **Slider**, **Cylindrical**, **Planar**,
**Tangent**, then **Replicate** and **Connector** (an assembly-level
`connector('name', [x, y, z])` frame), and last **Custom** (tooltip *Custom
parts and assemblies*: the generated parts and assemblies, `definePart` /
`defineAssembly`, under **This project** and each package's name and version,
with the pin; the Insert dialog shows them as tiles marked *generated part* /
*generated assembly*). A generated definition opens the custom-feature dialog
over its values only (no picks, tabs or Preview toggle), with **Apply** /
**Cancel**: the viewport shows the real result while it is open,
*Updating…* in the title row while a build is slow, the note *The model
changed, so the preview was rebuilt.* after the file changed under it, and
the Parts / Connectors / Joints panels read-only. **Edit parameters…** on a
generated occurrence's header (or a generated part's row) opens it titled
*Edit* followed by the occurrence's name; rows under a generated occurrence offer **Show in source**
only, and its joints **Show in source** and **Animate…**. Instances are moved
with the transform gizmo (drag arrows / rings); the pose is written back as
`.translate()` / `.rotate()` on the `insert()` statement.

**Mate dialog** — **Type** dropdown, two connector pick slots (click connector
gizmos in the viewport; all part connectors are shown while picking; the
pen button on a chip edits that connector's name/offset/rotation), **Flip**,
**Rotate** (degrees about the joint Z), **Offset** (x/y/z in the driving
connector's frame; slider / cylindrical / planar accept Z only) and
**Limits** (slider: travel in document units; revolute: degrees). The mate
is solved live as a preview while the dialog is open.

**Assembly rail** — **Parts** (one row per instance; eye toggle; menu: Show
in source, Toggle grounded, Rename, Delete; sub-assemblies group under a
header), **Connectors** (assembly-level connectors; a copied one heads a
family — count, chevron, `instance(k)` rows; menu: Show in source,
Copy… / Edit copy…, Delete; on a copy: Show in source, Edit copy…, Remove
copies), **Joints** (one row per
`mate()`; a joint with a `.name()` — a generator's `g.mate(…).name('Left
door')` too — reads by its name with its type beside it in smaller text, an
unnamed one by its type; click highlights both connectors; right-click a
revolute/slider row → **Animate…**).

**Animate bar** — bottom-centre chips: **Start**, **End**, **Steps**,
**Playback** (*Single / Loop / Reciprocate*), then **Play / Pause**, **Stop**
(returns the part to where it was), **Close**. Defaults: revolute 0° → 360°,
slider current → +10 units; authored `.limits()` seed Start/End.

**Viewport chrome** — grid toggle, perspective / orthographic, fit to view,
unit chip (bottom right), scale bar. Breakpoint indicator shows while a
`breakpoint()` is active.

**Editors** — the in-page code editor (Monaco, engine-typed completion).
Any other editor works beside `fluidcad serve`; the model rebuilds on save.

## API facts worth getting right

- File kinds: `.part.js` (parts), `.assembly.js` (assemblies), `.fluid.js`
  (legacy, still opens). `part()` is optional in a `.part.js` file — a file
  with bare statements renders — but only an exported `part()` definition can
  be inserted into an assembly.
- `part(name, () => {...})` returns a lazy definition; `param()` inside it is
  the part's parameter interface (`insert(def, { Length: 380 })`);
  `connector('name', geometry, { xDirection? })` registers a mate frame (only
  directly in the part body); `expose('name', sceneObject)` publishes geometry
  read back as `def.features.name` (source) / `instance.features.name`
  (bound to an instance). `.rotate('z', 90)` / `.offset(x, y, z)` chain on a
  connector.
- Assembly: `insert(def, overrides?)` returns an `Instance` (part) or
  `Occurrence` (sub-assembly); chain `.translate(x, y, z)`, `.rotate(axis, deg)`,
  `.grounded()`, `.name('…')`. `mate(type, a, b)` with type one of
  `fastened`, `revolute`, `slider`, `cylindrical`, `planar`, `tangent`; sides
  are `instance.connectors.name` (tangent: `instance.features.name`); chain
  `.flip()`, `.rotate(deg)`, `.offset(x, y, z)` (Z only for slider /
  cylindrical / planar), `.limits(min, max)` (slider / revolute),
  `.noPropagate()` (tangent). `assembly(name, () => {...})` defines a
  sub-assembly whose return value is `occurrence.parts`. `replicate(seed,
  targets, rows)` copies a mated instance onto new targets. Assembly-level
  `connector('name', [x, y, z])` is a free frame. Units: assembly lengths are the project
  unit; parts are scaled in; overrides are in the part's unit.
- Generated definitions (`fluidcad/sdk`): `definePart(FeatureClass, meta)`,
  exported from a `*.part.js` (the feature's typed-in values are its interface;
  picked values must be optional and are left out; each frame a feature
  declares, `Feature.with(params, { frames })` + `this.setFrames({ … })`,
  becomes a connector), and `defineAssembly(GeneratorClass, meta)`, exported
  from a `*.assembly.js` (`Generator.with(values)`, `static id`, `layout(g)`
  with `g.part()` / `g.mate()` / `g.relation()`, `static build(type, inputs,
  ctx)` with `ctx.detail` `'preview' | 'full'`). Meta: `label` (required),
  `description`, `icon`, `layout`, `width`, `aside`, `name`. Inserted with
  values by id, never by label: `insert(gearPart, { teeth: 30 })`.
- Sketches: every sketch is solved; geometry statements are guesses,
  constraints pin them. Datums `origin()`, `xAxis()`, `yAxis()` from
  `fluidcad/core`. Constraints from `fluidcad/constraints`: `coincident,
  horizontal, vertical, parallel, perpendicular, tangent, equal, concentric,
  collinear, midpoint, symmetric, fix, distance, angle, radius, diameter`.
  `text()` glyphs cannot be constraint targets — only the text's anchor
  (`t.anchor()`), and only when the text does not follow a path.
- Fusion scope on extrude / revolve / sweep / loft / rib / wrap: `.add()`
  (default), `.new()`, `.remove()`, `.scope(...solids)`; `cut()` is
  `extrude().remove()`. `.thin(d)` / `.thin(d1, d2)` on extrude, revolve,
  sweep, loft.
