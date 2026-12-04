---
id: api/types/composite-curve
title: CompositeCurve
summary: "Several curves and edges joined into one curve object: `curve(...parts)`."
tags: [api, type, interface]
symbols: [CompositeCurve, ICompositeCurve]
seeAlso: [api/curve, api/bridge, api/sweep, api/loft, api/types/curve-result]
---
# CompositeCurve

```ts
interface CompositeCurve extends CurveResult {
  // No own methods — see Inherited below.
}
```

Several curves and edges joined into one curve object: `curve(...parts)`.
One curve per connected run of the parts, each walked from its first part,
the runs in the order of the first part of each; `edges()` lists the
edges in that order. It has no options beyond its arguments.

Extends [[api/types/curve-result]].

## Inherited

From [[api/types/curve-result]]: `edges()`, `start()`, `end()`

From [[api/types/scene-object]]: `name()`
