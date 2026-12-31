// @screenshot skip
import { drawing, sheet, view } from 'fluidcad/drawing';
import { bar } from './bar.part.js';

export const barDrawing = drawing('Bar', () => {
  sheet('A4');
  // The part as its file writes it.
  view(bar, 'top').at(60, 150);
  // The row 'Long' of the part's configurations() table.
  view(bar, 'top').at(60, 110).configuration('Long');
});
