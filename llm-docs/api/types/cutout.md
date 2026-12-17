---
id: api/types/cutout
title: Cutout
summary: "A closed profile cut through the walls of a sheet metal part square to the sheet: what `cutout()` makes."
tags: [api, type, interface]
symbols: [Cutout, ICutout]
seeAlso: [api/types/scene-object]
---
# Cutout

```ts
interface Cutout extends SceneObject {
  extent(extent: "union" | "near" | "far" | "middle"): this;
  through(through: "all" | "first"): this;
  scope(...objects: SceneObject[]): this;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

A closed profile cut through the walls of a sheet metal part square to
the sheet: what `cutout()` makes. The profile is projected along its
sketch's normal onto each wall it meets, and the footprint is cut through
that wall along the wall's own normal, as a laser or a punch cuts it in
the flat.

Extends [[api/types/scene-object]].

## Methods

### `extent()`

Chooses which footprint is cut where the sketch is tilted to the wall:
the profile then lands differently on the wall's two faces. A sketch
parallel to the wall lands the same on both, and the choice changes
nothing.

| Parameter | Type | Description |
| --- | --- | --- |
| `extent` | `"union"` \| `"near"` \| `"far"` \| `"middle"` | `"union"` (the default): everything a straight cut along the sketch's normal would touch. `"near"`: the footprint on the face nearer the sketch. `"far"`: the footprint on the other face. `"middle"`: the footprint half way through the sheet. |

### `through()`

Chooses which walls along the projection are cut.

| Parameter | Type | Description |
| --- | --- | --- |
| `through` | `"all"` \| `"first"` | `"all"` (the default): every wall the projection meets, on both sides of the sketch. `"first"`: only the wall nearest the sketch. |

### `scope()`

Limits the parts the cut-out goes through.

| Parameter | Type | Description |
| --- | --- | --- |
| `...objects` | [[api/types/scene-object]][] | The bodies it may cut. *(optional)* |

### `sideFaces()`

Selects the faces the cut-out made round each hole, through the
thickness: the new rim of the sheet, square to it.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects the edges the cut-out made: round each hole on both faces of
the sheet, and where the faces round a hole meet.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
