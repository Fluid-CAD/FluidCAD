// @screenshot hideGrid view iso-ftr noAxes
import { sketch, line, extrude, split } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// The two surfaces of the previous example.
const aLine = sketch('xy', () => {
  const l = line([-40, 0], [40, 0]);
  fix(l.start(), [-40, 0]);
  fix(l.end(), [40, 0]);
});
const a = extrude(50, aLine).surface();
const bLine = sketch('xy', () => {
  const l = line([10, -40], [10, 40]);
  fix(l.start(), [10, -40]);
  fix(l.end(), [10, 40]);
});
const b = extrude(50, bLine).surface();

// First step: b trims a.
const aTrimmed = split(b, a).keep('back');

// Second step: the trimmed a trims b the other way round. The two surfaces
// now meet along one edge, a corner with nothing sticking out.
// highlight-next-line
const bTrimmed = split(aTrimmed, b).keep('front');
