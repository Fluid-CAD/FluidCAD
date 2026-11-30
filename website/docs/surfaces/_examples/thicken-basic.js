// @screenshot hideGrid
import { sketch, line, arc, extrude, thicken } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';

// An open profile: a line, an arc and a line drawn end to end.
const profile = sketch('xy', () => {
  const a = line([0, 0], [30, 0]);
  const b = arc([30, 0], [50, 20], [30, 20]);
  const c = line([50, 20], [50, 45]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  tangent(a, b);
  tangent(b, c);
  horizontal(a);
  vertical(c);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 30);
  radius(b, 20);
  distance(c.start(), c.end(), 25);
});

// Extrude on its Surface tab: the three curves swept 25 up, nothing filled.
// The result is a surface of three faces with no thickness.
const ribbon = extrude(25, profile).surface();

// Surfaces › Thicken: the surface given a 2 mm wall. A positive thickness
// grows along the surface's normal, here to the left of each curve as it was
// drawn, seen from above: into the bend. The solid takes the surface's place,
// so from here on `ribbon` names the solid.
// highlight-next-line
thicken(2, ribbon);
