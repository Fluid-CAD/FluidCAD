---
id: api/types/thicken
title: Thicken
summary: "A surface given a thickness: the solid `thicken()` makes, added to the model, cut out of it or kept apart like an extrude's."
tags: [api, type, interface]
symbols: [Thicken, IThicken]
seeAlso: [api/types/boolean-operation]
---
# Thicken

```ts
interface Thicken extends BooleanOperation {
  symmetric(): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

A surface given a thickness: the solid `thicken()` makes, added to the
model, cut out of it or kept apart like an extrude's.

Extends [[api/types/boolean-operation]].

## Methods

### `symmetric()`

Thickens half the thickness to each side of the surface. The sign of
the thickness no longer matters.

### `startFaces()`

Selects the faces on the side the thickening starts from: the surface's
own faces, or with `.symmetric()` the faces half the thickness behind it.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects the faces on the offset side, the thickness away from the start faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the wall round the rim, between the start and the end faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects the edges of the start faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects the edges of the end faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects the edges of the wall that are not on the start or end faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/boolean-operation]]: `add()`, `'new'()`, `remove()`, `scope()`

From [[api/types/scene-object]]: `name()`
