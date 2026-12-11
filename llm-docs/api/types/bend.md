---
id: api/types/bend
title: Bend
summary: "A `bend(line)` statement: a flat wall of a sheet metal part folded along a straight line drawn on it."
tags: [api, type, interface]
symbols: [Bend, IBend]
seeAlso: [api/types/scene-object]
---
# Bend

```ts
interface Bend extends SceneObject {
  angle(degrees: number): this;
  flip(): this;
  keep(side: "larger" | "other"): this;
  align(alignment: "start" | "end" | "center"): this;
  radius(radius: number): this;
  kFactor(kFactor: number): this;
  rules(rules: SheetMetalRules): this;
  bendFaces(...args: (number | FaceFilter)[]): ISelection;
  movedFaces(...args: (number | FaceFilter)[]): ISelection;
}
```

A `bend(line)` statement: a flat wall of a sheet metal part folded along
a straight line drawn on it. Material is folded, not added: the part's
flat pattern is the same before and after.

Extends [[api/types/scene-object]].

## Methods

### `angle()`

Sets how far the side that moves turns. 90 (the default) folds it
square to the wall.

| Parameter | Type | Description |
| --- | --- | --- |
| `degrees` | `number` | More than 0 and less than 180. |

### `flip()`

Folds away from the face the line is drawn on instead of towards it.

### `keep()`

Sets which side of the line stays where it is. `"larger"` (the default)
keeps the side with more material; `"other"` keeps the other one.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"larger"` \| `"other"` | `"larger"` or `"other"`. |

### `align()`

Sets where the bend sits on the line. `"center"` (the default) centres
the bend on it; `"start"` starts the bend at the line, on the side that
moves; `"end"` ends it at the line, on the side that stays.

| Parameter | Type | Description |
| --- | --- | --- |
| `alignment` | `"start"` \| `"end"` \| `"center"` | `"center"`, `"start"` or `"end"`. |

### `radius()`

Sets the inside radius of the bend, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | Greater than 0. |

### `kFactor()`

Sets the K-factor of the bend, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | Between 0 and 1. |

### `rules()`

Follows these rules instead of the nearest `sheetMetal()` before the
statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | What `sheetMetal()` returned. |

### `bendFaces()`

Selects the faces of the bends the statement made, both sides of the sheet.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `movedFaces()`

Selects the faces of the sheet's two sides that moved: the walls and
bends beyond each line, in their folded place.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
