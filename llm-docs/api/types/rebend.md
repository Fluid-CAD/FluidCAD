---
id: api/types/rebend
title: Rebend
summary: "The bends of an `unbend()` folded back: what `rebend()` makes."
tags: [api, type, interface]
symbols: [Rebend, IRebend]
seeAlso: [api/types/scene-object]
---
# Rebend

```ts
interface Rebend extends SceneObject {
  // No own methods — see Inherited below.
}
```

The bends of an `unbend()` folded back: what `rebend()` makes. It folds
them back as the unbend recorded them — the same axis, radius, angle,
direction and K-factor — with what was cut through the strips between.

Extends [[api/types/scene-object]].

## Inherited

From [[api/types/scene-object]]: `name()`
