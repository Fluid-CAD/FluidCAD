// @screenshot skip
import { drawing, sheet, view } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const directions = drawing('Directions', () => {
  sheet('A4');
  // A named view.
  view(bracket, 'top').at(40, 140);
  // The same view turned 30° counter-clockwise on the paper, about the
  // part's origin.
  view(bracket, 'top').at(130, 130).rotate(30);
  // Any line of sight: direction is where the viewer looks, into the
  // part, and up is the direction of the part drawn upright.
  view(bracket, { direction: [-1, 2, -1], up: [0, 0, 1] }).at(215, 125).hiddenLines(false);
});
