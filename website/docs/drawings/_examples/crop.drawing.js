// @screenshot skip
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { block } from './block.part.js';

export const cropped = drawing('Cropped views', () => {
  sheet('A4');
  const front = view(block, 'front').at(40, 140);

  // Only what lies inside a rectangle of the view's plane: the pad's end
  // of the top view. Two opposite corners, in the part's unit.
  projectedView(front, 'below').crop({ from: [-5, -35], to: [45, 35] });

  // Inside a circle, with a narrow line round what is kept.
  view(block, 'top').at(170, 95).crop({ center: [80, 0], radius: 28 }, { boundary: true });
});
