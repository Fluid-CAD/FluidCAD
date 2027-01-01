import { drawing, sheet, view, projectedView, auxiliaryView, detailView, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

// The block with its ramp seen square: an auxiliary view folded about the
// ramp as the front view sees it, cropped to the ramp's end of the part; a
// view from above cropped to the bore; and a rectangular detail of the
// ramp.
export const blockAuxiliary = drawing('Block auxiliary', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(block, 'front').at(265, 225);

  const ramp = auxiliaryView(front, front.feature('Body').sideFaces(3)).crop({ from: [-12, -64], to: [66, 14] });
  dimension(ramp.feature('Body').startFaces(), ramp.feature('Body').endFaces()).name('Width');
  dimension(ramp.feature('Body').sideEdges(4), ramp.feature('Body').sideEdges(5)).name('Slope');

  const pocket = projectedView(front, 'below').crop({ center: [20, 0], radius: 24 }, { boundary: true });
  diameter(pocket.feature('Bore').internalFaces(face().cylinder())).name('Bore');

  const corner = detailView(front).rectangle([34, 8], [64, 34]).at(325, 130);
  dimension(corner.feature('Body').startEdges(4)).name('Ramp');
});
