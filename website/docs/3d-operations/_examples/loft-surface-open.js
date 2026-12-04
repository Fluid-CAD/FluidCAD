// @screenshot hideGrid
import { arc, line, loft, plane, sketch } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// Three open curves on planes 40 apart: an arc, a straight line and a wider arc.
const low = sketch('xy', () => {
  const a = arc([-20, 0], [20, 0], [0, 0]);
  fix(a.start(), [-20, 0]);
  fix(a.end(), [20, 0]);
  fix(a.center(), [0, 0]);
});
const mid = sketch(plane('xy', { offset: 40 }), () => {
  const l = line([-15, 5], [15, 5]);
  fix(l.start(), [-15, 5]);
  fix(l.end(), [15, 5]);
});
const high = sketch(plane('xy', { offset: 80 }), () => {
  const a = arc([-25, 0], [25, 0], [0, 0]);
  fix(a.start(), [-25, 0]);
  fix(a.end(), [25, 0]);
  fix(a.center(), [0, 0]);
});

// A skin through the three, in order: its rim is the first curve, the last
// one and the two sides that run between their ends.
// highlight-next-line
const skin = loft(low, mid, high).surface()
