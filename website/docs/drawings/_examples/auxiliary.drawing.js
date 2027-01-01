// @screenshot skip
import { drawing, sheet, view, auxiliaryView, dimension } from 'fluidcad/drawing';
import { edge } from 'fluidcad/filters';
import { block } from './block.part.js';

export const auxiliary = drawing('Auxiliary view', () => {
  sheet('A3');
  const front = view(block, 'front').at(250, 215);

  // The front view sees the ramp edge-on, as a slanted line. The auxiliary
  // view is the front view folded about that line: it looks square at the
  // ramp and shows it at its true size. On a first angle sheet it lands on
  // the far side of its parent from where it looks: here below and to the left.
  const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3));

  // The ramp's width, measured where it is seen square.
  dimension(ramp.feature('Body').sideEdges(edge().onPlane('yz').farthest('z'))).name('Width');
});
