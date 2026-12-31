// @screenshot skip
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const firstAngle = drawing('First angle', () => {
  // 'iso': first angle. Each projected view shows the part from the far side.
  sheet('A4', { standard: 'iso' });
  const front = view(bracket, 'front').at(100, 120);
  projectedView(front, 'below');   // the top view
  projectedView(front, 'right');   // the left view
});
