// @screenshot hideGrid view iso-ftr
import { sketch, circle, ellipse, plane, loft, fill, thicken, origin } from 'fluidcad/core';
import { coincident, diameter, horizontal, radius } from 'fluidcad/constraints';

// The foot of the vase: a circle 40 across on the XY plane, centred on the
// origin. A closed sketch is a profile like any other: on the Surface tab
// only its curve is used, nothing is filled.
const base = sketch('xy', () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});

// The mouth: a plane 60 above XY, and on it an ellipse 70 by 40, centred
// on the origin, its long axis along X.
const top = plane('xy', 60);
const mouth = sketch(top, () => {
  const e = ellipse([0, 0], 35, 20);
  coincident(e.center(), origin());
  horizontal(e);
  radius(e, 35, 'x');
  radius(e, 20, 'y');
});

// Loft on its Surface tab, through the circle and then the ellipse: a
// free-form wall, open at both ends. Its rim is the two profiles: the circle
// at the start, the ellipse at the end.
const skin = loft(base, mouth).surface();

// Surfaces › Fill with the wall's bottom rim in Boundary: a flat face inside
// the circle. The rim is the wall's, so the fill joins it: one surface, a
// vase with its mouth still open. From here on `vase` names that surface.
const vase = fill(skin.startEdges());

// Surfaces › Thicken with the vase picked and a thickness of -2. The faces'
// normals point out of the vase, so a negative thickness grows the wall
// inward and the outside keeps the sketched sizes. The solid takes the
// surface's place.
// highlight-next-line
thicken(-2, vase);
