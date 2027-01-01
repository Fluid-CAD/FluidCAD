// @screenshot skip
import { drawing, sheet, view, sectionView, detailView, dimension } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const sectionDetail = drawing('Detail of a section', () => {
  sheet('A3');
  const plan = view(flange, 'top').at(100, 180);
  const a = sectionView(plan).through(plan.feature('Bore').internalFaces()).flip();

  // A detail of the section: the corner where the hub meets the disc. It
  // is hatched as the section is, and takes the next letter, B.
  const b = detailView(a).circle([12, 20], 14).scale(3, 1).at(320, 180);

  // The disc's thickness, measured on the detail.
  dimension(b.feature('Disc').startFaces(), b.feature('Disc').endFaces()).labelAt(0, 96).name('Thickness');
});
