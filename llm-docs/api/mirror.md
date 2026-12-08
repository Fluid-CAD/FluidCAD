---
id: api/mirror
title: mirror(plane | axis | line, ...targets?)
summary: Reflects sketch geometry across a line/axis or 3D solids across a plane. World-axis strings stay world-axis even inside a sketch — use the datum `xAxis()` / `yAxis()` for the sketch's own axes.
tags: [api, 2d, 3d, transform]
symbols: [mirror]
seeAlso: [api/translate, api/rotate, concepts/coordinate-system]
---

# mirror

Imported from `fluidcad/core`.

```ts
// 2D (inside a sketch)
mirror(line: SceneObject)
mirror(axis: AxisLike)
mirror(line, ...geometries)
mirror(axis, ...geometries)

// 3D
mirror(plane: PlaneLike, ...objects)
```

Inside a sketch, reflects geometry across a line or axis. Outside a
sketch, reflects solids across a plane. The 3D form returns `Mirror`
(extends `BooleanOperation`) and supports `.exclude(...objects)` to
skip specific objects.

A named 3D target stands for the body it built wherever later features
left it: after `const e = extrude(30); fillet(3, e.endEdges());` the call
`mirror("xz", e)` reflects the filleted body (see [[concepts/scene-graph]]).

Without targets the 3D mirror reflects the last statement's bodies, a
surface included. Named targets follow the [[api/translate]] rule: the
target's bodies (solids and surfaces) plus the curves it holds; a target
that holds only a face selection or a point is a build error. A mirrored
solid fuses, cuts or stays new by the operation mode as usual; the image
of a surface or a curve is always added as a separate body, never fused,
whatever the mode.

## In a sheet metal part

A part that states `sheetMetal()` rules (`api/sheet-metal`) is a sheet
metal part. There a mirrored solid is kept as a body of its own, and the
statement must say so: `mirror("yz", body).new()`. The image is a sheet
metal body like the one it mirrors, with the same walls and bends.
Without `.new()` (the default mode, or `.add()`) the statement fails with
`mirror: a sheet metal part can only be mirrored as a new body.` To
mirror material into the same body, mirror the features that built it:
`repeat("mirror", plane, feature)`. `.remove()`, and the mirror of a
sketch, a curve or a surface, work as in any part.

**`"x"` is the world X axis, even inside a sketch.** To mirror across
the sketch plane's own X, use the sketch datum: `mirror(xAxis(), g)`.
See [[concepts/coordinate-system]] for the full convention.

## Example

```fluid.js
import { extrude, line, origin, mirror, sketch, xAxis, yAxis } from "fluidcad/core";
import { coincident, distance, horizontal, symmetric, vertical } from "fluidcad/constraints";

sketch("xy", () => {
  const b = line([-20, -15], [20, -15]);
  const r = line([20, -15], [20, 15]);
  const t = line([20, 15], [-20, 15]);
  const l = line([-20, 15], [-20, -15]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(t);
  vertical(l);
  symmetric(b.start(), b.end(), yAxis());   // bottom side centred on Y (and horizontal)
  symmetric(r.start(), r.end(), xAxis());   // right side centred on X (and vertical)
  distance(b.start(), b.end(), 40);
  distance(r.start(), r.end(), 30);
});
const block = extrude(20).new();
mirror("yz", block);                             // mirror across the YZ plane
```

See [[api/translate]] / [[api/rotate]] for non-reflective transforms.
