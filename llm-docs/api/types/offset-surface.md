---
id: api/types/offset-surface
title: OffsetSurface
summary: "A surface at a constant distance from faces: `offset(distance, ...faces)` written outside a sketch, or with a distance of 0 a copy of the faces."
tags: [api, type, interface]
symbols: [OffsetSurface, IOffsetSurface]
seeAlso: [api/types/surface-result]
---
# OffsetSurface

```ts
interface OffsetSurface extends SurfaceResult {
  // No own methods — see Inherited below.
}
```

A surface at a constant distance from faces: `offset(distance, ...faces)`
written outside a sketch, or with a distance of 0 a copy of the faces.
One surface per set of faces of one body that share edges, so its
`faces()` and `boundaryEdges()` read every surface it made. It has no
options beyond its arguments.

Extends [[api/types/surface-result]].

## Inherited

From [[api/types/surface-result]]: `faces()`, `boundaryEdges()`

From [[api/types/scene-object]]: `name()`
