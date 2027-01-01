// @screenshot skip
import { drawing, sheet, view, angle } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const angles = drawing('Angles', () => {
  sheet('A4');
  const step = face().onPlane('xy', 12);
  const ramp = face().planar().facing([1, 0, 1], 10);

  // The angle between the base's top and the ramp: the sector that holds both.
  const left = view(block, 'front').at(30, 110);
  angle(left.feature('Body').sideFaces(step), left.faces(ramp));

  // .supplement(): the one beside it, what is left of a half turn.
  const right = view(block, 'front').at(165, 110);
  angle(right.feature('Body').sideFaces(step), right.faces(ramp)).supplement();
});
