// @screenshot skip
import { drawing, sheet, view, dimension } from 'fluidcad/drawing';
import { shaft } from './shaft.part.js';

export const broken = drawing('Broken view', () => {
  sheet('A4');

  // The shaft is 300 long. The strip between 60 and 240 along it is left
  // out, and the two sides are closed up to a gap.
  const front = view(shaft, 'front').at(70, 120).break({ from: 60, to: 240 });

  // A dimension across the break states the part's length, not the
  // paper's: 300.
  dimension(front.feature('Collar').startEdges(), front.feature('Journal').endEdges()).name('Length');
  // The cross hole lies beyond the break: 280 from the shaft's end.
  dimension(front.feature('Collar').startEdges(), front.feature('Cross hole').internalFaces()).name('Hole');
});
