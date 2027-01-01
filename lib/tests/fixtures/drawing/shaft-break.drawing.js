import { drawing, sheet, view, projectedView, sectionView, dimension, diameter } from 'fluidcad/drawing';
import { shaft } from './shaft.part.js';

// The shaft drawn short: the plain middle of its journal is left out of
// the front view, of the view from above and of the section along it, and
// the dimensions across the break still state the shaft's own lengths.
export const shaftBreak = drawing('Shaft break', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(shaft, 'front').at(60, 230).break({ from: 60, to: 240 });
  dimension(front.feature('Journal').startFaces(), front.feature('Journal').endFaces()).name('Length');
  dimension(front.feature('Journal').startFaces(), front.feature('Cross hole').internalFaces()).horizontal().name('Hole position');
  diameter(front.feature('Journal').sideFaces()).name('Journal');

  const top = projectedView(front, 'below').break({ from: 60, to: 240 });
  diameter(top.feature('Cross hole').internalFaces()).name('Cross hole');

  const along = sectionView(top).through([0, 0]).horizontal().break({ from: 60, to: 240, gap: 10 });
  diameter(along.feature('Collar').sideFaces()).name('Collar');

  sectionView(front).through(front.feature('Cross hole').internalFaces()).flip().at(300, 0);
});
