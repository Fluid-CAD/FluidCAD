// @screenshot skip
import { drawing, sheet, view, sectionView, dimension, diameter } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const fullSection = drawing('Full section', () => {
  sheet('A4');
  const plan = view(flange, 'top').at(190, 115);

  // The section of the plan view, cut where the bore is: one point, so the
  // cutting line runs up the paper through it. The point is a reference,
  // and the cut follows the bore when the part changes.
  const a = sectionView(plan).through(plan.feature('Bore').internalFaces());

  // A section is a view: its dimensions name the part's features.
  diameter(a.feature('Bore').internalFaces()).name('Bore');
  dimension(a.feature('Disc').startFaces(), a.feature('Disc').endFaces()).name('Thickness');
  dimension(a.feature('Disc').startFaces(), a.feature('Hub').endFaces()).name('Height');
});
