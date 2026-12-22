---
name: fluidcad-assembly
description: "Building multi-part models in FluidCAD: assemblies, part files, inserting and mating parts, connectors, exposed geometry, part parameters, sub-assemblies, replicated instances, STEP parts, project units, and assembly export. Use this skill whenever the user wants an assembly, a mechanism, a hinge, a slider, several parts that fit or move together, a `.assembly.js` or `.part.js` file, `insert()`, `mate()`, `connector()`, `expose()`, `replicate()`, instances, or asks to split a model into parts. Trigger it alongside the FluidCAD skill any time the FluidCAD MCP tools (`mcp__FluidCAD__*`) are available and more than one part is involved."
---

Provenance: maintained in the FluidCAD repo (`https://github.com/Fluid-CAD/FluidCAD`), under `mcp/skills/`. The installed local skill files are the runtime source of truth.

# Assemblies in FluidCAD

This skill layers on top of the **fluidcad** skill. That one owns the loop: read the docs, plan in generic CAD terms, build in increments, check `render.state` and `objectErrors`, resolve filters before writing them, screenshot when a feature earns it, roll back to debug, and report only what was checked. Follow it for every part. This skill covers only what is specific to models made of several parts: when to split, how a part publishes its interface, how an assembly places and joins instances, and how to verify the result.

The governing principle: **a part is verified alone before it is inserted, and mates are added one at a time.** An assembly is where three parts' mistakes meet; keep the mistakes out of it.

## 1. When to split a model into parts

Split when the pieces are **separate physical components**: things fabricated separately, bought (a bolt, a bearing, a rail), moving relative to each other (a lever on a pin, a carriage on a rail), or reused with different parameters (four standoffs of two heights). Features of one machined or printed body (holes, ribs, fillets) are never parts.

Two rules from the API decide the mechanics:

- Inside a `part()`, shapes auto-fuse with each other and never with anything outside it. Two solids that touch but must stay separate go in two parts. Inside one part, `.new()` keeps a feature as a separate body.
- Every `part()` is **exported** (`export const x = part("X", () => { … })` at the top level of its file, never inside another `part()` or `assembly()` body) and its **name is unique within the file**; a part breaking either is a build error (`part-rules` on a write). Only an exported part can be inserted. A standalone model needs no `part()` at all.

Convention: one part per `.part.js` file, named after the thing it is (`bracket.part.js` exports `bracket`); one `.assembly.js` file per mechanism. Several components in one file each get their own `part()`, but that file cannot be inserted piecemeal with the same clarity, so prefer one file each.

**A bought or standard component may already exist as a package.** Before modeling a gear, a fastener, a bearing, a standoff or a profile, call `list_packages` (what the project uses and the user's library holds) and `search_hub` (the FluidCAD hub). `get_hub_package` returns each part's `usage` and parameters and each generated part's values and connectors, and `read_package_file` reads its doc pages. `install_package` adds the package to the project; its code runs in FluidCAD with the user's permissions, so install only what the assembly needs, name the package and its publisher to the user, and do not retry an install they declined. A package's part is imported by the package's name and placed with `insert()`, like a part of the project; it is read-only and builds in the package's own unit. When nothing fits, model the part and say so.

## 2. Files and units

| suffix | scene | contents |
|--------|-------|----------|
| `.part.js` | part | modelling statements, or `export const x = part("X", () => { … })` (a part is always exported) |
| `.assembly.js` | assembly | `export const x = assembly("x", () => { insert(); mate(); … })` |
| `.fluid.js` | part | legacy suffix, same as `.part.js` |
| `.params.js` | never rendered | `export const wall = param("Wall thickness", 3)` — project parameters every part and assembly imports |

Units belong to parts:

- A part's numbers are in its file's unit: `unit('in')` directly after the imports, else the `"unit"` in the nearest `fluidcad.json`, else `mm`.
- An assembly never calls `unit()` (the write guard refuses it, code `unit-statement`). Every length the assembly file owns, `.translate()`, mate `.offset()` and `.limits()`, is in the **project unit**.
- Inserted parts are scaled from their file's unit into the project unit automatically, connectors included. An inch part in a mm project comes out at 25.4 times its inch numbers with nothing to write.
- `insert(def, { Length: 10 })` overrides are read in the **part's** unit, whatever the assembly's. The `inch()` / `mm()` helpers do not help here; they convert into the calling file's unit, which is the assembly's.

Before trusting any number, read `unit` from `get_scene_summary` for the file that is open.

## 3. Part-local origin conventions

The part's origin is its mating interface. A dimension measured from that interface then appears in the code verbatim, and the connector at the origin needs no offset.

- **A plate or base**: bottom (mounting) face on `z = 0`, outline centered on the origin when the part is symmetric, otherwise a datum corner at the origin.
- **A pin, shaft, standoff, bolt**: axis on Z, the seating face (head underside, foot) on `z = 0`.
- **A lever, link, bracket**: the pivot bore axis on Z through the origin; the arm extends along +X.
- **A carriage or slider**: the sliding face on `z = 0`, travel along X.
- **A symmetric part**: the symmetry plane through the origin, so mirrored features are free and the connector on the symmetry plane is at `x = 0`.

State the convention in one line before writing the part, exactly as the core skill asks for a single part. The assembly's starting poses (`.translate()`) become readable when every part's origin is where it mates.

**Every part gets its own colour**, written as the last statement of its body (`color("steelblue")` with no selection paints the whole part; a multi-body part such as a bearing colours each body: `color("silver", outer)`, `color("dimgray", balls)`). Instances inherit it, so the assembly screenshot names the parts by colour and a section shows where one part ends and the next begins. Grey-on-grey is how an overlap between a screw and a bearing goes unnoticed. Palette and rules in the core skill ("Colour every body that meets another body"): housings and big parts cool and light, fasteners, pins and balls warm, no two mating parts alike.

## 4. A part's interface: `param()`, `connector()`, `expose()`

| statement | direction | read back as |
|-----------|-----------|--------------|
| `param("Label", default, type?, opts?)` | values in | `insert(def, { Label: value })` |
| `connector("name", geometry)` | mate frames out | `instance.connectors.name` for `mate()` |
| `expose("name", sceneObject)` | geometry out | `def.features.name` (another part builds on it), `instance.features.name` (a tangent mate touches it) |

Rules that trip up every first attempt:

- `param()` is only valid inside a `part()` or `assembly()` body, or exported from the top level of a `*.params.js` file; at the top level of a model file it throws. Declare parameters at the top of the body, before the geometry that uses them.
- **A dimension two parts must agree on is a project parameter, not an override.** The bore of the housing and the shaft diameter, the wall thickness of both halves, the bolt size of a flange and its mate: `export const x = param("Label", value)` in `project.params.js`, then `import { x } from "./project.params.js"` in each part. Never copy the number into the second file, and never push it through `insert(def, { Label })` — an override naming a project parameter is warned about, not applied. `list_global_params` / the `globalParams` block of `get_scene_summary` tell what exists; a `*.params.js` write re-renders the open model (the file itself is never the model).
- **A named value set is a `configurations()` row, not a copy.** "A compact and a wide version", "M6 and M8 variants": `configurations({ Compact: { Width: 500 }, Wide: { Width: 1200 } })` as the **first statement of the body**, before its `param()` calls; a row lists only the labels it changes. Insert a row by name, `insert(def, 'Wide')` (or `insert(def, 'Wide', { Height: 20 })` to override on top), never by copying its numbers into `insert(def, { Width: 1200 })`. To show a row of the open model use `select_configuration`; `export` and `screenshot` take `configuration` for one call without switching. `get_scene_summary().configurations` lists the rows.
- `connector()` and `expose()` are declared **directly in the part body**, not in a nested callback; names are unique within a part.
- A connector's source must resolve to **exactly one** face, edge or vertex, or be a plane; a raw point is refused inside a part. `resolve_selection` the expression at the part's scope and confirm `count` is 1 before writing it.
- A face connector sits at the face center with Z along the outward normal; a circular edge gives center plus axis; a straight edge gives midpoint plus tangent. `.offset(x, y, z)` and `.rotate(axis, deg)` move it in its own axes, in call order.
- Face frames point Z **out of the solid**, and a mate places the second Z against the first by default, so connectors on the touching faces of two parts put the parts on each other with no options.
- A sketch a feature used is only hidden, never consumed, so it can still be passed to `expose()`.
- **A hole pattern gets one connector and a `copy()`**, not one connector per hole. Declare it on the first hole, then copy it in the same part body: `copy(holes, bolt)` follows the `repeat()` that made the holes, so every copy stays on its hole when the repeat's count, spacing or axis changes (partial arcs included); `copy("linear" | "circular", axis, options, bolt)` patterns it on its own. `repeat()` refuses connectors.
- **A part whose file the project does not own** (a package's part, a generated part) gets a connector from the assembly that inserts it: `connector(definition, 'name', () => select(face()…).center())` at the assembly file's top level, before the part's first `insert()`. The callback runs at the end of the part's own body, per variant, in the part's unit, and is handed the part (`part => part.features.bore.center()` reads an exposure the part publishes, the better source when it has one). Every instance then has `instance.connectors.name`. A part of the project declares its connectors in its own file; `read_doc api/connector`.
- **`.implicit()` on a connector** is the editor's mark for one its mate dialog made from a picked face or edge; the editor deletes it with the last mate that reads it. Never add it to a connector you write, and leave it on the ones you find.
- Copy k of `bolt` is `bolt.instance(k)` in the part file and `instance.connectors.bolt.instance(k)` in an assembly, a mate side and replicate cell like any connector. Slots number like `repeat().instance(k)`: a linear grid with the first axis varying slowest and the original in its own cell, a circular copy by steps from 0, the follow form by the repeat's own slots. `bolt.instance(<original's slot>)` is `bolt`.
- A copy is the seed's frame moved rigidly, never re-derived from geometry: a linear or circular copy sits on a hole only while its pattern matches the holes', and a circular copy steps `angle / count` where `repeat()` steps a partial arc `angle / (count - 1)`. Follow the repeat when the connector belongs on repeated geometry.
- Copies are read-only (`.offset()` / `.rotate()` on one throws; edit the seed or the copy statement). One copy statement per connector, no copy of a copy (a grid is one two-axis linear copy), explicit targets only, and no `centered` on a circular copy of a connector. Changing a later grid axis's count, or a `centered` count, renumbers the slots and moves whatever is mated to them. Check the copies with `get_scene_summary`: each is a `connector` object named `bolt.instance(k)` carrying its frame.

A standoff with its mating interface at the origin:

```fluid.js
import { part, param, sketch, circle, extrude, chamfer, color, connector, expose } from "fluidcad/core";
import { face } from "fluidcad/filters";

// Threaded standoff: hex bodies are a later refinement, the interface is
// what matters here. Foot on z = 0, axis on Z.
export const standoff = part("Standoff", () => {
  const height = param("Height", 12, "number", { min: 4, max: 60, step: 1 });
  const bodyDia = 6;
  const boreDia = 3.4; // ASSUMPTION: M3 clearance, no thread modeled

  sketch("xy", () => {
    circle([0, 0], bodyDia);
    circle([0, 0], boreDia);
  });
  const body = extrude(height);
  chamfer(0.5, body.endEdges());
  color("goldenrod"); // whole part: distinct from the plate it sits on

  // Mating interface. startFaces() is the foot: Z points down, out of the
  // solid, so it lands face-to-face on an upward-facing plate connector.
  connector("foot", body.startFaces());
  connector("top", body.endFaces());
  // The bore, for a tangent mate or for another part to cut against.
  expose("bore", body.sideFaces(face().cylinder(boreDia)));
});
```

On the plate side, one connector is the top-face frame moved along its own X and Y to the first hole's center (the offsets read like the hole sketch coordinates), and a linear copy with the holes' pitch puts a copy on each of the others:

```js
// plate.part.js, inside part("Base plate", () => { … })
connector("top", select(face().planar().onPlane("xy", plateT)));
const hole = connector("hole", select(face().planar().onPlane("xy", plateT))).offset(-30, -17.5, 0);
// hole.instance(1) (-30, 17.5), hole.instance(2) (30, -17.5), hole.instance(3) (30, 17.5)
copy("linear", ["x", "y"], { count: [2, 2], offset: [60, 35] }, hole);
```

When the holes come from a `repeat()` (`const holes = repeat(...)` of the hole's `cut()`), anchor the connector on the hole itself and follow the repeat instead: `const bolt = connector("bolt", hole.startEdges()); copy(holes, bolt);`.

## 5. STEP parts via `load()`

A bought part with a STEP file becomes a part like any other:

1. Open (or create) the `.part.js` file the part will live in, so it is the current file, then `import_step` with the STEP's absolute path. The import is cached as `imports/<name>.brep` and a top-level `load('<name>');` statement is appended to the current file. The reply reports `solidCount`, `contents` (the file's solids, surfaces and curves) and `sourceUnits`; the `load()` line and its render follow the reply, so `wait_for_idle` before `list_shapes`.
2. Move that statement inside an exported `part()`, with the `load` import kept, and chain `.translate()` / `.rotate()` on the loaded object until its mating interface sits at the part origin (section 3). `load()` needs no unit: the cache is in mm and is scaled into the file's unit. `load("name", { unit: 'in' })` is an assertion for assets with untrustworthy metadata only. A part of an installed package loads the package's own `imports/` (pack ships what its parts load), never the project's; `load(name, { from: 'project' })` reads the project's, for a name the project passes in.
3. Declare connectors from its geometry with filters restricted to it: `connector("mount", select(face().planar().onPlane("xy", 0).from(rail)))`, after `resolve_selection` confirms exactly one match. Imported solids often have many small faces; add `.cylinder(d)`, `.circle(d)` or `.above()` / `.below()` predicates until the count is 1.
4. Verify the part alone (section 7) before inserting it.

## 6. Check the interfaces against each other before building

The core skill checks each part's spec against itself. An assembly adds the conflicts between parts, and they are the ones that survive into a "finished" model because each part is right on its own. Before the first part file, write the stack for every interface, one line each:

- **A hole pattern shared by two parts** (cap bolts through a cap into a base): the axis must be clear in both parts along its whole length. Compare the axis position with every bore, pocket and outside face it passes in each part. A bolt pattern at `x = ±22` cannot pass a 47 mm bore in either half.
- **A fastener axis against every part it crosses**, not only the two it joins. A bolt in the housing mid-plane crosses whatever else sits on that plane: a bearing 14 wide centred on `y = 0` is in the path of a bolt at `y = 0`.
- **A fastener chain across the stack**: head seat, counterbore depth, each part thickness, thread engagement, hole depth. Screw length is fixed by the spec; the sum must leave clearance at the tip and full head seating at the top.
- **A part in another part's envelope**: bearing OD against the bore, bearing width against the housing width, shaft diameter against the inner ring, ball diameter against the space between the rings (a 7.9 ball between rings 5.5 apart is a spec conflict, not an assumption; model the raceway grooves that make it fit, or ask).
- **A mounting hole against the body over it**: the slot outline and the tool that drives the bolt must be clear above the base, so the body standing on the base ends inboard of the slots.

Every line that does not add up is a spec conflict under the core skill's rule: ask when a user is present; unattended, fix it in the direction that keeps the function, comment it `// DEVIATION:` in the part it changes, and lead the report with it. This list is written once, before any part; it also fixes the part origins and the connector positions, so it is not extra work.

## 7. Build order

1. **Every part first, each verified alone.** Open its file, build it under the core skill's loop, `measure` the interface dimensions (hole pitch, bore diameter, the height a connector sits at), `resolve_selection` each connector's source expression and confirm one match, give it its colour. A multi-body part runs `interfere` alone: every `intraPart` volume is either the modelled fit you intended (and commented) or a defect. A part with `objectErrors` or an unexplained overlap is not inserted.
2. **Create the assembly file** with one exported `assembly()` and the imports of the parts it uses. A bare `assembly()` that nothing exports renders blank.
3. **Insert every instance with a rough starting pose.** `insert(def)` or `insert(def, { Label: value })`, chained `.translate()` and `.name()`. Put each instance near where it will end up and not overlapping another; mates move it from there. Screenshot: every instance should be visible and identifiable.
4. **Ground exactly one instance per mechanism** with `.grounded()`. Everything else is solved against it.
5. **Mate one at a time, screenshot after each.** Write one `mate()`, check `render.state`, take a `screenshot` (with `focus` on the two instances when the scene is busy), then a `section` through the mate axis, square on, with the same `focus`: the two colours must touch along the mating faces and nowhere overlap. Only when the pair sits right, write the next. Three mates written blind are three unknowns.
6. **Replicate, then verify the replicas.** `replicate(seed, targets, rows)` after the seed's mates are right; only mates written before the statement replicate.
7. **Close out** with the verification in section 9 and the core skill's report.

## 8. `insert()`, `mate()`, `replicate()`

- **`insert()`** returns an `Instance` (part) or `Occurrence` (sub-assembly). Chain `.translate(x, y, z)`, `.rotate(axis, deg)`, `.grounded()`, `.name("…")`, `.transparent(v)` in any order. `.transparent(v)` (0 opaque … 1 fully transparent) is display only: use it to see parts inside a housing in screenshots; it changes no pose or mate. The first insert of a variant builds it; repeats with equal overrides share the build.
- **`mate(type, a, b)`**: `fastened`, `revolute` (rotation about Z), `slider` (travel along Z), `cylindrical`, `planar` on connectors; `tangent` on exposures (`instance.features.name`). The two kinds are not interchangeable. The **first side drives**: options are read in its frame, and the second connector is placed face-to-face on it (origins coincide, second Z against the first).
- Options: `.flip()` when the parts should stack the other way; `.rotate(deg)` to spin the second frame about the shared Z; `.offset(x, y, z)` in the driver's frame (fastened and revolute any axis; slider, cylindrical and planar Z only); `.limits(min, max)` on revolute (degrees) and slider (project units); `.noPropagate()` on tangent.
- **`replicate(seed, targets, rows)`** copies a mated instance onto new targets: `targets` are the seed's outer mate sides that vary (connectors on other bodies), `rows` one array per replica. Replicas are never grounded, start at the seed's pose, and are named `<seed> (2)`, `(3)`. It is "copy with mates", not a geometric pattern: `repeat()` stays inside parts, and at an assembly's top level `copy()` copies only the assembly's own connectors (`copy("linear", "x", { count: 4, offset: 50 }, bay)` makes `bay.instance(1)` … `bay.instance(3)`, about a world axis or another assembly connector). Rows are explicit: nothing follows the part's pattern, so a count change in the part means editing the rows.
- **Generated definitions** (a package's `definePart` gear, a `defineAssembly` wardrobe) are inserted with their values **by id**, never by label: `insert(gearPart, { teeth: 18 })`, `insert(wardrobe, { drawers: 3 })`; a generated part's connectors are its feature's frames (`pinion.connectors.axis`), a generated assembly's reach through `occurrence.parts`. They take no configuration name; an unknown id or a refused value is a build error on the insert's row. The parts and joints a generator makes are read-only (change the insert's values); `read_doc api/define-part` / `api/define-assembly`, and the **fluidcad-custom-features** skill to write one.
- **Sub-assemblies**: an `assembly()` definition can be inserted; its callback's return value is `occurrence.parts` for deep references (`swing.parts.arm.connectors.pivot`). `.grounded()` inside a body anchors within that body's frame; the parent decides whether the occurrence is grounded. Assembly connectors (`connector("name", [x, y, z])`) and their copies are root-scope only: declare and copy them in the file that inserts the sub-assembly.

A motor-mount plate with four standoffs, one mate and one replicate:

```js
import { assembly, insert, mate, replicate } from "fluidcad/core";
import { plate } from "./plate.part.js";
import { standoff } from "./standoff.part.js";

export const motorMount = assembly("motor-mount", () => {
  const base = insert(plate).grounded();

  // Seed: one standoff on the first hole, started near where the mate puts it.
  const first = insert(standoff, { Height: 10 }).translate(-30, -17.5, 10).name("Standoff 1");
  mate("fastened", base.connectors.hole, first.connectors.foot);

  // Three more, one per copy of the plate's hole connector.
  replicate(first, [base.connectors.hole], [
    [base.connectors.hole.instance(1)],
    [base.connectors.hole.instance(2)],
    [base.connectors.hole.instance(3)],
  ]);
});
```

## 9. Verifying an assembly

Two facts shape every check:

- **The engine solves the mates, and every inspection tool reads that solve.** It runs the viewer's own solver once per render, starting each instance at its `insert().translate()/.rotate()` pose: the **rest configuration**, the layout the viewport shows when the file opens. `get_scene_summary` reports it (`instancePoses.source: "solved"`, each `instances[].pose`, and `solve: { status, dof }`), and `measure`, `interfere`, `resolve_selection` and `export` place every instance there. Instances of one part share a `shapeId`; the `instanceId` (from `get_scene_summary`) is what tells them apart.
- **Screenshots show the viewport.** That is the same layout, unless the user has moved something since: a part dragged along a free joint, or a mate the Animate bar drives, moves only in their viewer. No tool reports that position; with `solve.dof` above 0, say which position your numbers are for.

So:

- **Verify part dimensions in the part file**, not through the assembly.
- **Validate the prototypes.** `validate` in the assembly file checks each inserted part's prototype once and lists the `instanceIds` that show it, so one finding covers every instance of that part. Fix a finding in the part file, then re-check the assembly. Scope with `instanceId` when only one part is in question.
- **Verify a mate numerically, then visually.** After each mate write, `get_scene_summary`: `solve.status` is `okay`, the mate's `status` is `satisfied`, and the instance's `pose` is where the mate should put it (its `statementPose`, when present, is where the `insert()` left it). Then `measure` between two faces on different instances (each with its `instanceId`) reports the assembled distance, and `resolve_selection` with `{ instanceId }` scope finds faces on that instance alone. A screenshot and a section confirm it reads right. Keep the starting pose near the mated one all the same: the solve starts from it, and it decides where a joint with free motion comes to rest.
- **Check the interface fits**: `measure` a standoff's bore face against the plate's hole face (both with instance ids) for concentricity; the `foot` face against the plate top face for a zero gap.
- **Count instances** with `get_scene_summary`: one entry per inserted instance and replica, named as expected.
- **Read the joints back** from `get_scene_summary`'s `mates` and `relations` after every mate write: each mate's `type`, `name`, sides `a` / `b` (`instance` + `connector`, an `assembly-connector`, or a tangent mate's two `exposure`s) and `options` (`flip`, `rotate`, `offset`, `limits`: degrees on a revolute, the document unit on a slider), each relation's `type`, `ratio`, `reverse` and the two mates. It proves the statement is the joint you meant: the right connectors on the right instances, the flip, the limits. Each entry also carries how the solve left it, which proves the joint closes: a mate's `status` is `satisfied`, `failed` (with `gap`, `gapAxis` and `tiltDeg`: the misclosure, to chase back to the connector that is off) or `unenforced` (it never reached the solve, usually a connector that did not build, and holds nothing); a revolute or slider adds `value`, where the joint sits in the space its `limits` are in, and `outsideLimits: true` when the solve could not bring it into them. `solve.status` counts failures only, so read the mates for `unenforced` and `outsideLimits` too. `solve.dof` is the motion left: 0 for a rigid assembly, one per free hinge or slide. What the summary cannot show is the joint moving through its range: for another position, pass `poses` to `interfere`, or ask the user to drive the joint from the Joints panel.
- **Interference is a gate, not a report line.** `interfere` in the assembly file compares every instance's bodies pairwise and reports the shared volume: a pair from two instances is a `clash`, a pair inside one instance (a multi-solid part) is `intraPart` and never fails the call, and anything below `tolerance` (1 mm³ by default, so touching faces pass) is ignored. It runs at the solved poses like `measure` (the `pose` of each entry in `get_scene_summary`'s `instances`), so it checks the rest configuration. A mechanism has other positions: to check one, pass `poses` you computed, each shaped like an `instances[].pose`. Read `ok` together with `inconclusive`: one instance, or every body in one instance, is inconclusive and not a pass. A `failed` pair is neither cleared nor a clash; say so.

  Run it after the last mate and after every later edit. **A `clash` is a defect.** Do not write it down and move on: name the pair, take a `section` through the pair's common axis with `focus` on the two instances to see where they overlap, trace it to its cause (nearly always an interface conflict from section 6, sometimes a connector offset or a mate `.flip()`), fix it at the source, re-run `interfere`. The model is not done while `ok` is false, unless the user has accepted a specific clash by name. `intraPart` volumes get the same treatment inside the part file. Narrow with `instanceIds`: one id tests that instance against everything, two test that pair.
- **Sections through every fit.** With every part coloured, take a square-on `section` through the main bore axis (every part in the stack visible as its own band), through each fastener axis (head, seat, clearance, engagement, tip) and through each mate axis. One colour drawn inside another colour's cap is an overlap; a fastener cap touching the hole wall is a missing clearance; a fastener cap ending below a blind hole's floor is bottoming. The reading rules are in the core skill's verification reference. A section is what shows *where*; `interfere` is what proves *whether*.
- **Holes and slots stay reachable.** A `screenshot` from the insertion side (`bottom` for mounting slots, `top` for cap screws) must show every hole outline complete against the background. A body covering part of a slot is a spec conflict made real.

Everything else follows the core skill: `render.state`, `objectErrors` (a failing part feature fails inside its instance), the report template, and the "never claim" list.

## 10. Export

`export` with `assembly: true` (an open `*.assembly.js` file) writes the whole assembly: STEP keeps the tree (shared part prototypes, one component per instance, sub-assemblies nested, names carried); STL flattens every placed part into one mesh, scaled to mm by default; DXF and SVG (with a `plane`) draw the whole assembly as seen from one side, hidden lines removed, a part in front hiding what is behind it. The result's `posesSource` is `"solved"`: every part sits where the mates put it, the rest configuration. `"statement"` means the mates could not be solved and parts sit where the source places them: tell the user. For a mechanism in a position the user dragged it to, point them at the viewer's Export. Pass `saveAsPath`; never round-trip the bytes through the conversation.

Sheet metal parts of an assembly are cut flat: `get_flat_pattern` on the assembly lists each one once, in its own frame, with `quantity` (its instances) and `instances`. Export each with `flat: true` and `part` (no `assembly`), and the list the shop cuts from with `output: "flat-manifest"`, `format: "json"`: each part's file, quantity, material, `property()` values, thickness, size and origin (the fluidcad skill's `references/handoff.md`, "Flat pattern"). An assembly of flat panels modelled with ordinary features (laser-cut plates extruded from their outlines) is cut the same way with slabs asked for: `get_flat_pattern` with `slabs: true` lists each panel once with its `quantity`, and the two exports take `args: { slabs: true }`; the parts that are no flat plate (fasteners, a bent bracket) come back with why and are left out of the manifest.

## Traps specific to assemblies

- **Overrides in the wrong unit.** `insert(def, { Length: 10 })` reads 10 in the part file's unit, even in a project with a different unit. Convert by hand once, comment it.
- **`unit()` in an assembly file.** Refused with `unit-statement`. Units belong to parts.
- **Two connectors on non-touching faces.** Face-to-face placement puts the second part inside the first. Put the connector on the face that touches, or `.flip()`.
- **A connector source matching two faces.** The statement fails; `resolve_selection` with the part as scope before writing it, and narrow to one.
- **Nothing grounded, or two things grounded.** Ground exactly one instance per mechanism; a second ground pins a part the mates were supposed to move.
- **Replicating before the mates.** Only mates written before `replicate()` are copied; a mate added afterwards applies to the seed only.
- **A connector copy that does not exist.** A six-hole `copy(holes, bolt)` makes slots 0–5 with `bolt` itself at 0, so `f.connectors.bolt.instance(6)` fails as a compile error at the `mate()` / `replicate()` line: `bolt.instance(6) is out of range — the copy at flange.part.js:40 makes instances 0–5`. A skipped slot and `.instance()` on a connector nothing copies fail the same way. After changing a copied part's grid counts, screenshot the assembly: a renumbered slot shows as a part on a different hole.
- **Trusting a number from an assembly that did not solve.** `measure` and `interfere` place instances at the solved poses, so read `get_scene_summary`'s `solve` first (section 9). With `status: "inconsistent"` the poses are a least-bad compromise; with an `unenforced` mate a part is not held at all; with `dof` above 0 the result covers the rest position only.
- **`.rotate()` after `.translate()` on an instance.** `rotate(axis, deg)` turns the whole pose about the world axis, position included: `insert(p).translate(10, 0, 0).rotate("z", 90)` lands at `(0, 10, 0)`, not at `(10, 0, 0)` turned in place. Write `.rotate()` first, then `.translate()` (evidence: `lib/features/pose-handle.ts`, and an `interfere` test that expected the in-place turn).
- **Reading a part file's parameter from outside its body.** The body runs later, per variant; `param()` inside, values from the callback only.
- **A bolt pattern inside the bore, or a bolt on the bearing's mid-plane.** Both come straight from a spec that was never checked against itself (section 6): the holes build without error in each part, the mates solve, and the first section through the bolt axis shows the screw passing through the bearing balls. Neither `objectErrors` nor a screenshot from outside reports it; only `interfere` and a section do.
- **All parts grey.** Nothing is wrong with the model, but nothing is visible either: a screw inside a ring inside a housing is one grey blob in a section. Colour every part before reading any section.

## Quick reference: the assembly loop

1. Decide the split (section 1); state each part's origin convention and colour (section 3).
2. Write the interface stacks (section 6): shared hole patterns against bores, fastener chains, parts inside envelopes, slots under bodies. Settle every conflict before the first part.
3. Build and verify each part alone; `resolve_selection` every connector source to exactly one match; `interfere` any multi-body part.
4. Create the assembly file; insert every instance with a starting pose near its final one; screenshot.
5. Ground one instance.
6. One `mate()` per write, screenshot and a section through the mate axis after each; `replicate()` once the seed is right.
7. Verify: `validate` for the prototypes; `interfere` at the mated poses, and fix every clash at its source; sections through the bore, every fastener and every mate axis; insertion-side views for holes and slots; `measure` plus `instanceId` across mated parts; `solve`, instance count, and every mate and relation `satisfied` from `get_scene_summary`.
8. Report per the core skill: spec conflicts first, then the `interfere` result (ok, or the clashes the user accepted by name, or inconclusive with the reason) and the sections reviewed. Never claim clearance from a screenshot.
