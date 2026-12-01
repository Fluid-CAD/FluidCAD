// @screenshot hideGrid view iso-ftr noAxes
import { sketch, line, extrude, split, color } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// Two flat sheets standing across each other, 50 high.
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

// Surfaces › Trim: b cuts a where it crosses it. A cutting surface's front
// is the side its normal points to; Back keeps the part of a behind b. The
// cutter is a body of its own: it stays, whole, for the next step.
// highlight-next-line
const aTrimmed = split(b, { keep: 'back' }, a);

// Painted only so the picture tells the cutter from the trimmed sheet.
color('#5b9bd5', b);
