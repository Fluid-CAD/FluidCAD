---
id: api/draft
title: draft(angle, { neutral?, pull? }?, ...faces?)
summary: Applies a draft angle to selected faces — tilts them about a neutral plane, outward (positive) or inward (negative) along a pull direction.
tags: [api, 3d, modifier]
symbols: [draft]
seeAlso: [api/extrude, api/shell, api/plane, api/axis, concepts/custom-features, api/feature]
---

# draft

Imported from `fluidcad/core`.

```ts
draft(angle)                                        // uses last selection
draft(angle, ...selections)
draft(angle, { neutral?, pull? }, ...selections)    // name the hinge plane / the pull direction
```

Returns `Draft`. Tilts the selected faces by `angle` degrees. Use it for
mold-release surfaces or any side wall that needs a taper distinct from
its base extrusion.

Two things decide what a draft does to a face:

- The **neutral plane** is the hinge: each drafted face keeps the line it
  crosses that plane on, and tilts about it.
- The **pull direction** gives the angle its sign: with a positive angle a
  face leans outward (toward its outward normal) the further it goes along
  the pull direction, with a negative one inward. A positive draft hinged at
  the bottom of a block widens its top; hinged at the top, it narrows its
  bottom. On the inner wall of a pocket or a rib, outward is into the
  opening: a positive draft thickens the wall going along the pull.

Left out, both are read off the faces being drafted, per solid:

- **Pull direction**: the direction the faces were extruded along — a
  cylindrical face's axis, else the direction two non-parallel planar faces
  share — pointing along its dominant positive world axis (a model standing
  on `xy` is pulled along +Z, one standing on `xz` along +Y). Faces that
  say nothing (one planar face, or parallel ones) are pulled along +Z, or
  along +Y when they lie nearer to horizontal than to vertical.
- **Neutral plane**: perpendicular to the pull direction at the lowest
  reach of the drafted faces along it. For the side faces of a block that
  is the block's bottom; for a rib or a boss standing on a plate it is the
  rib's own root, not the plate's underside.

Name them when the default is not the hinge you want:

```ts
draft(3, { neutral: plate.endFaces() }, rib.sideFaces());   // hinge on a planar face; pull along its outward normal
draft(3, { neutral: plane("xy", 25) }, rib.sideFaces());    // hinge on a plane; pull along its normal
draft(3, { neutral: "xy", pull: "z" }, rib.sideFaces());    // origin plane and world axis by name
draft(3, { pull: axis("y") });                              // last selection, pulled along Y
```

`neutral` takes a `plane()`, an origin plane name, or a planar face
selection; the draft pulls along that plane's normal (a face's outward
normal) unless `pull` — an `axis()`, a world axis name, or a straight edge
selection — names another direction. For a feature that grows toward a
negative world axis (a rib hanging below a plate, a boss extruded along
−Y), the default hinge is its free end: pass the face it stands on as
`neutral` to hinge at its root.

A draft the kernel cannot build is a build error on the draft, and the
solid stays as it was: `draft: the kernel could not build a draft of -8° on
the 1 selected face(s). The angle may be too large for the wall — tilted
that far, a face would pass through the one opposite it — or the faces are
not parallel to the pull direction. The solid was left undrafted.` Use a
smaller angle, move the neutral plane, or draft the other way.

Drafting one face of a tangent chain (an arc wall and the flat walls
running off it) drafts the whole chain.

`draft()` works on solids. A selection that holds a face of a surface (an
imported STEP surface from [[api/load]]) is a build error: `draft:
selection 1 holds a surface face; draft works on solids.` Scope an unscoped
face filter with `.ofSolid()` ([[api/face-filter]]).

For draft applied during the pull itself, reach for
`extrude(d).draft(angle)` — the inline form is usually less plumbing.

## Example

```fluid.js
import { draft, extrude, line, origin, sketch, xAxis, yAxis } from "fluidcad/core";
import { coincident, distance, horizontal, symmetric, vertical } from "fluidcad/constraints";

sketch("xy", () => {
  const b = line([-40, -25], [40, -25]);
  const r = line([40, -25], [40, 25]);
  const t = line([40, 25], [-40, 25]);
  const l = line([-40, 25], [-40, -25]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(t);
  vertical(l);
  symmetric(b.start(), b.end(), yAxis());   // bottom side centred on Y (and horizontal)
  symmetric(r.start(), r.end(), xAxis());   // right side centred on X (and vertical)
  distance(b.start(), b.end(), 80);
  distance(r.start(), r.end(), 50);
});
const e = extrude(30);
draft(5, e.sideFaces());
```

See [[api/extrude]] for inline draft and [[api/shell]] for hollowing.

`draft()` is the engine's own feature written on the base a custom feature
extends (`Feature` from `fluidcad/sdk`, as a modifier) with metadata
(`['angle', { neutral: 'neutral', pull: 'pull' }, '...faces']` is its call
shape), so its toolbar dialog — with a Neutral plane and a Pull direction
picker — preview and row edits are the ones every custom feature gets. See
[[concepts/custom-features]].
