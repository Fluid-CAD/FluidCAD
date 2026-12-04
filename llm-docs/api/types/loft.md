---
id: api/types/loft
title: Loft
summary: "The Loft type. Extends BooleanOperation; adds 16 methods."
tags: [api, type, interface]
symbols: [Loft, ILoft]
seeAlso: [api/loft, api/types/boolean-operation]
---
# Loft

```ts
interface Loft extends BooleanOperation {
  connect(...points: (PointLike | Vertex)[]): this;
  guides(...guides: SceneObject[]): this;
  startCondition(type: LoftConditionType, magnitude?: NumberParam): this;
  endCondition(type: LoftConditionType, magnitude?: NumberParam): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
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

### `connect()`

Joins one vertex on each profile, in profile order. Repeat `.connect()`
for additional connections. Each connection becomes an edge of the loft.
Points may be world coordinates or sketch/selection point references.
Requires closed, planar profiles with one region each. Full circles and
ellipses must be split into arcs to supply vertices. Connections compose
with start/end conditions; guides and thin walls are not yet supported.

| Parameter | Type | Description |
| --- | --- | --- |
| `...points` | ([[api/types/point-like]] \| [[api/types/vertex]])[] | One profile vertex per section, in the loft's profile order. *(optional)* |

### `guides()`

Adds side guide curves (rails) the loft surface must follow. Supports one
or two guides in total; a single argument may carry several separate
curves (e.g. a sketch holding a curve and its mirror) — each connected
chain counts as one guide. Every guide must pass through every profile.
Composes with start/end conditions (the condition fades out around each
guide's contact point — rails win locally, the condition shapes the
rest). Cannot be combined with thin mode.

| Parameter | Type | Description |
| --- | --- | --- |
| `...guides` | [[api/types/scene-object]][] | Sketches or edges forming the guide curves. *(optional)* |

### `startCondition()`

Constrains how the surface leaves the first profile.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `LoftConditionType` | `'none'`, `'normal'` or `'tangent'` — see LoftConditionType. |
| `magnitude` | `NumberParam` | Scales the takeoff strength; defaults to 1. Negative values flip the direction (e.g. inward instead of outward for `'tangent'`). *(optional)* |

### `endCondition()`

Constrains how the surface arrives at the last profile.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `LoftConditionType` | `'none'`, `'normal'` or `'tangent'` — see LoftConditionType. |
| `magnitude` | `NumberParam` | Scales the arrival strength; defaults to 1. Negative values flip the direction (e.g. inward instead of outward for `'tangent'`). *(optional)* |

### `startFaces()`

Selects faces on the first profile plane of the loft.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects faces on the last profile plane of the loft.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the lateral faces generated between loft profiles.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects edges on the first profile plane of the loft.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects edges on the last profile plane of the loft.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects edges on the side faces, excluding edges shared with start/end faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `thin()`

```ts
thin(offset: NumberParam): this
thin(offset1: NumberParam, offset2: NumberParam): this
```

Enables thin loft mode — offsets the profile edges of each section to create a
thin-walled solid instead of lofting filled faces. All profiles must be sketches
and share the same topology. Positive values offset outward, negative offsets inward.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset1` | `NumberParam` | The first wall offset distance. Positive = outward, negative = inward. |
| `offset2` | `NumberParam` | The second wall offset distance, in the opposite direction of offset1. |

### `internalFaces()`

Selects faces created inside the solid during loft (e.g., the inner
wall of a thin-walled loft from closed profiles).

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `internalEdges()`

Selects edges bounding the internal geometry created during loft.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `capFaces()`

Selects the cap faces at the open ends of a thin-walled loft from open profiles.
These are the small faces connecting the inner and outer walls at the profile endpoints.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `capEdges()`

Selects edges on the cap faces of a thin-walled loft from open profiles.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `surface()`

Makes a surface instead of a solid: the surface is skinned through the
profiles' curves, in order, on the solid loft's own skin, and left open
at both ends — closed profiles give a tube with no caps, open ones a
surface whose rim is the first and last profile and the two sides
between their ends. Each argument is one profile, read as one
connected curve: a sketch, one entity of a sketch (`s.geometries.c1`),
a curve, or a selection of edges; all open or all closed. Open
profiles are turned to run the same way. Always a body of its own.
With closed profiles it works with `.guides()`, `.connect()`,
`.startCondition()` and `.endCondition()`; open profiles take a
`'normal'` condition from a flat profile, and no guides, connections
or `'tangent'` condition. `.thin()`, `.add()`, `.remove()` and
`.scope()` are refused with it, as is a face profile.

**Returns**: [[api/types/swept-surface]].

## Inherited

From [[api/types/boolean-operation]]: `add()`, `'new'()`, `remove()`, `scope()`

From [[api/types/scene-object]]: `name()`
