// @screenshot skip
import { drawing, sheet, view, sectionView } from 'fluidcad/drawing';
import { block } from './block.part.js';

export const cuttingLines = drawing('Cutting lines', () => {
  sheet('A4');
  const top = view(block, 'top').at(100, 150);

  // One point and .horizontal(): the line runs across the paper through
  // the point, and the section is seen from above.
  sectionView(top).through(top.feature('Bore').internalFaces()).horizontal();

  // Two points: the line itself, in the parent's plane, in the part's
  // unit. The section is seen to the left of the line as it runs from the
  // first point to the second.
  sectionView(top).through([80, 36], [80, -36]);

  // .flip() looks the other way: the arrows turn round and the section
  // moves to the other side of its parent.
  sectionView(top).through([80, 36], [80, -36]).flip();
});
