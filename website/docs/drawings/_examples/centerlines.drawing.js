// @screenshot skip
import { drawing, sheet, view, centerline, centerMark } from 'fluidcad/drawing';
import { edge } from 'fluidcad/filters';
import { block } from './block.part.js';

export const centerlines = drawing('Centerlines', () => {
  sheet('A4');
  // A view marks the centre of every hole it sees along its axis by itself.
  const top = view(block, 'top').at(40, 105);
  // Added by hand: the line the block is the same on either side of,
  // midway between its two end faces …
  centerline(top.feature('Body').startFaces(), top.feature('Body').endFaces()).name('Symmetry');
  // … and the centre of a rounded corner.
  centerMark(top.edges(edge().arc(10).nearest('y'))).name('Corner centre');

  // .centerlines(false): the view draws none of its own.
  view(block, 'top').at(172, 105).centerlines(false);
});
