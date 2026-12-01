// @screenshot hideGrid view iso-ftr noAxes
import { sketch, arc, line, extrude, plane, project, split } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// The curved wall of the previous example.
const profile = sketch('xy', () => {
  const a = arc([40, 0], [-40, 0], [0, -30]);
  fix(a.start(), [40, 0]);
  fix(a.end(), [-40, 0]);
  fix(a.center(), [0, -30]);
});
const wall = extrude(30, profile).surface();

// A slanted line drawn in front of the wall, laid onto it with
// Curves › Project: a curve lying on the wall from one end to the other.
const slant = sketch(plane('xz', -60), () => {
  const l = line([-60, 6], [60, 26]);
  fix(l.start(), [-60, 6]);
  fix(l.end(), [60, 26]);
});
const onWall = project(slant, wall);

// Surfaces › Trim: the cut is the curve, the target the wall. Front is to
// the right of the curve travelled the way it runs, seen from the wall's
// outer side: here the part below the slant. The curve leaves the screen
// once it has cut, and stays readable.
// highlight-next-line
const trimmed = split(onWall, { keep: 'front' }, wall);
