// @screenshot hideGrid view iso-ftr noAxes
import { sketch, arc, extrude, plane, split } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// A curved wall: an arc of radius 50 swept 30 up, a surface.
const profile = sketch('xy', () => {
  const a = arc([40, 0], [-40, 0], [0, -30]);
  fix(a.start(), [40, 0]);
  fix(a.end(), [-40, 0]);
  fix(a.center(), [0, -30]);
});
const wall = extrude(30, profile).surface();

// Surfaces › Trim: the cut is a plane 20 above XY, the target the wall.
// A plane's front is the side its normal points to, here up; Back keeps
// what lies below the plane. The wall is replaced by the piece kept, which
// the split statement now holds.
// highlight-next-line
const lower = split(plane('xy', 20), { keep: 'back' }, wall);
