---
id: api/types/swept-surface
title: SweptSurface
summary: "A surface swept from a profile's curves: what `.surface()` answers on the features that sweep a profile (`extrude(20).surface()`, `revolve(\"z\", 180).surface()`)."
tags: [api, type, interface]
symbols: [SweptSurface, ISweptSurface]
seeAlso: [api/extrude, api/revolve, api/types/surface-result]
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
`revolve("z", 180).surface()`). Its faces, and its edges by where they
came from. It is always a body of its own, so it has none of the methods
that fuse, cut or fill a solid.

Extends [[api/types/surface-result]].

## Methods

### `sideFaces()`

The swept faces, one per edge of the profile: every face of the surface.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices, or face filters to narrow the faces by. *(optional)* |

### `startEdges()`

The edges at the profile's first position: on the sketch plane for an
extrude in one direction, at the start angle for a revolve. A full
turn has none.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

### `endEdges()`

The edges at the profile's last position: at the distance for an
extrude in one direction, at the end angle for a revolve. A full turn
has none.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

### `sideEdges()`

The edges the profile's vertices trace: the seams between the faces
and, for an open profile, its two free sides (a revolve's arcs or
circles). A vertex on a revolve's axis traces none.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Edge indices, or edge filters to narrow the edges by. *(optional)* |

## Inherited

From [[api/types/surface-result]]: `faces()`, `boundaryEdges()`

From [[api/types/scene-object]]: `name()`
