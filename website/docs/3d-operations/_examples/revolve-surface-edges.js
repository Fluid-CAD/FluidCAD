// @screenshot hideGrid
import { sketch, extrude, revolve } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

// A block 10 x 10, 20 tall, standing 20 out from the Z axis.
sketch('xy', () => {
  rect([20, -5], 10, 10);
});
const block = extrude(20);

// An upright edge of a body is a profile too. Turned three quarters about
// Z it sweeps most of a cylinder wall; the block is not changed, and the
// wall is a body of its own.
// highlight-next-line
const wall = revolve('z', 270, block.sideEdges(0)).surface()
