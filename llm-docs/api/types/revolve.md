---
id: api/types/revolve
title: Revolve
summary: "The Revolve type. Extends BooleanOperation; adds 8 methods."
tags: [api, type, interface]
symbols: [Revolve, IRevolve]
seeAlso: [api/revolve, api/types/boolean-operation]
---
# Revolve

```ts
interface Revolve extends BooleanOperation {
  symmetric(): this;
  region(...names: string[]): this;
  thin(offset: NumberParam): this;
  thin(offset1: NumberParam, offset2: NumberParam): this;
  internalFaces(...args: (number | FaceFilter)[]): ISelection;
  internalEdges(...args: (number | EdgeFilter)[]): ISelection;
  capFaces(...args: (number | FaceFilter)[]): ISelection;
  capEdges(...args: (number | EdgeFilter)[]): ISelection;
  surface(): SweptSurface;
}
```

Extends [[api/types/boolean-operation]].

## Methods

### `symmetric()`

Enables symmetric mode — revolves equally in both directions from the sketch plane.

### `region()`

Restricts the revolve to particular regions of the sketch, by the names
their `region()` declarations gave them. See `IExtrude.region`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...names` | `string`[] | Names of regions the sketch declares. *(optional)* |

### `thin()`

```ts
thin(offset: NumberParam): this
thin(offset1: NumberParam, offset2: NumberParam): this
```

Enables thin revolve mode — offsets the profile edges to create a thin-walled
solid of revolution instead of revolving filled faces. Positive values offset
outward, negative values offset inward.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset1` | `NumberParam` | The first wall offset distance. Positive = outward, negative = inward. |
| `offset2` | `NumberParam` | The second wall offset distance, in the opposite direction of offset1. |

### `internalFaces()`

Selects faces created inside the solid during revolution (e.g., the inner
wall of a thin-walled revolve from a closed profile).

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `internalEdges()`

Selects edges bounding the internal geometry created during revolution.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `capFaces()`

Selects the cap faces at the open ends of a thin-walled revolve from an open profile.
These are the small faces connecting the inner and outer walls at the profile endpoints.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `capEdges()`

Selects edges on the cap faces of a thin-walled revolve from an open profile.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `surface()`

Makes a surface instead of a solid: the profile's curves are turned
about the axis without being filled, so an open profile works and a
closed one has no caps. One surface per connected chain of curves,
always a body of its own. The profile is the sketch's curves, or a
curve (it need not be flat) or a feature's edges given as the target;
edges lying on the axis are left out, and the profile may touch the
axis but not cross it. Works with `.symmetric()` and any angle up to
360; `.thin()`, `.region()`, `.add()`, `.remove()` and `.scope()` are
refused with it, as is a face target.

**Returns**: [[api/types/swept-surface]].

## Inherited

From [[api/types/boolean-operation]]: `add()`, `'new'()`, `remove()`, `scope()`

From [[api/types/scene-object]]: `name()`
