---
id: api/types/hem
title: Hem
summary: "The border of a wall folded back on itself along a straight edge: what `hem()` makes."
tags: [api, type, interface]
symbols: [Hem, IHem]
seeAlso: [api/types/scene-object]
---
# Hem

```ts
interface Hem extends SceneObject {
  type(type: "open" | "closed" | "teardrop" | "rolled"): this;
  gap(gap: number): this;
  radius(radius: number): this;
  angle(degrees: number): this;
  flip(): this;
  position(position: "inside" | "outside"): this;
  kFactor(kFactor: number): this;
  width(width: number): this;
  offset(offset: number, from?: "start" | "end"): this;
  inset(fromStart: number, fromEnd: number): this;
  relief(type: "rectangle" | "obround" | "tear", size?: { depth?: number; width?: number; }): this;
  miter(on?: boolean): this;
  rules(rules: SheetMetalRules): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  bendFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

The border of a wall folded back on itself along a straight edge: what
`hem()` makes. Its fold and, but for a roll, the flat it brings back over
the wall are swept along the edge as a flange's section is: the wall is
trimmed back so the fold stays inside the part (`.position("inside")`),
a hem narrower than its edge gets bend reliefs, and neighbouring edges
are mitred.

Extends [[api/types/scene-object]].

## Methods

### `type()`

Sets the shape of the fold. `"closed"` (the default) lies flat against
the wall, the rules' minimal gap from it; `"open"` keeps a gap (the
thickness, unless `.gap()` says); `"teardrop"` curls round a radius and
brings the flat back down to the wall; `"rolled"` is a curl with a
radius and an angle and no flat.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"open"` \| `"closed"` \| `"teardrop"` \| `"rolled"` | `"closed"`, `"open"`, `"teardrop"` or `"rolled"`. |

### `gap()`

Sets the distance between the wall and the returning flat — for a
teardrop, between the wall and the flat's end. Defaults to the rules'
minimal gap for a closed hem and a teardrop, the thickness for an open
hem. A closed or open hem folds round half the gap.

| Parameter | Type | Description |
| --- | --- | --- |
| `gap` | `number` | Greater than 0. |

### `radius()`

Sets the inside radius of a teardrop's or a roll's curl. A teardrop
defaults to the rules' bend radius; a rolled hem needs one.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | Greater than 0. |

### `angle()`

Sets how far a rolled hem turns.

| Parameter | Type | Description |
| --- | --- | --- |
| `degrees` | `number` | More than 180 and less than 360; 270 by default. |

### `flip()`

Folds to the other side of the sheet. Without it the hem folds towards
the face the picked edge belongs to: the top edge folds over the top.

### `position()`

Sets where the hem sits against the plane of the wall's edge.
`"inside"` (the default) keeps the part's size: the wall is shortened
so the outside of the fold lies on that plane. `"outside"` starts the
fold on the edge and adds it beyond.

| Parameter | Type | Description |
| --- | --- | --- |
| `position` | `"inside"` \| `"outside"` | `"inside"` or `"outside"`. |

### `kFactor()`

Sets the K-factor of this hem's bend, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | Between 0 and 1. |

### `width()`

Makes the hem narrower than its edge. Alone, it is centred on the
edge; chain `.offset()` to place it from one end.

| Parameter | Type | Description |
| --- | --- | --- |
| `width` | `number` | The hem's width along the edge. |

### `offset()`

With `.width()`: the distance from an end of the edge to the hem. The
start of the edge is the end that keeps the wall on the left, seen from
the side the hem folds to.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset` | `number` | The distance, 0 or more. |
| `from` | `"start"` \| `"end"` | `"start"` (the default) or `"end"`. *(optional)* |

### `inset()`

Leaves a distance at each end of the edge; the hem takes what remains.
Used instead of `.width()` and `.offset()`.

| Parameter | Type | Description |
| --- | --- | --- |
| `fromStart` | `number` | The distance from the edge's start. |
| `fromEnd` | `number` | The distance from the edge's end. |

### `relief()`

Sets the bend relief of this hem, instead of the rules': the cut at
each end of the fold that stops inside the wall.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"rectangle"` \| `"obround"` \| `"tear"` | `"rectangle"`, `"obround"` or `"tear"`. |
| `size` | `{ depth?: number; width?: number; }` | How far it runs past the fold (`depth`) and how wide it is (`width`); a tear has neither. *(optional)* |

### `miter()`

With several edges: whether the hems of two edges meeting at an outside
corner are trimmed to meet on the corner's bisector (on, the default)
or end square, the rules' minimal gap apart.

| Parameter | Type | Description |
| --- | --- | --- |
| `on` | `boolean` | `false` for square ends. *(optional)* |

### `rules()`

Follows these rules instead of the nearest `sheetMetal()` before the
statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | What `sheetMetal()` returned. |

### `startFaces()`

Selects the returning flat's face towards the wall.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects the returning flat's face away from the wall.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the narrow faces round the thickness: the far end and the two sides.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `bendFaces()`

Selects the two faces of the fold: inside, then outside.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects the edges of the start face, except the one at the far end.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects the two long edges of the hem's far end: `endEdges(0)` on the
inside of the fold, `endEdges(1)` on the outside. With n edges,
`endEdges(0)` to `endEdges(n - 1)` are the inside ones, in the order of
the edges, and `endEdges(n)` to `endEdges(2n - 1)` the outside ones.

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
