// @screenshot hideGrid
import { sketch, line, extrude, thicken } from 'fluidcad/core';

// Two walls standing in an L, each a surface of its own: a line extruded 20
// up on the Surface tab. The lines are drawn end to end, the first along X
// to the corner at [0, 30], the second along Y from there.
const a = extrude(20, sketch('xy', () => {
  line([30, 30], [0, 30]);
})).surface();
const b = extrude(20, sketch('xy', () => {
  line([0, 30], [0, 0]);
})).surface();

// Both walls point into the L, to the left of each line as it was drawn, so
// a positive thickness grows them into the corner, where they overlap. Each
// is thickened on its own and the two solids are added together: one solid.
// thicken(-2, [a, b]) would grow them away from the corner, where they would
// only touch along it, and is refused.
// highlight-next-line
thicken(2, [a, b]);
