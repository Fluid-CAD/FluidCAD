---
id: api/types/unbend
title: Unbend
summary: "Bends of a sheet metal part laid flat: what `unbend()` makes."
tags: [api, type, interface]
symbols: [Unbend, IUnbend]
seeAlso: [api/types/scene-object]
---
# Unbend

```ts
interface Unbend extends SceneObject {
  fixed(face: SceneObject): this;
}
```

Bends of a sheet metal part laid flat: what `unbend()` makes. Each bend
becomes a flat strip as wide as its allowance, and the side beyond it
lies flat beside the strip, as in the flat pattern. `rebend()` folds the
bends back.

Extends [[api/types/scene-object]].

## Methods

### `fixed()`

Keeps another wall in place: the side of each bend holding this face
stays where it is, and the other side moves. By default the side
holding the part's first wall stays.

| Parameter | Type | Description |
| --- | --- | --- |
| `face` | [[api/types/scene-object]] | A face of a wall of the part. |

## Inherited

From [[api/types/scene-object]]: `name()`
