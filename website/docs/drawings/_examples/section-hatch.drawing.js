// @screenshot skip
import { drawing, sheet, view, sectionView } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const hatches = drawing('Hatch and letters', () => {
  sheet('A3');
  const plan = view(flange, 'top').at(210, 190);

  // The sheet's own hatch, 45° and 3 mm apart, and the next free letter: A.
  sectionView(plan).through([0, 0]).horizontal();

  // An angle and a spacing of its own, in degrees and millimetres of
  // paper, and a letter of its own.
  sectionView(plan).through([0, 0]).hatch({ angle: 30, spacing: 1.5 }).label('X');

  // No hatch. The letter is B: the next one no section or detail has.
  sectionView(plan).through([0, 0]).flip().hatch(false);
});
