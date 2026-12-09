---
id: api/types/tab
title: Tab
summary: "A flat wall of sheet metal: what `tab()` makes from a closed sketch profile, as thick as the part's rules say."
tags: [api, type, interface]
symbols: [Tab, ITab]
seeAlso: [api/types/scene-object]
---
# Tab

```ts
interface Tab extends SceneObject {
  flip(): this;
  symmetric(): this;
  region(...names: string[]): this;
  rules(rules: SheetMetalRules): this;
  add(): this;
  'new'(): this;
  scope(...objects: SceneObject[]): this;
  startFaces(...args: (number | FaceFilter)[]): ISelection;
  endFaces(...args: (number | FaceFilter)[]): ISelection;
  sideFaces(...args: (number | FaceFilter)[]): ISelection;
  bendFaces(...args: (number | FaceFilter)[]): ISelection;
  startEdges(...args: (number | EdgeFilter)[]): ISelection;
  endEdges(...args: (number | EdgeFilter)[]): ISelection;
  sideEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

A flat wall of sheet metal: what `tab()` makes from a closed sketch
profile, as thick as the part's rules say. It is added to the model like
an extrude's solid (`.add()`, the default), or kept apart (`.new()`).

Extends [[api/types/scene-object]].

## Methods

### `flip()`

Puts the thickness on the other side of the sketch plane. It has no
effect, and warns, when the sketch lies on a wall: the tab is then
added inside that wall's thickness.

### `symmetric()`

Puts half the thickness on each side of the sketch plane. It has no
effect, and warns, when the sketch lies on a wall.

### `region()`

Fills only the named regions of the sketch, by the names their
`region()` declarations gave them.

| Parameter | Type | Description |
| --- | --- | --- |
| `...names` | `string`[] | The names of the regions to fill. *(optional)* |

### `rules()`

Follows these rules instead of the nearest `sheetMetal()` before the
statement.

| Parameter | Type | Description |
| --- | --- | --- |
| `rules` | [[api/types/sheet-metal-rules]] | What `sheetMetal()` returned. |

### `add()`

Fuses the tab with the bodies it touches (the default). Use `.scope()`
to name the bodies it may fuse with.

### `'new'()`

Keeps the tab as a body of its own, even where it touches another.

### `scope()`

Limits the bodies the tab fuses with.

| Parameter | Type | Description |
| --- | --- | --- |
| `...objects` | [[api/types/scene-object]][] | The bodies it may fuse with. *(optional)* |

### `startFaces()`

Selects the tab's face on the sketch plane's side.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `endFaces()`

Selects the tab's face on the other side, the thickness away from the start face.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `sideFaces()`

Selects the narrow faces round the thickness: along the outline and round every hole.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `bendFaces()`

Selects the faces of the bends the statement built. A tab is flat and has none.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `startEdges()`

Selects the edges of the start face.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `endEdges()`

Selects the edges of the end face.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

### `sideEdges()`

Selects the edges that run through the thickness, between the start and the end face.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
