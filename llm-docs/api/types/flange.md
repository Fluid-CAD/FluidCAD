---
id: api/types/flange
title: Flange
summary: "A wall bent up from a straight edge of a sheet metal part: what `flange()` makes."
tags: [api, type, interface]
symbols: [Flange, IFlange]
seeAlso: [api/types/scene-object]
---
# Flange

```ts
interface Flange extends SceneObject {
  angle(degrees: number): this;
  flip(): this;
  position(position: "material-inside" | "material-outside" | "bend-outside"): this;
  from(reference: "outer" | "inner" | "bend"): this;
  upTo(target: SceneObject | PlaneLike): this;
  radius(radius: number): this;
  kFactor(kFactor: number): this;
  width(width: number): this;
  offset(offset: number, from?: "start" | "end"): this;
  inset(fromStart: number, fromEnd: number): this;
  relief(type: "rectangle" | "obround" | "tear", size?: { depth?: number; width?: number; }): this;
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

A wall bent up from a straight edge of a sheet metal part: what `flange()`
makes. A bend of the rules' radius joins it to the wall the edge is on,
which is trimmed back so the bend fits where `.position()` puts the
flange. Narrower than its edge (`.width()`, `.inset()`), it gets a bend
relief at each end of its bend that stops inside the wall.

Extends [[api/types/scene-object]].

## Methods

### `angle()`

Sets how far the wall turns from the wall it grows from. 90 (the
default) is square to it; a smaller angle leans outward, a larger one
back over the wall.

| Parameter | Type | Description |
| --- | --- | --- |
| `degrees` | `number` | More than 0 and less than 180. |

### `flip()`

Bends to the other side of the sheet. Without it the flange bends
towards the face the picked edge belongs to: the top edge bends up, the
bottom edge down.

### `position()`

Sets where the flange sits relative to the plane of the wall's edge.
`"material-inside"` (the default) keeps the flange inside that plane,
so the part gets no longer: the wall is trimmed back by the bend's
outside setback. `"material-outside"` puts the flange's inner face on
the plane. `"bend-outside"` starts the bend on the edge and leaves the
wall untouched: the part grows by the radius and the thickness.

| Parameter | Type | Description |
| --- | --- | --- |
| `position` | `"material-inside"` \| `"material-outside"` \| `"bend-outside"` | `"material-inside"`, `"material-outside"` or `"bend-outside"`. |

### `from()`

Sets what the length is measured from: `"outer"` (the default) is the
corner the outside faces of the two walls would make, `"inner"` the
corner of their inside faces, `"bend"` the end of the bend. Past 90°
the two corners are taken at the supplementary angle.

| Parameter | Type | Description |
| --- | --- | --- |
| `reference` | `"outer"` \| `"inner"` \| `"bend"` | `"outer"`, `"inner"` or `"bend"`. |

### `upTo()`

Ends the wall on a target instead of at a length: `flange(edge).upTo(target)`.

| Parameter | Type | Description |
| --- | --- | --- |
| `target` | [[api/types/scene-object]] \| [[api/types/plane-like]] | A flat face, a plane (`plane("xy", 30)`, or an origin plane by name: `"xy"`) or a vertex. |

### `radius()`

Sets the inside radius of this bend, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `radius` | `number` | Greater than 0. |

### `kFactor()`

Sets the K-factor of this bend, instead of the rules'.

| Parameter | Type | Description |
| --- | --- | --- |
| `kFactor` | `number` | Between 0 and 1. |

### `width()`

Makes the flange narrower than its edge. Alone, it is centred on the
edge; chain `.offset()` to place it from one end.

| Parameter | Type | Description |
| --- | --- | --- |
| `width` | `number` | The flange's width along the edge. |

### `offset()`

With `.width()`: the distance from an end of the edge to the flange.
The start of the edge is the end that keeps the wall on the left, seen
from the side the flange bends to.

| Parameter | Type | Description |
| --- | --- | --- |
| `offset` | `number` | The distance, 0 or more. |
| `from` | `"start"` \| `"end"` | `"start"` (the default) or `"end"`. *(optional)* |

### `inset()`

Leaves a distance at each end of the edge; the flange takes what
remains. Used instead of `.width()` and `.offset()`.

| Parameter | Type | Description |
| --- | --- | --- |
| `fromStart` | `number` | The distance from the edge's start. |
| `fromEnd` | `number` | The distance from the edge's end. |

### `relief()`

Sets the bend relief of this flange, instead of the rules': the cut at
each end of the bend that stops inside the wall.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"rectangle"` \| `"obround"` \| `"tear"` | `"rectangle"`, `"obround"` or `"tear"`. |
| `size` | `{ depth?: number; width?: number; }` | How far it runs past the bend (`depth`) and how wide it is (`width`); a tear has neither. *(optional)* |

### `miter()`

With several edges: whether the walls of two edges meeting at an
outside corner are trimmed to meet on the corner's bisector (on, the
default) or end square, the gap apart. Inside corners and edges on
opposite sides of the sheet always end square.

| Parameter | Type | Description |
| --- | --- | --- |
| `on` | `boolean` | `false` for square ends. *(optional)* |

### `gap()`

With several edges: the gap left between two walls that meet at a
corner, instead of the rules' minimal gap.

| Parameter | Type | Description |
| --- | --- | --- |
| `gap` | `number` | Greater than 0. |

### `cornerRelief()`

Sets the corner relief of this flange, instead of the rules': the cut
where its bend and a neighbouring bend meet at a corner of the wall —
another edge of this flange, or an earlier flange.

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | `"square"` \| `"round"` \| `"closed"` | `"square"`, `"round"` or `"closed"` (no cut: the mitre alone closes the corner). |

### `rules()`

Follows these rules instead of the nearest `sheetMetal()` before the
statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | What `sheetMetal()` returned. |

### `add()`

Joins the flange to the part its edge is on (the default).

### `'new'()`

Keeps the bend and the wall as a body of their own; the wall the edge
is on is still trimmed for them.

### `startFaces()`

Selects the new wall's face on the side the flange bends towards.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects the new wall's face on the outside of the bend.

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

Selects the two faces of the bend: inside, then outside.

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

Selects the two long edges of the wall's far end, where the next
flange or a hem goes: `endEdges(0)` on the side the flange bent
towards, `endEdges(1)` on the outside. With n edges, `endEdges(0)` to
`endEdges(n - 1)` are the inside ones, in the order of the edges, and
`endEdges(n)` to `endEdges(2n - 1)` the outside ones.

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
