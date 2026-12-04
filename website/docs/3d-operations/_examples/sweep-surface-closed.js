// @screenshot hideGrid
import { arc, circle, line, sketch, sweep } from 'fluidcad/core';
import { coincident, diameter, fix, tangent } from 'fluidcad/constraints';

// The same path: a straight run bending upward through a tangent arc.
const path = sketch('xz', () => {
  const run = line([0, 0], [60, 0]);
  const bend = arc([60, 0], [90, 30], [60, 30]);
  fix(run.start(), [0, 0]);
  fix(run.end(), [60, 0]);
  coincident(run.end(), bend.start());
  tangent(run, bend);
  fix(bend.center(), [60, 30]);
  fix(bend.end(), [90, 30]);
});

// A closed profile: a Ø16 circle across the start of the path.
sketch('yz', () => {
  const ring = circle([0, 0], 16);
  fix(ring.center(), [0, 0]);
  diameter(ring, 16);
});

// As a surface the circle is not filled: the wall of a tube, open at both
// ends, with no caps.
// highlight-next-line
const tube = sweep(path).surface()
