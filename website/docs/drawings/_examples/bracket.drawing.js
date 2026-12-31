// @screenshot skip
// A drawing file imports the drawing statements from fluidcad/drawing and
// the part it draws from the part's own file.
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

// One drawing per file, exported. Its name goes in the title block.
export const bracketDrawing = drawing('Bracket', () => {
  // An A3 sheet, lying. 'iso' makes it a first angle sheet.
  sheet('A3', { standard: 'iso' });

  // The front view at 1:1. .at() says where the part's origin lands on the
  // paper, in millimetres from the bottom-left corner.
  const front = view(bracket, 'front').at(120, 170).scale(1, 1);

  // Two views projected from it: lined up with the front view, 20 mm from
  // its edge, at its scale. On a first angle sheet the view below the
  // front view is the top view, and the one on its right is the left view.
  projectedView(front, 'below');
  projectedView(front, 'right');

  // A pictorial view at half size, without the dashed hidden edges.
  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);
});
