// @screenshot skip
import { drawing, sheet, view, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const styled = drawing('Style', () => {
  sheet('A4', { standard: 'iso' });
  const front = view(block, 'front').at(90, 110);
  const underside = front.feature('Body').sideFaces(face().onPlane('xy'));
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 30))).name('Height');
  dimension(underside).precision(1).name('Length');
  diameter(front.feature('Bore').internalFaces()).name('Bore');
});
