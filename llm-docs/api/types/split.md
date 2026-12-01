---
id: api/types/split
title: Split
summary: "A split — what `split()` returns."
tags: [api, type, interface]
symbols: [Split, ISplit]
seeAlso: [api/split, api/plane, api/types/scene-object]
---
# Split

```ts
interface Split extends SceneObject {
  getPlane(): Plane;
  front(...args: (number | FaceFilter)[]): ISelection;
  back(...args: (number | FaceFilter)[]): ISelection;
  faces(...args: (number | FaceFilter)[]): ISelection;
}
```

A split — what `split()` returns. The pieces it made of the bodies its
cut divided — solids, and surfaces it was given as targets — are its
shapes (only the side `keep` keeps); a feature naming the split as a
target reads all of them. The cut is a plane, the sheet a sketched edge
sweeps, a surface, or a curve lying on the surfaces it cuts.

One piece is named through its side: `front()` and `back()` are the
faces of the pieces on each side of the cut, `faces()` those of every
piece — every face of each piece, so a feature given one of them reads
whole pieces (`thicken(2, sp.back())` uses up the back piece alone, the
front one stays with the split). An index or a face filter narrows a
side to the piece meant when it holds several
(`sp.front(face().smallest())`). They read the pieces as the split made
them: a piece a later feature reshapes or moves is that feature's to
name.

Extends [[api/types/scene-object]].

## Methods

### `getPlane()`

The cut plane as built (origin, normal, x-direction); null when the cut is no plane — the curved sheet a sketched curve sweeps, a surface, or a curve.

**Returns**: [[api/types/plane]].

### `front()`

The faces of the pieces kept on the front side of the cut — the side
the plane's normal, a sketched edge's or a curve's right, or a cutting
surface's normals point to. With no argument, every face of every
such piece; none when `keep` dropped that side.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices into the side's faces, or face filters to narrow them by. *(optional)* |

### `back()`

The faces of the pieces kept on the back side of the cut, as `front()`
reads the front.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices into the side's faces, or face filters to narrow them by. *(optional)* |

### `faces()`

The faces of every piece the split kept, the front side's first. With
no argument, all of them.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices, or face filters to narrow the faces by. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
