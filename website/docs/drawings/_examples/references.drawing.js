// @screenshot skip
import { drawing, sheet, view, projectedView, dimension, diameter } from 'fluidcad/drawing';
import { edge } from 'fluidcad/filters';
import { block } from './block.part.js';

export const references = drawing('References', () => {
  sheet('A4');
  const front = view(block, 'front').at(90, 140);
  const top = projectedView(front, 'below');

  // A feature of the part, by the name its statement gives it, and one of
  // its buckets: the end faces of the body, seen edge-on in the top view.
  dimension(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Depth');
  // A bucket takes the index or the filter it takes in a part file.
  diameter(top.feature('Holes').internalFaces(0)).name('Hole');
  // What the part published with expose('bore', …).
  diameter(top.exposed('bore')).name('Bore');
  // A filter over the whole model: the straight edges in the YZ plane,
  // which the front view sees as the block's left end.
  dimension(front.edges(edge().line().onPlane('yz')), front.exposed('bore')).name('Bore position');
  // One point of a reference: the centres of the two holes.
  dimension(top.feature('Holes').internalFaces(0).center(), top.feature('Holes').internalFaces(1).center()).name('Hole spacing');
});
