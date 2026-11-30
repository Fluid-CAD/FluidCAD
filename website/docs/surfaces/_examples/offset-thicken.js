// @screenshot hideGrid view iso-ftr
import { sketch, line, extrude, offset, thicken, color } from 'fluidcad/core';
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

// The side faces offset 1 outward: where the inside of a collar goes, with
// 1 of clearance all round.
const sleeve = offset(1, block.sideFaces());

// Surfaces › Thicken the offset 2 outward, kept apart from the block: a
// collar 2 thick that slides over it.
// highlight-next-line
const collar = thicken(2, sleeve).new();

color('#5b9bd5', collar);
