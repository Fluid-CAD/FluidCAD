// @screenshot hideGrid
import { sketch, extrude } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

// A closed profile: a 50 x 30 rectangle.
sketch('xy', () => {
  rect([0, 0], 50, 30);
});

// As a solid this is a block. As a surface it is the block's four walls
// only: the rectangle's lines are swept and the region inside them is not
// filled, so the tube is open at both ends.
// highlight-next-line
const tube = extrude(25).surface()
