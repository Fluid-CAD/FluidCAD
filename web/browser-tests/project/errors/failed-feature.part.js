// The fillet cannot be built: it carries the error, and what follows is built
// all the same.
import { circle, cylinder, extrude, fillet, part, sketch } from 'fluidcad/core';

export const block = part('Block', () => {
  sketch('xy', () => {
    circle([0, 0], 20);
  });
  const body = extrude(5);
  fillet(40, body.endEdges());
  cylinder(2, 12);
});
