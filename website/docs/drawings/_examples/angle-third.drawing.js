// @screenshot skip
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const thirdAngle = drawing('Third angle', () => {
  // 'asme': third angle. Each projected view shows the part from the side it sits on.
  sheet('A4', { standard: 'asme' });
  const front = view(bracket, 'front').at(100, 120);
  projectedView(front, 'below');   // the bottom view
  projectedView(front, 'right');   // the right view
});
