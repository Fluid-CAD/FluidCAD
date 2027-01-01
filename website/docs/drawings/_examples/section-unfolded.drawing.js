// @screenshot skip
import { drawing, sheet, view, sectionView, dimension } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const unfoldedSection = drawing('Unfolded section', () => {
  sheet('A4');
  const plan = view(flange, 'top').at(95, 125);

  // A line with a bend: from above the hole at the top, down to the bore,
  // then out through the hole at the lower right. .unfolded() cuts along
  // both stretches, sees each square, and lays them side by side.
  const a = sectionView(plan).through([0, 60], [0, 0], [51.96, -30]).unfolded();

  // The two holes are 35 from the bore each: 70 apart in the unfolded view.
  dimension(a.feature('Holes').internalFaces(1), a.feature('Holes').internalFaces(2)).name('Spread');
});
