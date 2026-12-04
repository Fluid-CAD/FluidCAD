// @screenshot hideGrid
import { circle, loft, plane, sketch } from 'fluidcad/core';
import { diameter, fix } from 'fluidcad/constraints';

// A Ø40 circle on the ground plane and a Ø60 circle 60 above it.
const ringLow = sketch('xy', () => {
  const c = circle([0, 0], 40);
  fix(c.center(), [0, 0]);
  diameter(c, 40);
});
const ringHigh = sketch(plane('xy', { offset: 60 }), () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});

// The Surface tab writes .surface(): the wall of the flared tube the two
// circles bound, open at both ends — no caps.
// highlight-next-line
const wall = loft(ringLow, ringHigh).surface()
