---
id: api/region
title: region(name, ...entities) / far(entity) / crossing(a, b, n)
summary: Declares a named region of a sketch by the entities on its outer loop, for a 3D operation's .region(name); far() marks an entity the region lies on the far side of; crossing() names one corner of the region where several regions read the same.
tags: [api, 2d, region]
symbols: [region, far, crossing]
seeAlso: [api/extrude, api/cut, api/revolve, api/sweep, api/wrap, api/sketch]
---

# region / far / crossing

Imported from `fluidcad/core`. Written inside a sketch callback.

```ts
region(name: string, ...entities: IRegionTarget[])   // a named region of the sketch
far(entity: IRegionEdge)                              // the region lies on the entity's far side
crossing(a: IRegionEdge, b: IRegionEdge, n: number)   // a corner: the n-th point where a meets b, along a
```

A sketch whose shapes overlap has several closed regions. `region()` names
one by the sketch entities on its OUTER loop — the variables themselves,
not strings — and an operation on the sketch takes it with `.region(name)`.
Holes never take part: the ring inside `outer` is `region('ring', outer)`
however many circles sit inside it; each hole is a region of its own.

```js
const s = sketch('xy', () => {
  const outer = circle([0, 0], 60);
  const inner = circle([0, 0], 30);
  region('ring', outer);
  region('disc', inner);

  const a = circle([-20, 0], 80);
  const b = circle([20, 0], 80);
  region('lens', a, b);              // inside both
  region('crescent', a, far(b));     // inside a, outside b

  // a rectangle is four lines (closed and dimensioned with constraints)
  const bottom = line([0, 0], [40, 0]);
  const right = line([40, 0], [40, 20]);
  const top = line([40, 20], [0, 20]);
  const left = line([0, 20], [0, 0]);
  const split = line([20, -5], [20, 25]);
  region('leftHalf', bottom, top, left, split);        // left of split's own direction (it runs +y)
  region('rightHalf', bottom, right, top, far(split));
});
extrude(20, s).region('ring', 'lens');
```

`far(entity)` is the one side marker: the region lies on the right of the
edge's own direction — outside a counter-clockwise circle. It is needed
only where two regions share the same entities (a lens and its crescents,
the halves of a disc a line cuts). The dialog's region picker writes it
automatically.

Entities: any sketch entity statement (`line`, `circle`, `arc`,
`project`, `offset`, …), or one edge of a statement that draws several —
`p.ref(2)` for a projection, and for any other statement `s.edge(i)`, its
i-th edge counted from 0. A bare statement stands for every edge of it on
the region; where several regions differ only in which edge of one
statement bounds them, one telling edge is the whole declaration:

```js
const s = sketch('xy', () => {
  const c = circle([30, 0], 10);
  const cp = copy('circular', [0, 0], { count: 4, offset: 90 }, c);   // three more circles, one statement
  region('second', cp.edge(1));      // the second copy; region('any', cp) fits all three and errors
});
extrude(10, s).region('second');
```

The candidates in a feature's error read `copy#1.e2`: `e<n>` counts from 1,
so that edge is `cp.edge(1)`.

`crossing(a, b, n)` names one corner of the region: the `n`-th point where
`a` meets `b`, counted from 1 along `a` — through the edges of `a` in the
order they were built, each in its own direction. It is needed only where
several regions have the same entities, on the same sides, in the same
order; a declaration takes one at most, and `a` and `b` are the entities
themselves, never `far()`:

```js
const s = sketch('xy', () => {
  const l = line([-100, 0], [100, 0]);
  // weaves across the line six times: three bumps above it, two below
  const sp = spline([-90, -20], [-60, 20], [-30, -20], [0, 20], [30, -20], [60, 20], [90, -20]);
  region('firstBump', l, far(sp), crossing(l, sp, 1));   // all three bumps read `l, far(sp)`
  region('lastBump', l, far(sp), crossing(l, sp, 5));    // corners 5 and 6 are the last bump's
});
extrude(10, s).region('firstBump', 'lastBump');
```

The count follows the geometry: it holds through dimension edits and
entities drawn elsewhere, and shifts when an edit makes `a` and `b` meet
more or fewer times before that corner — the declaration then names the
neighbouring region, or the feature reports the corner gone. Along a full
circle it also shifts when a meeting passes the circle's start point, so
count along a line, an arc, a spline or an ellipse where the corner has
one. The dialog's region picker writes `crossing()` only for a region that
needs it.

A declaration is topological: it survives dimension edits, dragged
geometry, unrelated entities added or removed, and holes cut into the
region. Deleting an entity it names is a compile error at the declaration.
When the entities bound more than one region the consuming feature errors
and lists the candidates with their `far()` markers (candidates that read
exactly the same need a `crossing()`); when the region's
boundary was redrawn it takes the region keeping most of the declared
boundary, or errors naming the nearest. A `.region()` with no names on the
operation builds nothing and lists every region in the feature's `regions`
parameter, with the name of the declaration describing each.
