# Sheet metal: the tools and what each needs

Read with the **Sheet metal** section of `SKILL.md`, before the first sheet metal statement. Each tool has its own page (`read_doc api/<name>`); read it before using the tool, this file only says which tool does what and the rules that bite. Every tool is imported from `fluidcad/sheet-metal`:

```js
import { sheetMetal, tab, flange, contourFlange, bend, hem, cutout, unbend, rebend, jog, loftedFlange } from "fluidcad/sheet-metal";
```

## The rules come first

Sizes of a bent part are outside sizes unless the user says otherwise: a flange's length is measured from the outside of the sheet by default (`.from("outer")`), and its default position keeps the part's outline where the tab put it.

`sheetMetal(thickness)` (`api/sheet-metal`) states the part's thickness, the inside bend radius (default: the thickness), the K-factor (default 0.45), the bend and corner reliefs and the minimal gap. It builds nothing; every sheet metal tool after it in the same part follows it, and no tool takes a thickness of its own. Write it once, at the top of the part, before the first tool. Override one bend's radius or K-factor on the tool (`.radius()`, `.kFactor()`), never by a second set of rules unless the part really changes gauge.

## Starting a part

A body is sheet metal only when a sheet metal tool started it. Start it with one of:

- `tab(sketch)` (`api/tab`): a flat wall filled from a closed sketch, the sheet's thickness. A tab whose sketch is drawn on a wall's face adds to that wall.
- `contourFlange(profile).distance(d)` (`api/contour-flange`): an open profile of lines and tangent arcs folded into walls and bends, swept `d` (an L, a Z, a hat channel). Sharp corners get the rules' radius; an arc becomes a bend of its own radius.
- `loftedFlange(a, b)` (`api/lofted-flange`): a transition between two profiles on parallel planes that unfolds (a square-to-round, a cone, a hopper). Straight sides become walls; curves become flat facets with bends between (`.facets(n)` / `.tolerance(t)`), or stay smooth with `.rolled()` where they are a cone or a cylinder. A closed profile is split at `.rip([x, y, z])` (default: the middle of the longest straight side) by the rules' gap; `.side("inside" | "center")`.

Never start one with `extrude()`, and never fake one with `shell()` or `thicken()`: such a body has no walls and no bends, every sheet metal tool refuses it ("This body was not made with sheet metal tools."), and it has no flat pattern. A folded part imported from STEP is the same: an ordinary solid. (A *flat* plate modelled with ordinary features can still be cut from its outline: "Plain slabs" below.)

## Adding to it

- `flange(length, edges)` (`api/flange`): bends a wall up from each of one or more straight edges of a wall, over the whole edge or part of it (`.width()`, `.offset()`, `.inset()`), mitring neighbouring walls and cutting corner reliefs. `flange(20, base.endEdges())` makes a tray. `.angle()`, `.position("material-inside" | "material-outside" | "bend-outside")`, `.from("outer" | "inner" | "bend")` (what the length is measured from), `.flip()`, `flange(edges).upTo(target)` with no length.
- `contourFlange(profile, edges)`: the profile run along edges of a wall (a lip, a return, a gutter), mitred at corners.
- `hem(length, edges)` (`api/hem`): folds the border of a wall back on itself. Closed by default (flat over the wall, the rules' minimal gap from it, the part keeping its size); `.type("open")` with `.gap()`, `.type("teardrop")` with `.radius()` and `.gap()`, or `hem(edges).type("rolled").radius(r)` with `.angle()` and no length. `.flip()`, `.position("outside")`, partial widths and mitres as for a flange (`hem(6, walls.endEdges(3))` hems the inside top of a tray's back wall).
- `bend(line)` (`api/bend`): folds a flat wall along a straight line drawn in a sketch on its face (the sketch returns the line: `bend(s.geometries.fold)`). The larger side stays, the other turns 90° up toward the sketched face; the flat pattern is unchanged. `.angle()`, `.flip()`, `.keep("other")`, `.align("start" | "end")`, several lines `bend([l1, l2])`. After it the face the line was drawn on is two walls on two planes: sketch on one through the bend, `sketch(b.fixedWall(), …)`, `b.farWall()`, `"back"` for the other skin, `b.farWall(1)` for a second line's. `sketch(base.endFaces(), …)` is then refused.
- `jog(line, offset)` (`api/jog`): steps a flat wall along a line drawn on it, two opposite bends with a short wall between them, the far side parallel and shifted by the offset (`jog(s.geometries.step, 10)`). `.measure("outside" | "overall")` (default inside: the gap between the skins facing each other across the step), `.angle()` up to 90, `.flip()`, `.keep("other")`; material is preserved (the flat unchanged, the far side nearer) unless `.fixedLength()`. The offset must be more than the step two bends make with nothing between them (4 for `sheetMetal(2)` at 90°, inside). Its walls are `j.fixedWall()`, `j.middleWall()` and `j.farWall()` (`"back"` for the other skin): sketch on those after a jog, never on the face the line was drawn on.

## Cutting it

- **Holes in a flat wall** (mounting holes in a base): draw them in the tab's own sketch, a circle inside the outline is a hole through the wall; or, for a wall a flange or contour flange made, draw them in a sketch on the wall's face (`sketch(wall.endFaces(), …)`) or on a plane parallel to it, and cut them with `cutout()`. Both are square to the sheet and show in the flat pattern. Keep a hole at least about 2.5 × the thickness plus the bend radius from a bend line, or it is pulled out of shape in the bend (mark the distance `// ASSUMPTION:` when the user gave none).

- `cutout(sketch)` (`api/cutout`): cuts a closed profile through the walls it meets, square to the sheet, projected along the sketch's normal: a sketch on the wall, on a plane parallel to it, or on a plane at an angle to it (a plane above a sloping flange), where `extrude().remove()` would leave slanted edges that do not unfold. By default it cuts every wall in line (both sides of a channel); `.through("first")` only the nearest. `.extent("union" | "near" | "far" | "middle")` for a tilted sketch, `.through("first")`. Refused across a bend.
- A hole or slot across a bend line: `unbend(bends)` (`api/unbend`) lays bends flat (each a flat strip, the walls beyond flat beside it as in the flat pattern; `unbend()` every bend of the part, `unbend(f)` a feature's, `.fixed(face)` the wall that stays), `cutout()` on the flat face, then `rebend(u)` (`api/rebend`) folds them back exactly as recorded, the cut going round the bend. Only cuts carry across a bend reliably; an unbend with no rebend builds with a warning.
- Ordinary features still work on the part: `extrude().remove()` and `cut()` with a sketch on the wall, `hole()`, a `fillet()` on the corners of a wall's outline, `repeat()`. A feature that **adds** material (an extruded boss, a fused body) builds, but the flat pattern then refuses and names it.

## The part as a whole

- A part that states `sheetMetal()` is a sheet metal part: `translate()`, `rotate()` and `copy()` refuse its bodies. Position it by its first sketch, repeat its features with `repeat()`, or place it in an assembly with `insert()`.
- `mirror()` of its body must be written `.new()` (the image is a second sheet metal body); joined to the part it is a build error. To mirror material into the same body, mirror its features with `repeat("mirror", …)`.
- `tab()`, `flange()`, `contourFlange()` and `loftedFlange()` join the sheet they touch by default; `.new()` keeps the result as a body of its own beside the part.

## The flat pattern

Every sheet metal part has a flat pattern, computed on demand. `get_flat_pattern` reads each part's size, area and bend table, or `error` with why it cannot unfold and the faces in the way; check it after every sheet metal feature, not only at the end, so a refusal is caught at the feature that caused it. Common refusals: a wall joined to the sheet with no bend between (a tab or lofted flange standing on a wall, `unjoined`), walls that would overlap in the flat (`overlap`), and material no sheet metal tool made (`foreign`, naming the feature).

Flattening is done after the model: there is no flat pattern statement, and nothing is written in the file to get one. By default the part's first wall stays fixed, its sketch-plane side on the bench. To lay another face down, pass `face` to `get_flat_pattern` or to `export` with `flat: true`: the index of one of a wall's two faces, as `walls[].faces` of `get_flat_pattern` lists them. It holds for that call only. The flat is the blank a square cut makes, the same from either face (the other face of a wall gives its mirror image, Up and Down exchanged); `read_doc concepts/flat-pattern` has the rule. Export with `export` and `flat: true`, or `output: "flat-pattern"` with `face` as `args.fixed: { face }` (`references/handoff.md`, "Flat pattern").

**Plain slabs.** A flat plate of one thickness that no sheet metal tool built (a laser-cut or routed panel modelled as an `extrude()` of its outline, an imported plate) is left out by default. Pass `slabs: true` to `get_flat_pattern`, or `args: { slabs: true }` to `export` with `flat: true` or `output: "flat-manifest"` (and to `query` on `flat-patterns`), to unfold such plates too: each comes back with `slab: true`, the thickness found, no bends, and its outline and holes as the flat. Every other solid is then listed with `error.reason: "not-a-slab"` and why (a taper or chamfer, a step or a pocket not cut through, a bend or a rounded edge, a rod or standoff thicker than it is wide); it is not a part to cut, so skip it, or fix the model if it was meant to be flat. Do not use slabs for a part that is bent: build that with the sheet metal tools (`read_doc concepts/flat-pattern`, "Plain slabs").

When you need the flat's geometry, not only its numbers, `query` with `provider: "flat-patterns"` returns the same flats in full, with the outline, the holes and each wall's and bend's loops as the flat pane draws them (`args: { fixed: [{ part, face }] }` lays a face down as `face` does); prefer `get_flat_pattern` otherwise, since it trims that away.
