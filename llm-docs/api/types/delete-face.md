---
id: api/types/delete-face
title: DeleteFace
summary: "What `deleteFace(...faces)` returns: the bodies it changed, in place in the model's history, and the faces and edges the deletion made."
tags: [api, type, interface]
symbols: [DeleteFace, IDeleteFace]
seeAlso: [api/types/scene-object]
---
# DeleteFace

```ts
interface DeleteFace extends SceneObject {
  mode(value: "heal" | "cap" | "open"): this;
  capFaces(...args: (number | FaceFilter)[]): ISelection;
  boundaryEdges(...args: (number | EdgeFilter)[]): ISelection;
}
```

What `deleteFace(...faces)` returns: the bodies it changed, in place in
the model's history, and the faces and edges the deletion made.

Extends [[api/types/scene-object]].

## Methods

### `mode()`

What happens to the gap the faces leave:

- `'heal'` (the default): the faces around it are extended until they
  close it, and the body is what it would have been without the
  feature. Select the whole feature — every face of the fillet, hole,
  boss or pocket — or the neighbours cannot meet and the statement is
  refused, naming how many faces could not be removed. Solids only.
- `'cap'`: each opening is closed with one new face through its rim:
  its plane where the rim is flat, else a surface fitted to it. A solid
  stays a solid, a surface a surface.
- `'open'`: nothing replaces the faces. A solid becomes a surface; a
  surface may fall into several.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `"heal"` \| `"cap"` \| `"open"` | `'heal'`, `'cap'` or `'open'`. |

### `capFaces()`

Selects the new faces closing the openings, one per opening, in
`'cap'` mode; nothing in the other modes.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Numeric indices or FaceFilterBuilder instances to filter the selection. *(optional)* |

### `boundaryEdges()`

Selects the rim the deleted faces leave, in `'open'` mode: every edge
of the result that bounded a deleted face. Nothing in the other modes.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `EdgeFilter`)[] | Numeric indices or EdgeFilterBuilder instances to filter the selection. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
