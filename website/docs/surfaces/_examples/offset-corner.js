// @screenshot hideGrid view iso-btl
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

// The top face and the front and right side faces, the three that meet at
// the front-right corner, offset 4 outward. Each argument is one pick of the
// dialog. The faces meet at sharp edges, so their offsets are extended until
// they meet again: one surface of three faces, closed at the corner. The
// picture looks from behind, where the cap stands 4 clear of the block.
// highlight-next-line
const cap = offset(4, block.endFaces(), block.sideFaces(2, 3));

color('#5b9bd5', cap);
