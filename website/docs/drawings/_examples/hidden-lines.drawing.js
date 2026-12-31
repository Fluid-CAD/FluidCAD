// @screenshot skip
import { drawing, sheet, view } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const hiddenLines = drawing('Hidden lines', () => {
  sheet('A4');
  // Hidden lines are on unless the view turns them off: the hole through
  // the foot is drawn dashed.
  view(bracket, 'front').at(50, 120).scale(3, 2);
  // Off: only what is seen from the front.
  view(bracket, 'front').at(170, 120).scale(3, 2).hiddenLines(false);
});
