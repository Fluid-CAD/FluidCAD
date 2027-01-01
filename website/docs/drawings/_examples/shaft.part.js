// @screenshot skip
import { circle, cut, extrude, part, sketch } from 'fluidcad/core';

// A long shaft along X: a journal 20 across and 300 long from the origin,
// with a collar 32 across over its first 24, and a 6 mm cross hole through
// the journal at X = 280. Each feature is named, so a drawing can reference
// it.
export const shaft = part('Shaft', () => {
  sketch('right', () => {
    circle([0, 0], 20);
  });
  extrude(300).name('Journal');

  sketch('right', () => {
    circle([0, 0], 32);
  });
  extrude(24).name('Collar');

  sketch('top', () => {
    circle([280, 0], 6);
  });
  cut(20).symmetric().name('Cross hole');
});
