// @screenshot hideGrid
import { sketch, plane, line, arc, extrude, thicken } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, vertical } from 'fluidcad/constraints';

// The base part every column shares: a 60 x 30 block, 10 thick.
sketch('xy', () => {
  const a = line([0, 0], [60, 0]);
  const b = line([60, 0], [60, 30]);
  const c = line([60, 30], [0, 30]);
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
  distance(a.start(), a.end(), 60);
  distance(b.start(), b.end(), 30);
});
extrude(10);

// A curved surface standing in the block: an arc 5 above the floor, swept 25
// up, so its lower part is inside the block and its upper part above it.
const bow = sketch(plane('xy', 5), () => {
  const arch = arc([10, 12], [50, 12], [30, 27]);
  fix(arch.start(), [10, 12]);
  fix(arch.end(), [50, 12]);
  radius(arch, 25);
});
const wall = extrude(25, bow).surface();

// Remove tab: the 2 mm solid is cut out of the block, a slot the shape of the
// surface; the part above the block cuts nothing and leaves no body.
// highlight-next-line
thicken(2, wall).remove();
