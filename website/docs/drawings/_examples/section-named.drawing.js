// @screenshot skip
import { drawing, sheet, view, sectionView } from 'fluidcad/drawing';
import { flange } from './flange.part.js';

export const namedSection = drawing('Section from the part', () => {
  sheet('A4');
  const plan = view(flange, 'top').at(190, 115);

  // The part file says section('Middle', 'yz'). The drawing cuts where
  // that statement cuts, and follows it when the part moves it.
  sectionView(plan).section('Middle');
});
