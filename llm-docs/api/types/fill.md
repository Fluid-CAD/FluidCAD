---
id: api/types/fill
title: Fill
summary: "A surface of one face inside a closed boundary: `fill(...boundary)`."
tags: [api, type, interface]
symbols: [Fill, IFill]
seeAlso: [api/types/surface-result]
---
# Fill

```ts
interface Fill extends SurfaceResult {
  continuity(value: "g0" | "g1" | "g2"): this;
  adjacent(...faces: (SceneObject | SceneObject[])[]): this;
  guides(...guides: (SceneObject | SceneObject[])[]): this;
  'new'(): this;
}
```

A surface of one face inside a closed boundary: `fill(...boundary)`.
Where the boundary runs along the rim of surfaces, the fill is joined to
them: one body, still a surface while it has a rim, a solid once none is
left. `faces()` answers the fill's own face and `boundaryEdges()` the rim
the result still has: the loop it fills when it stands apart, none for a
solid.

Extends [[api/types/surface-result]].

## Methods

### `continuity()`

How the fill meets the faces beside its boundary: `'g0'` position (the
default), `'g1'` tangent, `'g2'` curvature. One level holds for every
boundary edge that is matched to a face: a rim edge of a surface is
matched to the surface's face beside it; an edge of a solid, which
lies between two faces, only to the one listed in `.adjacent()`; a
free curve — a sketch, a curve — never. Where the surface cannot reach
the level asked, it is built all the same and the statement carries a
warning saying so.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `"g0"` \| `"g1"` \| `"g2"` | `'g0'`, `'g1'` or `'g2'`. |

### `adjacent()`

The faces to be continuous with. Left out, the fill is matched to the
face beside every rim edge of a surface. Given, a boundary edge is
matched only to a face beside it that is listed — which is how an
edge of a solid is matched at all: list the one of its two faces to
continue. Listing both is refused. A listed face that lies beside no
edge of the boundary is told as a warning. It has no effect with
position continuity.

| Parameter | Type | Description |
| --- | --- | --- |
| `...faces` | ([[api/types/scene-object]] \| [[api/types/scene-object]][])[] | Selections of faces, or a surface or a solid for all of its faces; lists of those are taken too. *(optional)* |

### `guides()`

Points and curves the fill must pass through, inside its boundary: a
peak, a crown line.

| Parameter | Type | Description |
| --- | --- | --- |
| `...guides` | ([[api/types/scene-object]] \| [[api/types/scene-object]][])[] | Vertices and sketch points; sketches, curves and selections of edges; lists of those are taken too. *(optional)* |

### `'new'()`

Keeps the fill a surface of its own: it is not joined to the surfaces
whose rim its boundary runs along, which stay as they are.

## Inherited

From [[api/types/surface-result]]: `faces()`, `boundaryEdges()`

From [[api/types/scene-object]]: `name()`
