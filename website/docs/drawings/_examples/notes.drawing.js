// @screenshot skip
import { drawing, sheet, view, note } from 'fluidcad/drawing';
import { face } from 'fluidcad/filters';
import { block } from './block.part.js';

export const notes = drawing('Notes', () => {
  sheet('A4');
  const top = view(block, 'top').at(90, 110);

  // A note on the sheet: .at() is where its first line starts. A line feed
  // starts a new line.
  note('BREAK ALL EDGES\n0.5 MAX').at(30, 50).name('General');
  // A note with a leader to geometry of a view: a face seen from the front
  // takes a dot.
  note('RAMP MACHINED').leader(top.faces(face().planar().facing([1, 0, 1], 10))).at(150, 60).name('Finish');
  // A leader to a hole's rim takes an arrowhead. With no .at() the note is
  // put outside the view it points into.
  note('DRILL THROUGH').leader(top.feature('Holes').internalFaces(0)).name('Drill');
});
