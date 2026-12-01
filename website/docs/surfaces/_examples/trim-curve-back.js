// @screenshot hideGrid view iso-ftr noAxes
import { sketch, arc, line, extrude, plane, project, split } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// The curved wall and the projected slant of the Front example.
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

// The same trim keeping the Back side: the part above the slant.
// highlight-next-line
const trimmed = split(onWall, { keep: 'back' }, wall);
