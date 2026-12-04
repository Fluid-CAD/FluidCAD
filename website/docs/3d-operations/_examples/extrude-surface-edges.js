// @screenshot hideGrid
import { sketch, extrude } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

// A block 50 x 30, 12 tall.
sketch('xy', () => {
  rect([0, 0], 50, 30);
});
const block = extrude(12);

// The edges of a body are a profile too. These are the four edges round
// the top of the block, swept 8 further up: a collar standing on its rim.
// The block is not changed, and the collar is a body of its own.
// highlight-next-line
const collar = extrude(8, block.endEdges()).surface()
