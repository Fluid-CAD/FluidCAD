---
id: api/types/lofted-flange
title: LoftedFlange
summary: "A lofted flange: a sheet metal transition between two profiles on parallel planes, made of flat walls and bends so that it unfolds."
tags: [api, type, interface]
symbols: [LoftedFlange, ILoftedFlange]
seeAlso: [api/types/scene-object]
---
# LoftedFlange

```ts
interface LoftedFlange extends SceneObject {
  facets(count: number): this;
  tolerance(tolerance: number): this;
  rolled(): this;
  rip(point: PointLike): this;
  side(side: "center" | "inside" | "outside"): this;
  kFactor(kFactor: number): this;
  rules(rules: SheetMetalRules): this;
  add(): this;
  'new'(): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  bendFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

A lofted flange: a sheet metal transition between two profiles on
parallel planes, made of flat walls and bends so that it unfolds.

Extends [[api/types/scene-object]].

## Methods

### `facets()`

Sets how many bends each curved region is made with, instead of taking
them from the tolerance: a circle facing a circle becomes that many
flat facets, a corner facing a quarter circle fans out along that many
bend lines.

| Parameter | Type | Description |
| --- | --- | --- |
| `count` | `number` | A whole number, 1 or more. |

### `tolerance()`

Sets how far a flat facet may stand off the curve it replaces; the
number of bends follows from it (the default is 0.1 mm).

| Parameter | Type | Description |
| --- | --- | --- |
| `tolerance` | `number` | Greater than 0. |

### `rolled()`

Keeps a curved region smooth where it is a cone or a cylinder: two
arcs on one axis (round to round). A region that is neither stays
faceted, with a warning.

### `rip()`

Sets where closed profiles are split so the part can unfold: the point
of the first profile nearest the given one. The split crosses a flat
wall, or a round-to-round transition anywhere. By default it is the
middle of the longest straight side.

| Parameter | Type | Description |
| --- | --- | --- |
| `point` | [[api/types/point-like]] | A point on the first profile, e.g. `[50, 0, 0]`. |

### `side()`

Sets which side of the profiles the sheet's thickness goes to:
`"outside"` (the default) keeps the profiles as the inside of the part,
`"inside"` as its outside, `"center"` puts half the thickness each way.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"center"` \| `"inside"` \| `"outside"` | `"outside"`, `"inside"` or `"center"`. |

### `kFactor()`

Sets the K-factor of every bend of the statement, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | Between 0 and 1. |

### `rules()`

Follows the given rules instead of the nearest `sheetMetal()` before
the statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | A `sheetMetal()` statement. |

### `add()`

Joins the transition to the bodies it touches (the default).

### `'new'()`

Keeps the transition as a body of its own.

### `startFaces()`

Selects the walls' faces on the profiles' side.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects the walls' faces on the other side of the sheet.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the narrow faces round the thickness: along both profiles, and
the two sides of the rip (or the ends of open profiles).

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `bendFaces()`

Selects the faces of the bends, both sides of the sheet.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects the sheet's long edges along the first profile, where a flange
or a hem goes on: those of the profiles' side in the order the profile
runs from the rip, one per wall and one per bend, then those of the
other side.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects the sheet's long edges along the second profile, in the same order.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects the other edges of the sheet.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
