// @screenshot skip
import { arc, line, sketch } from 'fluidcad/core';
import { coincident, fix, tangent } from 'fluidcad/constraints';

// The path: a straight run that bends upward through a tangent arc, so it
// has no sharp corner anywhere along it.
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

// The profile: the lower half of a circle across the start of the path.
// Its ends never meet, so it encloses nothing and a solid has nothing to
// fill.
sketch('yz', () => {
  const half = arc([-10, 0], [10, 0], [0, 0]);
  fix(half.start(), [-10, 0]);
  fix(half.end(), [10, 0]);
  fix(half.center(), [0, 0]);
});
