---
id: api/connector
title: "connector(name, source, options?) / connector(name, [x, y, z]) / connector(definition, name, part => source)"
summary: "Declares a named mate frame. Inside part() it is attached to real geometry (a face, edge, vertex, anchored vertex or plane) and appears on every instance as instance.connectors.name; at the top level of an assembly file it is a free frame at a world point, or — connector(definition, name, part => source) — a connector the assembly adds to a part it cannot edit (a package's part, a generated part), made at the end of that part's body for every variant. Chain .offset(x, y, z) and .rotate(axis, deg) to move it in its own axes; .implicit() marks a connector the mate dialog made for a mate, which the editor removes with the last mate that reads it. copy() patterns it into read-only copies addressed bolt.instance(k)."
tags: [api, part, assembly, mate]
symbols: [connector]
seeAlso: [api/mate, api/part, api/insert, api/select, api/copy, api/replicate, concepts/assemblies, api/feature-params, api/feature-frames, api/define-part, api/generator]
---

# connector

Imported from `fluidcad/core`.

```ts
connector(name: string, source: SceneObject, options?: { xDirection?: AxisLike }): Connector   // inside part()
connector(name: string, position: [x, y, z]): Connector                                        // assembly top level
connector(definition, name: string, source: (part) => SceneObject)                             // assembly top level, on a part it inserts
```

A connector is a coordinate frame — origin, X direction, Z normal — that
`mate()` joins to another connector. Part connectors are the part's mating
interface; every instance carries the same set, reached as
`instance.connectors.<name>`.

Where the frame comes from:

| source | origin | Z |
|--------|--------|---|
| planar face — `select(face().onPlane('xy', 10))` | face centre | outward normal |
| circular edge — `select(edge().circle(8))` | circle centre | circle axis |
| straight edge — `select(edge().line())` | edge midpoint | edge tangent |
| vertex | the point | world Z |
| anchored vertex — `e.endFaces().center()`, `sel.start()` | the anchor | the face / edge direction |
| plane — `plane('-xy')` | plane origin | plane normal |
| a custom feature's frame — `g.frame('axis')` | the frame's origin (X its X) | the frame's Z |

The source must resolve to exactly one face, edge or vertex; a raw point is
refused inside a part (frames must re-derive from geometry). Chain
`.offset(x, y?, z?)` (translate along the frame's own axes) and
`.rotate('x' | 'y' | 'z', degrees)` (turn about its own axis) in call order.

Rules: declare connectors **directly in the part body** (not in a nested
callback); names are unique within a part. Face frames point Z out of the
solid, and a mate aligns two Zs against each other by default — so
connectors on the touching faces of two parts mate face-to-face.

A custom feature's named frame ([[api/feature-frames]]) is a source:
`connector('axis', g.frame('axis'))` stands on the frame the feature's build
set. Generated parts get connectors with no `connector()` statement: a
`definePart` part one per frame of its feature ([[api/define-part]]), a
generator's part the frames its `g.part(type, { connectors })` gives
([[api/generator]]).

The assembly-level form, `connector('name', [x, y, z])` at the top level of
a `*.assembly.js` file, is a free frame in the assembly's space with world
axes at the point; it is a mate side in its own right (root scope only).

## On a part the assembly cannot edit

A package's part and a generated part have no body of the project's to put a
`connector()` statement in. The assembly that inserts one declares the
connector on the **definition** instead, at its own top level and before the
part's first `insert()`:

```js
import { insert, mate, connector, select } from "fluidcad/core";
import { face } from "fluidcad/filters";
import { bearing } from "@acme/bearings";
import { shaft } from "./shaft.part.js";

// The bearing's flat face, as a connector named `seat` on every instance.
connector(bearing, "seat", () => select(face().planar().onPlane("xy", 0)).center());

const s1 = insert(shaft).grounded();
const b1 = insert(bearing);
mate("fastened", s1.connectors.shoulder, b1.connectors.seat);
```

- The callback runs **at the end of the part's own body**, once per variant
  the assembly builds, inside the part and in the part's unit. It returns
  what a part's own `connector()` takes as its source. It is handed the part,
  so an exposure the part publishes is a source too:
  `part => part.features.bore.center()` — prefer one where the part has it,
  since a `select()` filter is the only other way to name the part's
  geometry from outside it.
- The connector is the part's from then on: every instance carries it as
  `instance.connectors.<name>`, a mate side and a `replicate()` cell like any
  other. `.offset()` and `.rotate()` chain on the declaration.
- Rules, each an error naming the statement: the definition is given **by
  name** (`connector(bearing, …)`, the name `insert(bearing)` uses); the
  declaration stands at the **top level** of the file that is rendered (not
  inside an `assembly()` body) and **before** the part's first `insert()`;
  the name is not one the part already uses, nor one this assembly already
  added to it.
- A part of the project declares its connectors in its own file, as above.
  This form is for parts whose file the project does not own.

## `.implicit()`: connectors the mate dialog makes

In the editor a mate side can be picked on a face or an edge where no
connector stands. Apply then writes the connector with the mate:
`connector('c1', e.endFaces().center()).implicit()` in the part's own body,
or the declared form above — `connector(bearing, 'c1', () => …).implicit()`
in the assembly file — for a part the project cannot edit. `.implicit()`
changes nothing about the frame. It marks the connector as the mate's: the
editor removes it when the last mate reading it is deleted, wherever in the
project that mate is.

Do not write `.implicit()` on a connector that is part of a part's
interface, and do not remove it from one the dialog made unless the
connector is meant to stay. A connector written by hand or through MCP is an
ordinary one, without the mark.

## Example

```fluid.js
import { part, sketch, circle, extrude, chamfer, select, connector, origin } from "fluidcad/core";
import { coincident, diameter } from "fluidcad/constraints";
import { face } from "fluidcad/filters";

export const pin = part("Pivot pin", () => {
  sketch("xy", () => {
    const c = circle([0, 0], 8);
    coincident(c.center(), origin());
    diameter(c, 8);
  });
  const shaft = extrude(-18);
  sketch("xy", () => {
    const c = circle([0, 0], 12);
    coincident(c.center(), origin());
    diameter(c, 12);
  });
  extrude(3);
  chamfer(1, shaft.endEdges());

  // Under the head: seats on whatever the pin goes through.
  connector("head", select(face().planar().onPlane("xy", 0)));
  // The tip face, Z pointing out of the pin.
  connector("tip", shaft.endFaces());
});
```

A frame moved to a hole on a face, then an assembly connector:

```js
// plate.part.js — the top-face frame moved along its own X / Y to a hole
connector("hole", select(face().planar().onPlane("xy", 10))).offset(-30, -17.5, 0);

// mechanism.assembly.js — a free frame, turned to face down
const mount = connector("mount", [0, 0, 40]).rotate("x", 180);
mate("fastened", mount, base.connectors.top);
```

## Copies: `instance(k)`

A connector is patterned with [[api/copy]], never with `repeat()`
(`repeat()` refuses connectors). The copy statement goes directly in the
same part body — or at the assembly's top level for an assembly connector —
and makes one read-only copy per pattern slot:

```js
copy("circular", "z", { count: 6, angle: 360 }, bolt);                   // bolt.instance(1) … bolt.instance(5)
copy("linear", ["x", "y"], { count: [2, 2], offset: [60, 35] }, hole);   // hole.instance(1) … hole.instance(3)
copy(holes, bolt);                                                        // follow a repeat: bolt.instance(k) on holes.instance(k)
copy("linear", "x", { count: 4, offset: 50 }, bay);                       // assembly connector: bay.instance(1) … bay.instance(3)
```

`bolt.instance(k)` — "copy k of `bolt`" — is the copy at slot `k`:

| where | address |
|-------|---------|
| the part file | `bolt.instance(3)` |
| an assembly | `f.connectors.bolt.instance(3)` |
| through a sub-assembly | `occ.parts.flange.connectors.bolt.instance(3)` |
| an assembly connector | `bay.instance(2)` |

A copy is a connector everywhere a connector goes: a `mate()` side, a
`replicate()` target or row cell, a copy axis. Slots are numbered like
`repeat().instance(k)`:

- **linear**: grid cells linearized with the first axis varying slowest;
  the original keeps its own cell — 0, or the centre cell when `centered`.
  A 2 × 2 grid from the original at slot 0: slot 1 is the next cell along
  the second axis, slot 2 the next along the first.
- **circular**: rotation steps, the original at 0.
- **follow form** `copy(holes, bolt)`: the repeat's own slots (a slot the
  repeat skips has no copy), so `bolt.instance(k)` sits on
  `holes.instance(k)`.

`bolt.instance(<original slot>)` is `bolt` itself. Dialog chips and error
messages label a copy with its source spelling, `bolt.instance(3)`; the
assembly's Connectors rail lists a family under its seed as `instance(1)`,
`instance(2)`, ….

**Copies are read-only.** A copy has no statement of its own:
`.rotate()` / `.offset()` on one throws (`bolt.instance(2) is a copy —
rotate bolt itself and its copies follow`). Move the seed and every copy
follows; change the pattern by editing the `copy()` statement. In the mate
dialog, the pen on a copy's chip edits the seed and says so.

**A copy is the seed's frame moved rigidly** by its slot's transform. It is
not re-derived from the geometry at its new place, so it does not land on a
hole unless the pattern puts it there. To keep copies on patterned
geometry, follow the geometry's repeat — `copy(holes, bolt)` — or give the
copy the same pattern the geometry has.

**Grid numbering is linearized.** Changing a later axis's count, or the
count of a `centered` pattern, renumbers the slots: a mate on
`hole.instance(2)` of a 2 × 2 grid moves to a different cell when the grid
becomes 2 × 3. The mated part visibly jumps, so the change is not silent.

Errors, thrown by `instance()` at the statement that calls it (a `mate()` or
`replicate()` line in an assembly):

- `bolt.instance(4) was skipped by the copy at flange.part.js:21`
  (following a repeat: `… by the repeat at flange.part.js:12 that the copy
  at flange.part.js:14 follows`);
- `bolt.instance(7) is out of range — the copy at flange.part.js:14 makes
  instances 0–5`;
- `bolt has no copies — copy it with copy(…) in its part`.

## A connector as a copy axis

`copy()` also takes a connector as its axis: the connector's Z axis through
its origin. A copy works too (`bolt.instance(2)`). At an assembly's top
level the axis is a world axis or an assembly connector — never an
inserted instance's connector, whose pose belongs to the solver.

```js
// three lugs around the pivot connector's Z axis
copy("circular", pivot, { count: 3, angle: 360 }, lug);
```

```fluid.js
import { part, sketch, circle, extrude, cut, repeat, connector, copy, origin } from "fluidcad/core";
import { coincident, diameter, fix } from "fluidcad/constraints";

// A Ø120 flange with six Ø10 bolt holes; one connector per hole.
export const flange = part("Flange", () => {
  sketch("xy", () => {
    const rim = circle([0, 0], 120);
    coincident(rim.center(), origin());
    diameter(rim, 120);
  });
  const disc = extrude(12);
  sketch(disc.endFaces(), () => {
    const c = circle([45, 0], 10);
    diameter(c, 10);
    fix(c.center(), [45, 0]);
  });
  const hole = cut();
  const holes = repeat("circular", "z", { count: 6, angle: 360 }, hole);

  // The first hole's rim: origin on the hole axis, Z up out of the face.
  const bolt = connector("bolt", hole.startEdges());
  // bolt.instance(1) … bolt.instance(5), one on each repeated hole.
  copy(holes, bolt);
});
```

A custom feature takes connectors too: a `connector` picker (or a union such
as `['connector', 'point', 'anchor']`) reads one as a location with
`frameOf()` — its own frame, a copy's included — and an `axis` picker as its
Z axis with `axisOf()`. See [[api/feature-params]] and [[api/feature]]; bosses
standing at a connector and its copy: [[api/feature-example-bosses]].
