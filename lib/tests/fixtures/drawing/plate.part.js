import { circle, cut, extrude, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// A plate 80 long (X), 50 deep (Y) and 10 thick (Z) from the origin, a
// round boss 30 across standing 30 above the plate's underside at (25, 25),
// and a 12 mm hole through the plate at (60, 25). Each feature is named, so
// a drawing can reference it.
export const plate = part('Plate', () => {
  sketch('top', () => {
    const corners = [[0, 0], [80, 0], [80, 50], [0, 50]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  extrude(10).name('Base');

  sketch('top', () => {
    circle([25, 25], 30);
  });
  extrude(30).name('Boss');

  sketch('top', () => {
    circle([60, 25], 12);
  });
  cut(-10).name('Bore');
});
