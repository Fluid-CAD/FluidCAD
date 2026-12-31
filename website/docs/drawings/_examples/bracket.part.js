// @screenshot skip
import { circle, cut, extrude, fillet, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// An angle bracket: a foot 60 long (X) and 8 thick with a wall 30 high (Z)
// at its left end, 40 deep (Y, 20 either side of the origin), a 12 mm hole
// through the foot, and the top of the wall rounded.
export const bracket = part('Bracket', () => {
  sketch('front', () => {
    const corners = [[0, 0], [60, 0], [60, 8], [8, 8], [8, 30], [0, 30]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
    fillet(3, sides[4], sides[5]);
  });
  extrude(40).symmetric();

  sketch('top', () => {
    circle([40, 8], 12);
  });
  cut(-8);
}).material('fluidcad-aluminum-6061');   // the title block states the material and the mass
