---
id: api/types/draft
title: Draft
summary: "A draft: faces tilted by an angle about a neutral plane, flaring outward along the pull direction for a positive angle and inward for a negative one."
tags: [api, type, interface]
symbols: [Draft, IDraft]
seeAlso: [api/draft, api/types/scene-object]
---
# Draft

```ts
interface Draft extends SceneObject {
  // No own methods — see Inherited below.
}
```

A draft: faces tilted by an angle about a neutral plane, flaring outward
along the pull direction for a positive angle and inward for a negative
one. Created with `draft(angle, ...faces)`, or
`draft(angle, { neutral, pull }, ...faces)` to name the plane the draft
hinges on and the direction it pulls along; left out, both are read off
the drafted faces — the neutral plane at their foot, the pull direction
the one they were swept along. A draft the kernel cannot build is a build
error on the draft, and leaves the solid as it was.

Extends [[api/types/scene-object]].

## Inherited

From [[api/types/scene-object]]: `name()`
