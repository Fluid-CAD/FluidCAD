// @screenshot hideGrid view iso-ftr
import { sketch, line, extrude, offset, color } from 'fluidcad/core';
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

// Surfaces › Offset: the four side faces of the block, moved 2 along their
// normals. The faces of a solid point out of the material, so a positive
// distance goes outward: a sleeve standing 2 clear of the walls. Where two
// walls meet, their offsets are extended to meet again. The block is not
// changed; the sleeve is a surface of its own.
// highlight-next-line
const sleeve = offset(2, block.sideFaces());

// Painted only so the picture tells the sleeve from the block.
color('#5b9bd5', sleeve);
