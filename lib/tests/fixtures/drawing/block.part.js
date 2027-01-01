import { circle, cut, extrude, fillet, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';
import { edge } from 'fluidcad/filters';

// A stepped block, drawn in the front plane and 60 deep (Y, 30 either side
// of the origin): a base 100 long (X) and 12 thick, a pad 40 long standing
// 30 high at its left end, and a ramp from the pad's top down to the base
// at 45°. A 12 mm bore through the pad at (20, 0) with a 22 mm counterbore
// 8 deep from underneath, two 8 mm holes through the base at (80, ±18), and
// the two upright corners at the base's right end rounded to 10. Each
// feature is named, so a drawing can reference it.
export const block = part('Block', () => {
  sketch('front', () => {
    const corners = [[0, 0], [100, 0], [100, 12], [58, 12], [40, 30], [0, 30]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  const body = extrude(60).symmetric().name('Body');

  fillet(10, body.startEdges(edge().line(12)), body.endEdges(edge().line(12))).name('Round');

  sketch('top', () => {
    circle([20, 0], 12);
  });
  cut(-30).name('Bore');

  sketch('top', () => {
    circle([20, 0], 22);
  });
  cut(-8).name('Counterbore');

  sketch('top', () => {
    circle([80, 18], 8);
    circle([80, -18], 8);
  });
  cut(-12).name('Holes');
});
