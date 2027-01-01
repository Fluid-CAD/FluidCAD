import { drawing, sheet, view, projectedView, dimension } from 'fluidcad/drawing';
import { edge } from 'fluidcad/filters';
import { plate } from './plate.part.js';

export const plateDrawing = drawing('Plate', () => {
  sheet('A4', { standard: 'iso' });
  const front = view(plate, 'front').at(70, 130);
  const top = projectedView(front, 'below');

  // The shorter of two dimensions on one side is written first: it stands nearer the view. Under the front view
  // there is room for one before the view below, so the length goes over it, beyond the boss's diameter.
  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces().center()).horizontal().name('Bore position');
  dimension(front.feature('Boss').sideFaces()).name('Boss diameter');
  dimension(front.feature('Base').startEdges()).name('Length');
  dimension(front.feature('Base').startFaces(), front.feature('Boss').endEdges()).name('Height');
  dimension(front.feature('Base').startFaces(), front.feature('Base').endFaces()).labelAt(0, -8).name('Thickness');
  dimension(top.feature('Boss').sideFaces().center(), top.feature('Bore').internalFaces().center()).name('Centres');
  dimension(top.edges(edge().line().onPlane('xz')), top.edges(edge().line().onPlane('xz', -50))).name('Depth');
});
