// @screenshot skip
import { drawing, sheet, view, diameter, radius } from 'fluidcad/drawing';
import { edge } from 'fluidcad/filters';
import { block } from './block.part.js';

export const roundDimensions = drawing('Diameters and radii', () => {
  sheet('A4');
  const top = view(block, 'top').at(90, 105);

  // A hole seen along its axis: a leader through its centre, the value
  // with the diameter sign.
  diameter(top.feature('Bore').internalFaces()).suffix(' H7').name('Bore');
  // .labelAt(u, v) puts the value that far from the centre, on the paper.
  diameter(top.feature('Counterbore').internalFaces()).labelAt(-24, -24).name('Counterbore');
  // Text before the value: both holes are the same.
  diameter(top.feature('Holes').internalFaces(0)).prefix('2× ').name('Holes');
  // An arc: its radius. A fillet has no buckets of its own, so the corner
  // is found among the model's edges.
  radius(top.edges(edge().arc(10).nearest('y'))).name('Corner');
});
