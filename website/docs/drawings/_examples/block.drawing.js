// @screenshot skip
import { drawing, sheet, view, projectedView, dimension, diameter, radius, angle, centerline, centerMark, note } from 'fluidcad/drawing';
import { edge, face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const blockDrawing = drawing('Block', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(block, 'front').at(95, 205);
  const top = projectedView(front, 'below').at(0, 95);
  const side = projectedView(front, 'right').at(285, 0);
  view(block, 'iso').at(330, 105).scale(1, 2).hiddenLines(false);

  // The front view: lengths, and the ramp's angle. A reference names
  // geometry of the part through the view that shows it.
  const underside = front.feature('Body').sideFaces(face().onPlane('xy'));
  dimension(front.edges(edge().line().onPlane('yz')), front.feature('Bore').internalFaces()).name('Bore position');
  dimension(underside).name('Length');
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 12))).labelAt(0, -60).precision(1).name('Thickness');
  dimension(underside, front.feature('Body').sideFaces(face().onPlane('xy', 30))).name('Height');
  angle(front.feature('Body').sideFaces(face().onPlane('xy', 12)), front.faces(face().planar().facing([1, 0, 1], 10))).name('Ramp');

  // The top view: the holes, and the rounded corner.
  const bore = top.feature('Bore').internalFaces();
  const hole = top.feature('Holes').internalFaces(0);
  diameter(bore).suffix(' H7').name('Bore');
  diameter(top.feature('Counterbore').internalFaces()).labelAt(-24, -24).name('Counterbore');
  diameter(hole).prefix('2× ').name('Holes');
  dimension(bore.center(), hole.center()).horizontal().name('Hole position');
  dimension(hole.center(), top.feature('Holes').internalFaces(1).center()).vertical().name('Hole spacing');
  // What the view does not draw by itself: the line the block is the same
  // on either side of, and the centre of a rounded corner.
  centerline(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Symmetry');
  const corner = top.edges(edge().arc(10).nearest('y'));
  centerMark(corner).name('Corner centre');
  radius(corner).name('Corner');

  // The side view: the depth.
  dimension(side.feature('Body').startFaces(), side.feature('Body').endFaces()).name('Depth');

  note('RAMP MACHINED').leader(top.faces(face().planar().facing([1, 0, 1], 10))).name('Finish');
  note('BREAK ALL EDGES\n0.5 MAX').at(30, 30).name('General');
});
