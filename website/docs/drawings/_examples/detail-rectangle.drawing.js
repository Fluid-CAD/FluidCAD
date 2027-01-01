// @screenshot skip
import { drawing, sheet, view, detailView, angle } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const rectangleDetail = drawing('Rectangular detail', () => {
  sheet('A4');
  const front = view(block, 'front').at(40, 120);

  // Two opposite corners of a rectangle of the view's plane.
  const a = detailView(front).rectangle([34, 6], [66, 36]).at(215, 130);

  // The ramp against the base's top, measured on the detail.
  angle(a.feature('Body').sideFaces(3), a.feature('Body').sideFaces(face().onPlane('xy', 12))).supplement().name('Ramp');
});
