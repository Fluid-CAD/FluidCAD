// @screenshot skip
import { circle, cut, expose, extrude, fillet, line, part, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';
import { edge } from 'fluidcad/filters';

// A stepped block, drawn in the front plane and 60 deep: a base 100 long
// and 12 thick, a pad 40 long standing 30 high at its left end, and a ramp
// from the pad's top down to the base at 45°.
export const block = part('Block', () => {
  sketch('front', () => {
    const corners = [[0, 0], [100, 0], [100, 12], [58, 12], [40, 30], [0, 30]];
    const sides = corners.map((corner, i) => line(corner, corners[(i + 1) % corners.length]));
    sides.forEach((side, i) => coincident(side.end(), sides[(i + 1) % sides.length].start()));
    fix(sides[0].start(), [0, 0]);
  });
  // Each feature is named: a drawing references it by that name.
  const body = extrude(60).symmetric().name('Body');

  // The two upright corners at the base's right end, rounded to 10.
  fillet(10, body.startEdges(edge().line(12)), body.endEdges(edge().line(12))).name('Round');

  // A 12 mm bore through the pad …
  sketch('top', () => {
    circle([20, 0], 12);
  });
  const bore = cut(-30).name('Bore');

  // … with a 22 mm counterbore 8 deep from underneath.
  sketch('top', () => {
    circle([20, 0], 22);
  });
  cut(-8).name('Counterbore');

  // Two 8 mm holes through the base.
  sketch('top', () => {
    circle([80, 18], 8);
    circle([80, -18], 8);
  });
  cut(-12).name('Holes');

  // The bore, published under a name of its own: a drawing reads it with
  // view.exposed('bore'). Written last, so it is the bore as the finished
  // part has it, after the counterbore cut into it.
  expose('bore', bore.internalFaces());
});
