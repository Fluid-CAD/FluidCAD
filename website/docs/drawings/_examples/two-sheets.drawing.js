// @screenshot skip
import { drawing, sheet, view, projectedView } from 'fluidcad/drawing';
import { bracket } from './bracket.part.js';

export const bracketSheets = drawing('Bracket', () => {
  // Every statement after a sheet() belongs to it, up to the next sheet().
  sheet('A3', { standard: 'iso' }).name('Overview');
  const front = view(bracket, 'front').at(120, 170);
  projectedView(front, 'below');
  projectedView(front, 'right');
  view(bracket, 'iso').at(330, 230).scale(1, 2).hiddenLines(false);

  // A second sheet: A4 standing, with the top view at 2:1.
  sheet('A4', { orientation: 'portrait' }).name('Details');
  const plan = view(bracket, 'top').at(50, 190).scale(2, 1).name('Plan');
  projectedView(plan, 'below');
});
