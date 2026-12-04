# Sketching: guesses versus constrained geometry

Read before the first sketch, or when a sketch solved somewhere you did not draw it.

## Every sketch is fully constrained

`sketch(plane, cb)` takes two arguments: the plane (or face) and the callback. There is no mode flag and no second kind of sketch. Inside the callback, primitives are drawn at rough **guess** positions; constraints state the relationships; the solver moves the geometry until every relationship holds exactly. That is the only way to write a sketch here, whether the numbers come from a datum at the origin or from a relationship to earlier geometry.

A coordinate literal is a guess, never the design. A loop of lines whose endpoints already touch looks like a finished profile, but nothing holds it: `circle([20, 0], 8)` with no constraint on its center sits at `[20, 0]` only until a neighbouring entity, a parameter or a face plane origin moves it. So every sketch gets the full treatment: `coincident` at each corner, `horizontal` / `vertical` / `parallel` / `tangent` for the directions, `fix` or a datum (`origin()`, `xAxis()`, `yAxis()`) or a projected reference to pin it to the plane, and a `distance` / `radius` / `diameter` / `angle` for every size, until the solver reports it fully constrained (the viewport badge turns green). Leaving a sketch under-constrained is a defect, not a shortcut.

## The datums

Every sketch carries `origin()`, `xAxis()` and `yAxis()` (imported from `fluidcad/core`, called inside the callback). Constrain against them instead of fixing arbitrary points: `coincident(c.center(), origin())`, `collinear(xAxis(), l)`, `symmetric(a, b, yAxis())`. They are also the sketch's own directions for `mirror()` and `copy("linear", …)` inside the sketch; a bare `"x"` there is the world X axis.

## Fully constraining a profile

The canonical rectangle: four lines joined with `coincident` at the corners, `horizontal` / `vertical` on the sides, one `fix` to pin the sketch to the plane, two `distance` constraints for width and height.

```fluid.js
import { sketch, line, extrude } from "fluidcad/core";
import { coincident, horizontal, vertical, fix, distance } from "fluidcad/constraints";

const plateW = 80;
const plateH = 50;

sketch("xy", () => {
  const b = line([0, 0], [plateW, 0]);
  const r = line([plateW, 0], [plateW, plateH]);
  const t = line([plateW, plateH], [0, plateH]);
  const l = line([0, plateH], [0, 0]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [0, 0]);
  distance(b.start(), b.end(), plateW);
  distance(r.start(), r.end(), plateH);
});
extrude(6);
```

The solver's verdict (fully constrained, remaining degrees of freedom, conflicts, redundant constraints) is rendered in the viewport per sketch: green means locked, red means conflicting. A `screenshot` of the sketch state (roll back to the sketch's index; `showDimensions` and `showPositional` are on by default) shows it.

## What the solver does with a circle

- **Center.** Unconstrained, it stays at the guess. Pin it with `coincident(c.center(), origin())`, `concentric(c, bore)`, `distance(l.start(), c.center(), 60, 'x')`, or `horizontal(big.center(), small.center())` plus a center distance.
- **Size.** `circle(center, diameter)` takes a diameter. Dimension with `diameter(c, v)` or `radius(c, v)`; the literal alone is a guess the solver may keep or change.
- **Distances to a circle** measure to the near side of the circumference by default; chain `.max()` for the far side, or dimension `c.center()` for a center distance.

## Dimension labels are not yours to place

A dimension statement may carry `.labelAt(u, v)`, as in `distance(a, b, 100).labelAt(0, -12)`. It is where the value is drawn, written when someone places a dimension as they draw it in the sketcher or drags it afterwards, and it changes nothing about the solve or the geometry. Do not add it to dimensions you write: the automatic layout places every value. When you edit a statement that has one, keep it, including when you change the value in front of it.

## Guesses pick the branch

A circle tangent to a line can rest on either side; an angle can open either way. The solver converges to the solution nearest the guesses, so draw the guess roughly on the side you mean. Precision is the solver's job; side is yours. `angle(a, b, deg)` is counterclockwise from `a` to `b` and orients each line toward its end unless you pass an endpoint accessor; there are no negative angles.

## Sketching on a face

The face plane's origin is not guaranteed to be the face centroid, and its in-plane axes come from the face normal alone (Y is world +Z projected onto the face; on a horizontal face, +Y). Bring the face in as a fixed reference and constrain against it:

```fluid.js
import { sketch, line, circle, extrude, cut, project } from "fluidcad/core";
import { coincident, horizontal, vertical, fix, distance, concentric } from "fluidcad/constraints";

sketch("xy", () => {
  const b = line([0, 0], [60, 0]);
  const r = line([60, 0], [60, 40]);
  const t = line([60, 40], [0, 40]);
  const l = line([0, 40], [0, 0]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [0, 0]);
  distance(b.start(), b.end(), 60);
  distance(r.start(), r.end(), 40);
  circle([30, 20], 12);
});
const block = extrude(15);

// Counterbore on the top face, concentric with the through-hole.
sketch(block.endFaces(), () => {
  const bore = project(block.endFaces()).guide();
  const cb = circle([0, 0], 20);
  concentric(cb, bore.ref(1));
});
cut(4);
```

A fastener hole with its counterbore is one statement with `hole()`: `hole('M6', s.geometries.c.center()).counterbore()` reads the clearance diameter and the socket-head counterbore from the tables, so the sketch above only needs the circle's centre. Sketch and `cut()` the recess yourself when the drawing gives a shape the tables do not.

`project(...)` registers as a fixed reference the solver never moves; `.ref(i)`, `.start()`, `.end()` and `.center()` pick one edge of it. Check which index is the hole by rolling back to the sketch and taking a screenshot, or by `resolve_selection` on `edge().circle(12)` at the face.

## Keep sketches small

One sketch per feature idea. A sketch holding the outline, the holes and the slots collapses them into geometry nothing downstream can select individually; separate sketches give separate features, each with its own faces and edges for filters. A sketch used by two features is passed by variable to both (`extrude(20, s)`, `cut(5, s)`); its first consumer hides it, nothing removes it.

## Picking a region of an overlapping sketch

Shapes that cross each other cut the plane into several regions; by default an operation takes them all (nested shapes as holes). To take particular ones, declare each region inside the sketch with `region(name, ...entities)` — the entities on its outer loop, passed as the variables themselves — and name it on the operation with `.region(name)`. Wrap an entity in `far()` when the region lies on its far side (outside a circle, right of a line's direction).

```js
const s = sketch('xy', () => {
  const outer = circle([0, 0], 60);
  const inner = circle([0, 0], 30);
  region('ring', outer);              // the ring: its outer loop is `outer`, `inner` is its hole
  region('disc', inner);              // the disc

  const a = circle([-20, 0], 80);
  const b = circle([20, 0], 80);
  region('lens', a, b);               // inside both
  region('crescent', a, far(b));      // inside a, outside b

  const bottom = line([0, 0], [40, 0]);   // a rectangle is four lines
  const right = line([40, 0], [40, 20]);
  const top = line([40, 20], [0, 20]);
  const left = line([0, 20], [0, 0]);
  region('inside', bottom, right, top, left);   // every line on the region's outer loop
});
extrude(20, s).region('ring', 'lens');
```

A declaration is topological — no coordinate in it — so it survives dimension edits, dragged geometry, and unrelated entities added or removed. Holes never count. When the entities you list bound more than one region (two overlapping circles: `region('x', a)` fits the lens and a crescent), the feature errors and lists the candidates with their `far()` markers — copy the one you mean.

Two more forms, for regions the entities and sides alone do not pin:

- **One edge of a statement that draws several** — `s.edge(i)`, the statement's i-th edge, counted from 0. The candidates in the error read `copy#1.e2`: `e<n>` counts from 1, so that one is `cp.edge(1)`. One telling edge is the whole declaration: `region('second', cp.edge(1))` for the second instance of a `copy()` of a circle; an outline of a `text()` is named the same way, by one of its edges, with the index and the side the error's candidates show. A `rect()` names its edges `r.top()`, `r.right()`, …; a projection `p.ref(i)`.
- **A corner** — `crossing(a, b, n)`, at most one per declaration: the region has, for a corner, the n-th point where `a` meets `b`, counted from 1 along `a` (through its edges in build order, each in its own direction). Needed only when the error lists candidates that read exactly the same — a spline `sp` weaving across a line `l` cuts off several cells that are all `l, far(sp)`: `region('bump', l, far(sp), crossing(l, sp, 3))`. Count along a line, arc, spline or ellipse rather than a full circle (a circle's count shifts when a crossing passes its start point), and check the result with a screenshot: the count shifts if a later edit changes how often the two curves meet before that corner. A `.region()` call with no names builds nothing and lists every region in the feature's `regions` parameter (`get_scene_summary`), each with the name of the declaration that describes it when one exists.
