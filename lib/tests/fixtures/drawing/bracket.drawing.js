import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const bracketDrawing = drawing('Bracket', () => {
  sheet('A3', { standard: 'iso' });            // landscape, first angle
  const front = view(bracket, 'front').at(120, 170).scale(1, 1);
  const top = projectedView(front, 'below');   // aligned with its parent, inherits scale
  const side = projectedView(front, 'right');
  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);
});
