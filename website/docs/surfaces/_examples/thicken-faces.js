// @screenshot hideGrid view iso-ftr
import { sketch, line, extrude, thicken, color } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';

// A 40 x 30 block, 20 high.
sketch('xy', () => {
  const a = line([0, 0], [40, 0]);
  const b = line([40, 0], [40, 30]);
  const c = line([40, 30], [0, 30]);
  const d = line([0, 30], [0, 0]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
  horizontal(a);
  vertical(b);
  horizontal(c);
  vertical(d);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 40);
  distance(b.start(), b.end(), 30);
});
const block = extrude(20);

// Two neighbouring side faces of the block, the two facing the camera here,
// thickened 3 outward as a body of their own. The faces of a solid point out
// of the material, so a positive thickness grows away from the block; where
// the two faces meet, the two walls are extended to meet again in a square
// corner. The block keeps its faces.
// highlight-next-line
const skin = thicken(3, block.sideFaces(2, 3)).new();

// Painted only so the picture tells the skin from the block.
color('#5b9bd5', skin);
