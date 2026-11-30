// @screenshot hideGrid
import { extrude, line, sketch, sweep } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

// A block 10 x 10, 20 tall, centred on the Z axis.
sketch('xy', () => {
  rect([-5, -5], 10, 10);
});
const block = extrude(20);

// A path straight up from the middle of its top face.
const up = sketch('xz', () => {
  line([0, 20], [0, 50]);
});

// The edges of the top face are a profile too: carried up the path they
// make a square chimney wall. The block is not changed, and the wall is a
// body of its own.
// highlight-next-line
const chimney = sweep(up, block.endEdges()).surface()
