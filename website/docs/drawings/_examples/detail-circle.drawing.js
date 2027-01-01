// @screenshot skip
import { drawing, sheet, view, detailView, diameter } from 'fluidcad/drawing';
import { block } from './block.part.js';

export const circleDetails = drawing('Detail views', () => {
  sheet('A3');
  const front = view(block, 'front').at(60, 210);

  // What the front view draws inside a circle of radius 14 about (49, 21),
  // the middle of the ramp. The centre and the radius are in the view's
  // plane, in the part's unit. The scale is twice the parent's: 2:1.
  detailView(front).circle([49, 21], 14).at(230, 215);

  // The centre as a reference: the detail follows the bore. A scale of
  // its own, and .at() for where the circle's centre lands on the sheet.
  const top = view(block, 'top').at(60, 120);
  const b = detailView(top).circle(top.feature('Bore').internalFaces(), 15).scale(3, 1).at(240, 110);

  // A dimension on a detail states the part's size, whatever the scale.
  diameter(b.feature('Bore').internalFaces()).name('Bore');
});
