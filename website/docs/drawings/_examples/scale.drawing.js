// @screenshot skip
import { drawing, sheet, view } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const scales = drawing('Scale', () => {
  sheet('A4');
  // .scale(paper, model): 1:1 here. The part's origin, its bottom-left
  // corner in this view, lands 40 mm from the left and 150 mm up.
  view(bracket, 'front').at(40, 150).scale(1, 1);
  // 2:1, twice the size. The origin is where .at() puts it at any scale.
  view(bracket, 'front').at(130, 110).scale(2, 1);
});
