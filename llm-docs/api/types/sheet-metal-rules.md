---
id: api/types/sheet-metal-rules
title: SheetMetalRules
summary: "The rules the sheet metal tools of a part share: the sheet's thickness, the inside bend radius, the K-factor, the reliefs and the minimal gap."
tags: [api, type, interface]
symbols: [SheetMetalRules, ISheetMetalRules]
seeAlso: [api/types/scene-object]
---
# SheetMetalRules

```ts
interface SheetMetalRules extends SceneObject {
  radius(radius: number): this;
  kFactor(kFactor: number): this;
  relief(type: "rectangle" | "obround" | "tear"): this;
  reliefSize(size: { depth?: number; width?: number; }): this;
  cornerRelief(type: "square" | "round" | "closed"): this;
  gap(gap: number): this;
}
```

The rules the sheet metal tools of a part share: the sheet's thickness,
the inside bend radius, the K-factor, the reliefs and the minimal gap.
Made by `sheetMetal()`; it builds nothing. A tool uses the nearest
`sheetMetal()` before it in the same part.

Extends [[api/types/scene-object]].

## Methods

### `radius()`

The inside radius of every bend. Default: the thickness.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | The inside bend radius, greater than 0. |

### `kFactor()`

Where through the thickness the layer that keeps its length in a bend
lies: 0 is the inside face, 1 the outside face. The flat length of a
bend is `angle × (radius + kFactor × thickness)`. Default 0.45.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | A number from 0 to 1. |

### `relief()`

The shape of the cut made at the end of a bend that is narrower than
its edge. Default `"rectangle"`.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"rectangle"` \| `"obround"` \| `"tear"` | `"rectangle"`, `"obround"` (a rounded end) or `"tear"` (a slit with no width). |

### `reliefSize()`

The size of a bend relief; a value left out keeps its default.

| Parameter | Type | Description |
| --- | --- | --- |
| `size` | `{ depth?: number; width?: number; }` | `depth`: how far the relief runs past the bend, 0 or more (default: half the bend radius). `width`: its width, greater than 0 (default: the thickness). |

### `cornerRelief()`

The shape of the cut made where two or more bends meet. Default `"square"`.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"square"` \| `"round"` \| `"closed"` | `"square"`, `"round"` or `"closed"` (the walls brought together, the minimal gap apart). |

### `gap()`

The gap left between two walls that would otherwise touch: at a mitred
corner, at a rip, in a closed hem. Default 0.1 mm.

| Parameter | Type | Description |
| --- | --- | --- |
| `gap` | `number` | The gap, greater than 0. |

## Inherited

From [[api/types/scene-object]]: `name()`
