---
id: api/types/flat-pattern
title: FlatPattern
summary: "A `flatPattern()` statement: the choices a sheet metal part's flat pattern is made with."
tags: [api, type, interface]
symbols: [FlatPattern, IFlatPattern]
seeAlso: [api/types/scene-object]
---
# FlatPattern

```ts
interface FlatPattern extends SceneObject {
  part(body: SceneObject): this;
}
```

A `flatPattern()` statement: the choices a sheet metal part's flat
pattern is made with. It builds nothing.

Extends [[api/types/scene-object]].

## Methods

### `part()`

Names the sheet metal part the statement is about: needed when
`flatPattern()` is given no face and the file holds more than one
sheet metal part. With a face, the face must be on this part.

| Parameter | Type | Description |
| --- | --- | --- |
| `body` | [[api/types/scene-object]] | The feature that built the part, e.g. its first tab. |

## Inherited

From [[api/types/scene-object]]: `name()`
