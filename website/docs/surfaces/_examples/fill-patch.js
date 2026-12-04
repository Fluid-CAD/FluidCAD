// @screenshot hideGrid view iso-ftr
import { sketch, line, arc, extrude, plane, fill, color } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// A quarter of a pipe of radius 20, with a gap in it: one wall from z = 0
// to 30, a second from z = 45 to 75.
const quarter = (on) => sketch(on, () => {
  const a = arc([0, -20], [20, 0], [0, 0]);
  fix(a.start(), [0, -20]);
  fix(a.end(), [20, 0]);
  fix(a.center(), [0, 0]);
});
const low = extrude(30, quarter('xy')).surface();
const high = extrude(30, quarter(plane('xy', 45))).surface();

// The two straight sides of the gap, each a line in a sketch.
const sideX = sketch('xz', () => {
  const l = line([20, 30], [20, 45]);
  fix(l.start(), [20, 30]);
  fix(l.end(), [20, 45]);
});
const sideY = sketch('yz', () => {
  const l = line([-20, 30], [-20, 45]);
  fix(l.start(), [-20, 30]);
  fix(l.end(), [-20, 45]);
});

// Surfaces › Fill: the top rim of the low wall, the bottom rim of the high
// one and the two lines make one closed loop of four sides. Tangent
// continuity makes the patch flow out of both walls: each rim has one face
// beside it, and the fill follows that face. The two lines have no face
// beside them and are met in position. The patch runs along a rim of each
// wall, so it joins them: one surface from z = 0 to 75.
// highlight-next-line
const patch = fill(low.endEdges(), sideX, high.startEdges(), sideY).continuity('g1');

// patch.faces() is the patch's own face, painted so the picture tells it
// from the walls.
color('#5b9bd5', patch.faces());
