// @screenshot skip
import { drawing, sheet, view, sectionView, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';
import { flange } from './flange.part.js';

export const offsetSections = drawing('Offset sections', () => {
  sheet('A3');

  // .stepped(): the cut passes through each point in turn, along a line
  // that runs across the paper, and steps halfway between them. The points
  // are references, so the line follows the bore and the hole.
  const plan = view(flange, 'top').at(95, 215);
  const a = sectionView(plan)
    .through(plan.feature('Bore').internalFaces(), plan.feature('Holes').internalFaces(face().farthest('x')))
    .stepped()
    .horizontal();
  diameter(a.feature('Holes').internalFaces(face().farthest('x'))).name('Hole');

  // Four points with nothing else: the corners of the stepped line itself.
  // It cuts along the first stretch, steps, and cuts along the last.
  const top = view(block, 'top').at(240, 150);
  sectionView(top).through([-10, 18], [50, 18], [50, 0], [110, 0]);
});
