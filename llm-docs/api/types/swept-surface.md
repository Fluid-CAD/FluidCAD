---
id: api/types/swept-surface
title: SweptSurface
summary: "A surface swept from a profile's curves: what `.surface()` answers on the features that sweep a profile (`extrude(20).surface()`, `revolve(\"z\", 180).surface()`, `sweep(path).surface()`) and on a loft (`loft(a, b).surface()`)."
tags: [api, type, interface]
symbols: [SweptSurface, ISweptSurface]
seeAlso: [api/extrude, api/revolve, api/types/surface-result, concepts/curves-and-surfaces]
---
# SweptSurface

```ts
interface SweptSurface extends SurfaceResult {
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

A surface swept from a profile's curves: what `.surface()` answers on the
features that sweep a profile (`extrude(20).surface()`,
`revolve("z", 180).surface()`, `sweep(path).surface()`) and on a loft
(`loft(a, b).surface()`). Its faces, and its edges by where they came
from. It is always a body of its own, so it has none of the methods that
fuse, cut or fill a solid.

Extends [[api/types/surface-result]].

## Methods

### `sideFaces()`

The swept faces: every face of the surface. One per edge of the
profile, or one per stretch of a sweep's path each edge is carried
along; a loft's, one per stretch of the profiles between the vertices
that change them.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices, or face filters to narrow the faces by. *(optional)* |

### `startEdges()`

The edges at the profile's first position: on the sketch plane for an
extrude in one direction, at the start angle for a revolve, at the
start of the path for a sweep, the first profile as it lies on a
loft's surface. A full turn has none, nor has a sweep along a closed
path.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

### `endEdges()`

The edges at the profile's last position: at the distance for an
extrude in one direction, at the end angle for a revolve, at the end
of the path for a sweep, the last profile as it lies on a loft's
surface. A full turn has none, nor has a sweep along a closed path.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

### `sideEdges()`

The edges the profile's vertices trace: the seams between the faces
and, for an open profile, its two free sides (a revolve's arcs or
circles); a loft's run from profile to profile. A vertex on a
revolve's axis traces none.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

## Inherited

From [[api/types/surface-result]]: `faces()`, `boundaryEdges()`

From [[api/types/scene-object]]: `name()`
