// @screenshot hideGrid view iso-ftr noAxes
import { sketch, arc, circle, extrude, plane, project, split } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// The curved wall of the first example.
const profile = sketch('xy', () => {
  const a = arc([40, 0], [-40, 0], [0, -30]);
  fix(a.start(), [40, 0]);
  fix(a.end(), [-40, 0]);
  fix(a.center(), [0, -30]);
});
const wall = extrude(30, profile).surface();

// A circle drawn in front of the wall and projected onto it: a closed curve
// lying on the wall, clear of its rims.
const ring = sketch(plane('xz', -60), () => {
  const c = circle([0, 15], 16);
  fix(c.center(), [0, 15]);
});
const onWall = project(ring, wall);

// Surfaces › Trim: a closed curve divides the wall into the disc inside it
// and the wall around it. Front keeps the wall with a window in it, Back
// the disc; the preview shows which is which.
// highlight-next-line
const windowed = split(onWall, { keep: 'front' }, wall);
