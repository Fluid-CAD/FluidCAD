// @screenshot skip
import { drawing, sheet, view, sectionView, diameter } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const halfSection = drawing('Half section', () => {
  sheet('A3');
  const plan = view(flange, 'top').at(110, 200);

  // .half(): the cut runs from the point to the line's end only. One half
  // of the view is the section, the other the outside of the part, with a
  // centerline where the two meet.
  const a = sectionView(plan).through([0, 0]).horizontal().half();
  diameter(a.feature('Bore').internalFaces()).name('Bore');

  // .half('start') cuts the other half of the line.
  const second = view(flange, 'top').at(280, 200).scale(1, 2);
  sectionView(second).through([0, 0]).horizontal().half('start');
});
