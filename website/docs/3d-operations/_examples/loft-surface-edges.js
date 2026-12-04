// @screenshot hideGrid
import { circle, extrude, loft, plane, sketch } from 'fluidcad/core';
import { diameter, fix } from 'fluidcad/constraints';
import { rect } from 'fluidcad/shapes';

// A block 80 x 80, 20 tall, centred on the Z axis.
sketch('xy', () => {
  rect([-40, -40], 80, 80);
});
const block = extrude(20);

// A Ø60 circle 50 above its top.
const ring = sketch(plane('xy', { offset: 70 }), () => {
  const c = circle([0, 0], 60);
  fix(c.center(), [0, 0]);
  diameter(c, 60);
});

// The four edges round the block's top face are one profile, the circle the
// other: a square-to-round hood standing on the block, which is not changed.
// highlight-next-line
const hood = loft(block.endEdges(), ring).surface()
