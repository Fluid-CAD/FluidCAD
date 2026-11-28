// @screenshot hideGrid
import { sketch, extrude, select, curve, offset } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';
import { edge } from 'fluidcad/filters';

// A block 40 × 20, 10 tall.
sketch('xy', () => {
  rect([0, 0], 40, 20);
});
const block = extrude(10);

// Two top edges that meet at the corner above the origin.
const front = select(edge().onPlane('xy', 10).onPlane('xz'));
const left = select(edge().onPlane('xy', 10).onPlane('yz'));

// One curve round the corner. It is walked from the far end of the left
// edge to the corner, then along the front edge: the top face is on the
// left of that walk.
const corner = curve(left, front);

// A positive distance goes to the left of the walk: 3 inside the two
// edges, on the top face. curve(front, left) is walked the other way and
// needs -3 for the same line.
// highlight-next-line
const inset = offset(3, corner, { on: block.endFaces() });
