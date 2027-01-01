// @screenshot skip
import { drawing, sheet, view, dimension } from 'fluidcad/drawing';
import { edge, face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const linearDimensions = drawing('Linear dimensions', () => {
  sheet('A4');
  const front = view(block, 'front').at(90, 100);

  const underside = front.feature('Body').sideFaces(face().onPlane('xy'));
  // One straight edge, or one face seen edge-on: its length.
  dimension(underside).name('Length');
  // Two parallel lines: the distance between them.
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 30))).name('Height');
  // A line and a cylinder seen from the side: the distance to its axis.
  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces()).name('Bore position');
  // Two points, each one end of an edge: along the line between them …
  const padTop = front.feature('Body').startEdges(edge().farthest('z'));
  const step = front.feature('Body').startEdges(edge().parallelTo('xy').farthest('x'));
  dimension(padTop.end(), step.start()).name('Ramp length');
  // … or across the paper only, with the value moved 25 mm further out.
  dimension(padTop.end(), step.start()).horizontal().labelAt(0, 25).name('Ramp run');
});
