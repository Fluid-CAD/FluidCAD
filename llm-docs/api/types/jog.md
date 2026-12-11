---
id: api/types/jog
title: Jog
summary: "A `jog(line, offset)` statement: a step in a flat wall of a sheet metal part along a straight line drawn on it — two opposite bends with a short wall between them, so the far side ends up parallel to where it was, shifted by the offset."
tags: [api, type, interface]
symbols: [Jog, IJog]
seeAlso: [api/types/scene-object]
---
# Jog

```ts
interface Jog extends SceneObject {
  angle(degrees: number): this;
  flip(): this;
  keep(side: "larger" | "other"): this;
  measure(measure: "inside" | "outside" | "overall"): this;
  fixedLength(): this;
  radius(radius: number): this;
  kFactor(kFactor: number): this;
  rules(rules: SheetMetalRules): this;
  bendFaces(...args: (number | FaceFilter)[]): ISelection;
  fixedWall(side?: "back"): ISelection;
  middleWall(side?: "back"): ISelection;
  farWall(side?: "back"): ISelection;
}
```

A `jog(line, offset)` statement: a step in a flat wall of a sheet metal
part along a straight line drawn on it — two opposite bends with a short
wall between them, so the far side ends up parallel to where it was,
shifted by the offset.

Extends [[api/types/scene-object]].

## Methods

### `angle()`

Sets the angle of both bends. 90 (the default) makes a square step; a
smaller angle slopes the wall between them.

| Parameter | Type | Description |
| --- | --- | --- |
| `degrees` | `number` | More than 0 and at most 90. |

### `flip()`

Steps away from the face the line is drawn on instead of towards it.

### `keep()`

Sets which side of the line stays where it is. `"larger"` (the default)
keeps the side with more material; `"other"` keeps the other one.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"larger"` \| `"other"` | `"larger"` or `"other"`. |

### `measure()`

Sets what the offset is measured between. `"inside"` (the default):
the two skins that face each other across the step; `"outside"`: the
skins on the same side of the sheet, so the offset is how far the sheet
moves; `"overall"`: the two outermost skins.

| Parameter | Type | Description |
| --- | --- | --- |
| `measure` | `"inside"` \| `"outside"` \| `"overall"` | `"inside"`, `"outside"` or `"overall"`. |

### `fixedLength()`

Keeps the far side where it is seen square to the walls: material is
added and the flat pattern gets longer. By default material is
preserved: the flat pattern is unchanged and the far side comes closer.

### `radius()`

Sets the inside radius of both bends, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | Greater than 0. |

### `kFactor()`

Sets the K-factor of both bends, instead of the rules'.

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

Selects the faces of the jog's two bends, both sides of the sheet: four faces.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `fixedWall()`

Selects the wall on the side of the line that stayed, as one face of
the sheet: the skin on the side the line was drawn on, or the other
with `"back"`. After a jog the face the line was drawn on is three
faces on different planes; this names one of them, e.g. to sketch on.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"back"` | `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on. *(optional)* |

### `middleWall()`

Selects the wall between the jog's two bends: the skin on the side the
line was drawn on, or the other with `"back"`.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"back"` | `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on. *(optional)* |

### `farWall()`

Selects the wall beyond the jog, where it stepped to: the skin on the
side the line was drawn on, or the other with `"back"`.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `side` | `"back"` | `"back"` for the skin on the other side of the sheet; nothing for the side the line was drawn on. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
