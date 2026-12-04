// @screenshot hideGrid view top
import { sketch, line, arc } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';

// An open profile: a line, an arc and a line drawn end to end. Nothing
// closes it, so it encloses no region and a solid has nothing to fill.
sketch('xy', () => {
  const a = line([0, 0], [30, 0]);
  const b = arc([30, 0], [50, 20], [30, 20]);
  const c = line([50, 20], [50, 45]);
  // Coincident joins the three into one chain; tangent makes the arc leave
  // each line smoothly.
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  tangent(a, b);
  tangent(b, c);
  horizontal(a);
  vertical(c);
  // One fixed point and three sizes: the profile is fully constrained.
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 30);
  radius(b, 20);
  distance(c.start(), c.end(), 25);
});
