// @screenshot hideGrid
import { arc, line, sketch, sweep } from 'fluidcad/core';
import { coincident, fix, tangent } from 'fluidcad/constraints';

// The path: a straight run bending upward through a tangent arc.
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

// The open profile: the lower half of a circle across the start of the path.
sketch('yz', () => {
  const half = arc([-10, 0], [10, 0], [0, 0]);
  fix(half.start(), [-10, 0]);
  fix(half.end(), [10, 0]);
  fix(half.center(), [0, 0]);
});

// The Surface tab writes .surface(): the half circle is carried along the
// path and nothing is filled. The result is a gutter, a face per piece of
// the path, with an open rim all round.
// highlight-next-line
const gutter = sweep(path).surface()
