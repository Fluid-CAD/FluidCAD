import { drawing, sheet, view, sectionView, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { flange } from './flange.part.js';
import { block } from './block.part.js';

// The kinds of section a cutting line gives beside the plain one: a half
// section of the flange, an unfolded (aligned) one along a line with a
// bend through two of its holes, and an offset one of the block, stepped
// through its bore and one of its holes — named by the features, so each
// cut follows its part.
export const flangeSections = drawing('Flange sections', () => {
  sheet('A3', { standard: 'iso' });
  const plan = view(flange, 'top').at(80, 215);
  const a = sectionView(plan).through([0, 0]).half().flip();
  diameter(a.feature('Bore').internalFaces()).name('Bore');
  dimension(a.feature('Disc').startFaces(), a.feature('Hub').endFaces()).name('Height');

  const second = view(flange, 'top').at(80, 90);
  const b = sectionView(second).through([0, 60], [0, 0], [51.96, -30]).unfolded();
  diameter(b.feature('Holes').internalFaces(1)).name('Hole');
  dimension(b.feature('Holes').internalFaces(1), b.feature('Holes').internalFaces(2)).name('Spread');

  const top = view(block, 'top').at(270, 225);
  const c = sectionView(top).through(top.feature('Bore').internalFaces(face().cylinder()), top.feature('Holes').internalFaces(0)).stepped().horizontal();
  diameter(c.feature('Holes').internalFaces(0)).name('Mounting hole');
  dimension(c.feature('Bore').internalFaces(face().cylinder()), c.feature('Holes').internalFaces(0)).name('Pitch');
});
