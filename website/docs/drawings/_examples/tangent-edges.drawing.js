// @screenshot skip
import { drawing, sheet, view } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const tangentEdges = drawing('Tangent edges', () => {
  sheet('A3');
  // The borders of the fillet on top of the wall are smooth joins between
  // faces. 'solid', the default, draws them as narrow unbroken lines.
  view(bracket, 'iso').at(50, 170).scale(3, 2).hiddenLines(false).tangentEdges('solid');
  // 'phantom': narrow lines of a long dash and two short ones.
  view(bracket, 'iso').at(175, 170).scale(3, 2).hiddenLines(false).tangentEdges('phantom');
  // 'hidden': not drawn.
  view(bracket, 'iso').at(300, 170).scale(3, 2).hiddenLines(false).tangentEdges('hidden');
});
