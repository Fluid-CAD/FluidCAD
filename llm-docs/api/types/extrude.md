---
id: api/types/extrude
title: Extrude
summary: "The Extrude type. Extends BooleanOperation; adds 17 methods."
tags: [api, type, interface]
symbols: [Extrude, IExtrude]
seeAlso: [api/extrude, api/types/boolean-operation]
---
# Extrude

```ts
interface Extrude extends BooleanOperation {
  symmetric(): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
  internalFaces(...args: (number | FaceFilter)[]): ISelection;
  internalEdges(...args: (number | EdgeFilter)[]): ISelection;
  capFaces(...args: (number | FaceFilter)[]): ISelection;
  capEdges(...args: (number | EdgeFilter)[]): ISelection;
  draft(value: NumberParam | [NumberParam, NumberParam]): this;
  endOffset(value: NumberParam): this;
  drill(value?: boolean): this;
  region(...names: string[]): this;
  thin(offset: NumberParam): this;
  thin(offset1: NumberParam, offset2: NumberParam): this;
  surface(): SweptSurface;
}
```

Extends [[api/types/boolean-operation]].

## Methods

### `symmetric()`

Enables symmetric mode — extrudes equally in both directions from the sketch plane.

### `startFaces()`

Selects faces at the start (base) of the extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects faces at the end (cap) of the extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects edges on the start (base) faces of the extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects edges on the end (cap) faces of the extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the lateral faces created by the extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects edges on the side faces, excluding edges shared with start/end faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `internalFaces()`

Selects faces created inside the solid during extrusion (e.g., from holes or intersections).

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `internalEdges()`

Selects edges bounding the internal geometry created during extrusion.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `capFaces()`

Selects the cap faces at the open ends of a thin-walled extrusion from an open profile.
These are the small faces connecting the inner and outer walls at the profile endpoints.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `capEdges()`

Selects edges on the cap faces of a thin-walled extrusion from an open profile.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `draft()`

Applies a draft (taper) angle to the extrusion walls. Positive angles flare the
walls outward as the extrusion rises, so the end face is larger than the profile;
negative angles taper them inward.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `NumberParam` \| `[NumberParam, NumberParam]` | A single angle for uniform draft, or a `[start, end]` tuple for asymmetric draft. |

### `endOffset()`

Pulls the end face back toward the sketch plane by a specified distance. A positive
value stops short of the distance (or of the target face); a negative value overshoots it.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `NumberParam` | The offset distance. Positive = shorter, negative = longer. |

### `drill()`

Enables or disables drill mode, which partitions the sketch into face regions
before extruding.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `boolean` | `true` to enable (default), `false` to disable. *(optional)* |

### `region()`

Restricts the extrusion to particular regions of the sketch, by the
names their `region()` declarations gave them inside the sketch
callback — `region('r1', l1, l2, c1)` declares, `.region('r1')`
selects. Clicking a region in the dialog's viewport writes both.

| Parameter | Type | Description |
| --- | --- | --- |
| `...names` | `string`[] | Names of regions the sketch declares. *(optional)* |

### `thin()`

```ts
thin(offset: NumberParam): this
thin(offset1: NumberParam, offset2: NumberParam): this
```

Enables thin extrude mode — offsets the profile edges to create a thin-walled solid
instead of extruding filled faces. Positive values offset outward, negative values offset inward.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset1` | `NumberParam` | The first wall offset distance. Positive = outward, negative = inward. |
| `offset2` | `NumberParam` | The second wall offset distance, in the opposite direction of offset1. |

### `surface()`

Makes a surface instead of a solid: the profile's curves are extruded
without being filled, so an open profile works and a closed one has no
caps. One surface per connected chain of curves, always a body of its
own. The profile is the sketch's curves, or a flat curve or a
feature's edges given as the target. Works with `.symmetric()`, two distances,
`.endOffset()` and a negative distance; `.thin()`, `.draft()`,
`.drill()`, `.region()`, `.add()`, `.remove()` and `.scope()` are
refused with it, as are an extrude up to a face and a face target.

**Returns**: [[api/types/swept-surface]].

## Inherited

From [[api/types/boolean-operation]]: `add()`, `'new'()`, `remove()`, `scope()`

From [[api/types/scene-object]]: `name()`
