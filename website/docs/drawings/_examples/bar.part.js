// @screenshot skip
import { configurations, extrude, line, param, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// A bar 50 long, with a row of its configurations table that makes it 100.
export const bar = part('Bar', () => {
  configurations({ Long: { Length: 100 } });
  const length = param('Length', 50);
  sketch('top', () => {
    const corners = [[0, 0], [length, 0], [length, 10], [0, 10]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  extrude(5);
});
