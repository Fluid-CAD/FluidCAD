import { drawing, sheet, view, projectedView, sectionView, detailView, dimension, diameter } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

// The block with a section through its bore and a detail of the
// counterbore: the cut is named by the bore itself, so it follows the bore
// when the part moves it.
export const blockSection = drawing('Block section', () => {
  sheet('A3', { standard: 'iso' });
  const front = view(block, 'front').at(170, 210);
  projectedView(front, 'below').at(0, 110);

  const a = sectionView(front).through(front.feature('Bore').internalFaces()).vertical();
  diameter(a.feature('Bore').internalFaces(face().cylinder())).name('Bore');
  dimension(a.feature('Body').startFaces(), a.feature('Body').endFaces()).name('Depth');

  const b = detailView(a).circle([0, 8], 12).at(330, 150);
  diameter(b.feature('Counterbore').internalFaces(face().cylinder())).name('Counterbore');
  dimension(b.feature('Body').sideFaces(face().onPlane('xy')), b.feature('Counterbore').internalFaces(face().planar())).name('Counterbore depth');
});
