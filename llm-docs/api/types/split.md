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
  keep(value: "front" | "back" | "both"): this;
  front(...args: (number | FaceFilter)[]): ISelection;
  back(...args: (number | FaceFilter)[]): ISelection;
  faces(...args: (number | FaceFilter)[]): ISelection;
}
```

A split — what `split()` returns. Its targets decide what it does:
solids (or none, for every solid in scope) are cut into pieces; faces —
a face selection, a surface — are divided, a solid's in place and a
surface falling apart into surfaces where the cut parts it. What it made
are its shapes — the solid pieces, the solid with its faces divided, the
surfaces — less what `.keep()` dropped; a feature naming the split as a
target reads all of them. The cut is a plane, the surface a sketched
edge sweeps, a surface, or a curve lying on the faces it divides.

What it made is named by side: `front()` and `back()` are the faces on
each side of the cut, `faces()` all of them. Splitting solids, that is
every face of each piece, so a feature given one reads whole pieces;
dividing faces, the pieces of the target faces — for a surface split
whole, every face of each surface it fell into (`thicken(2, sp.back())`
uses up the back piece alone, the front one stays with the split). Only
whole pieces stand for themselves as another split's cut; a solid's
divided faces, or some faces of a surface, are faces, a flat set of them
read as its plane like any planar face selection. An index or a face
filter narrows a side to the face or piece meant
(`sp.front(face().smallest())`). They read what the split made as it
made it: a piece a later feature reshapes or moves is that feature's to
name.

Extends [[api/types/scene-object]].

## Methods

### `getPlane()`

The cut plane as built (origin, normal, x-direction); null when the cut is no plane — the curved surface a sketched curve sweeps, a surface, or a curve.

**Returns**: [[api/types/plane]].

### `keep()`

Which side of the cut stays: `'both'` (the default), `'front'` or
`'back'`. Splitting solids, the pieces on the other side are dropped;
dividing a surface's faces, the pieces of those faces on the other
side are removed and the rest regroups — a trim. A solid's faces keep
both sides: removing faces would open the solid, so a side kept there
is refused. `front` is the side the plane's normal, a sketched edge's
or a curve's right, or a cutting surface's normals point to.

    split('yz', body).keep('front');
    split(pc, s).keep('back');

Replaces the deprecated `{ keep }` options object; naming two different
sides through both is refused.

| Parameter | Type | Description |
| --- | --- | --- |
| `value` | `"front"` \| `"back"` \| `"both"` | `'both'`, `'front'` or `'back'`. |

### `front()`

The faces on the front side of the cut — the side the plane's normal, a
sketched edge's or a curve's right, or a cutting surface's normals
point to. Splitting solids, every face of each piece on the front;
dividing faces, the pieces of the target faces on the front (a target
face the cut never reached counts on the side of the pieces it joins).
With no argument, all of them; none when `.keep()` dropped that side.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices into the side's faces, or face filters to narrow them by. *(optional)* |

### `back()`

The faces on the back side of the cut, as `front()` reads the front.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices into the side's faces, or face filters to narrow them by. *(optional)* |

### `faces()`

Every face the split names, the front side's first: every face of
every piece splitting solids; every piece of the target faces dividing
faces, those the cut never reached last. With no argument, all of them.

**Returns**: `ISelection`.

| Parameter | Type | Description |
| --- | --- | --- |
| `...args` | (`number` \| `FaceFilter`)[] | Face indices, or face filters to narrow the faces by. *(optional)* |

## Inherited

From [[api/types/scene-object]]: `name()`
