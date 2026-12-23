import { chamfer, circle, cut, extrude, fillet, line, origin, part, sketch } from 'fluidcad/core';
import { coincident, diameter, distance, horizontal, midpoint, vertical } from 'fluidcad/constraints';
import { thickness, width } from './sizes.params.js';

export const bracket = part('Bracket', () => {
  sketch('xy', () => {
    const bottom = line([-40, -25], [40, -25]);
    const right = line([40, -25], [40, 25]);
    const top = line([40, 25], [-40, 25]);
    const left = line([-40, 25], [-40, -25]);
    coincident(bottom.end(), right.start());
    coincident(right.end(), top.start());
    coincident(top.end(), left.start());
    coincident(left.end(), bottom.start());
    horizontal(bottom);
    vertical(right);
    horizontal(top);
    vertical(left);
    midpoint(origin(), bottom.start(), top.start());
    distance(bottom.start(), bottom.end(), width);
    distance(right.start(), right.end(), 50);
  });
  const plate = extrude(thickness);
  fillet(8, plate.sideEdges());

  sketch(plate.endFaces(), () => {
    const c = circle([0, 0], 30);
    coincident(c.center(), origin());
    diameter(c, 30);
  });
  const boss = extrude(20);
  chamfer(2, boss.endEdges());

  sketch(boss.endFaces(), () => {
    const c = circle([0, 0], 16);
    coincident(c.center(), origin());
    diameter(c, 16);
  });
  cut();
});
