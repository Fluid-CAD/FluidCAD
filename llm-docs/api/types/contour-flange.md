---
id: api/types/contour-flange
title: ContourFlange
summary: "Walls and bends folded from an open sketch profile: what `contourFlange()` makes."
tags: [api, type, interface]
symbols: [ContourFlange, IContourFlange]
seeAlso: [api/types/scene-object]
---
# ContourFlange

```ts
interface ContourFlange extends SceneObject {
  distance(distance: number, distance2?: number): this;
  symmetric(): this;
  side(side: "left" | "right" | "center"): this;
  radius(radius: number): this;
  kFactor(kFactor: number): this;
  width(width: number): this;
  offset(offset: number, from?: "start" | "end"): this;
  inset(fromStart: number, fromEnd: number): this;
  miter(on?: boolean): this;
  gap(gap: number): this;
  cornerRelief(type: "square" | "round" | "closed"): this;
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

Walls and bends folded from an open sketch profile: what
`contourFlange()` makes. Alone it starts a sheet metal part, the profile
swept along its sketch's normal; given edges of a wall it runs along
them, joined to the wall by a bend that starts on the edge.

Extends [[api/types/scene-object]].

## Methods

### `distance()`

Sets how far a contour flange that starts a part is swept along its
sketch plane's normal; with a second distance, how far against it too.

| Parameter | Type | Description |
| --- | --- | --- |
| `distance` | `number` | Along the normal, greater than 0 (0 or more with a second distance). |
| `distance2` | `number` | Against the normal, 0 or more. *(optional)* |

### `symmetric()`

Splits the distance in two, half along the sketch plane's normal and
half against it.

### `side()`

Sets which side of the profile the sheet goes to, looking along it
from its start with the sketch's normal towards you: `"left"` (the
default), `"right"`, or `"center"` for half the thickness each side.
The profile is that face of the sheet: on the inside of a corner it is
rounded by the bend radius, on the outside by the radius and the
thickness. Along edges the side is the wall's and this is refused.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"left"` \| `"right"` \| `"center"` | `"left"`, `"right"` or `"center"`. |

### `radius()`

Sets the inside radius of the bends at the profile's sharp corners,
instead of the rules'. Drawn arcs keep their own radius.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | Greater than 0. |

### `kFactor()`

Sets the K-factor of every bend of the statement, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | Between 0 and 1. |

### `width()`

Along edges: makes the contour flange narrower than its edge. Alone,
it is centred on the edge; chain `.offset()` to place it from one end.

| Parameter | Type | Description |
| --- | --- | --- |
| `width` | `number` | The width along the edge. |

### `offset()`

Along edges, with `.width()`: the distance from an end of the edge.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset` | `number` | The distance, 0 or more. |
| `from` | `"start"` \| `"end"` | `"start"` (the default) or `"end"`. *(optional)* |

### `inset()`

Along edges: leaves a distance at each end of the edge; the contour
flange takes what remains.

| Parameter | Type | Description |
| --- | --- | --- |
| `fromStart` | `number` | The distance from the edge's start. |
| `fromEnd` | `number` | The distance from the edge's end. |

### `miter()`

Along several edges: whether the walls of two edges meeting at an
outside corner are mitred (on, the default) or end square.

| Parameter | Type | Description |
| --- | --- | --- |
| `on` | `boolean` | `false` for square ends. *(optional)* |

### `gap()`

Along several edges: the gap left between two walls that meet at a
corner, instead of the rules' minimal gap.

| Parameter | Type | Description |
| --- | --- | --- |
| `gap` | `number` | Greater than 0. |

### `cornerRelief()`

Along edges: the corner relief where the first bend meets a
neighbouring bend at a corner of the wall, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"square"` \| `"round"` \| `"closed"` | `"square"`, `"round"` or `"closed"`. |

### `rules()`

Follows these rules instead of the nearest `sheetMetal()` before the
statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | What `sheetMetal()` returned. |

### `add()`

Fuses the contour flange with the bodies it touches, or along edges
joins it to the part they are on (the default).

### `'new'()`

Keeps the contour flange as a body of its own.

### `startFaces()`

Selects the walls' faces on the profile's side: the faces the drawn
segments lie on (for `"center"`, the side `"left"` would put there).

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

Selects the narrow faces round the thickness: the profile's two ends
and the sweep's two ends.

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

Selects the edges of the start faces, except those at the profile's far end.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects the two long edges of the profile's far end, where a flange or
a hem goes next: `endEdges(0)` on the profile's side, `endEdges(1)` on
the other. Along n edges, `endEdges(0)` to `endEdges(n - 1)` are on the
profile's side, in the order of the edges, and `endEdges(n)` to
`endEdges(2n - 1)` on the other.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects the other edges of the narrow faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
