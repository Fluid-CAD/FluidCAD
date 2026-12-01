---
id: api/types/split
title: Split
summary: "A split — what `split()` returns."
tags: [api, type, interface]
symbols: [Split, ISplit]
seeAlso: [api/split, api/plane, api/types/scene-object]
---
# Split

```ts
interface Split extends SceneObject {
  getPlane(): Plane;
}
```

A split — what `split()` returns. The pieces it made of the bodies its
cut divided — solids, and surfaces it was given as targets — are its
shapes (only the side `keep` keeps); a feature naming the split as a
target reads all of them. The cut is a plane, the sheet a sketched edge
sweeps, a surface, or a curve lying on the surfaces it cuts.

Extends [[api/types/scene-object]].

## Methods

### `getPlane()`

The cut plane as built (origin, normal, x-direction); null when the cut is no plane — the curved sheet a sketched curve sweeps, a surface, or a curve.

**Returns**: [[api/types/plane]].

## Inherited

From [[api/types/scene-object]]: `name()`
