---
id: api/helix
title: helix(axis | source)
summary: Creates a helical curve around an axis or derived from existing geometry (cylindrical/conical face, line or circular edge) — the path for springs, threads, and coils. Sweep a profile along it to make material.
tags: [api, 3d, curve, wire]
symbols: [helix]
seeAlso: [api/sweep, api/axis, api/select, api/types/helix, concepts/curves-and-surfaces]
---

# helix

Imported from `fluidcad/core`.

```ts
helix(axis: AxisLike)          // e.g. "z", an axis() object, or axis-like
helix(axis: Connector)         // a connector's Z axis, from its origin
helix(source: SceneObject)     // face or edge selection
```

Returns `Helix` (extends `CurveResult`) — a helical **curve**, not a solid:
construction geometry, read with `edges()`, `start()` and `end()`. Pass it
as the path to `sweep(path, profile)` to build springs and threads.

Chain to configure geometry; any two of pitch/turns/height determine the
third:

- `.pitch(p)` — axial rise per full revolution.
- `.turns(n)` — number of revolutions (fractional allowed; default 1).
- `.height(h)` — total axial extent (default 50, or `pitch × turns`).
- `.radius(r)` — start radius (default 20 for axis/line input; for a
  cylindrical face defaults to the face radius).
- `.endRadius(r)` — end radius; when ≠ `radius()` the helix tapers
  conically. Ignored for face/circular-edge sources.
- `.startOffset(mm)` / `.endOffset(mm)` — shift the start/end along the
  axis (negative start offset or positive end offset extends past the
  source's bounds — useful for threads that run off the stock).

With a `SceneObject` source the frame is derived from the geometry:
a **cylindrical face** supplies axis, radius, and height; a **conical
face** makes the helix follow the cone's taper (radii derived, overrides
ignored); a **line edge** becomes the axis with height = line length; a
**circular edge** supplies axis (circle normal) and radius. Multi-shape
sources must be narrowed with `select(...)` to one face or edge.

Constraints: turns > 0, pitch ≠ 0, radii > 0 over the whole height.

## Example

```fluid.js
import { sketch, circle, helix, origin, sweep } from "fluidcad/core";
import { diameter, distance, horizontal } from "fluidcad/constraints";

const path = helix("z").radius(15).pitch(10).turns(5);

const profile = sketch("left", () => {
  const c = circle([15, 0], 2);
  horizontal(origin(), c.center());
  distance(origin(), c.center(), 15);
  diameter(c, 2);
});

sweep(path, profile);
```

For a thread, build the helix at a cylinder's surface radius (or directly
from the face via `helix(select(face().cylinder()))`) and sweep a profile —
the sweep fuses with the cylinder by default; chain `.remove()` on the
sweep to carve a groove instead. See [[api/sweep]] for sweep options and
[[api/types/helix]] for the full method list.
