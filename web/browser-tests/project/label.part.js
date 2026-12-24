// Letters in the fonts there always are: with no font named, by the fonts'
// own names in each of their faces, and by a name another stands in for.
import { arc, extrude, plane, sketch, text } from 'fluidcad/core';

sketch('xy', () => {
  text('Default 128').size(8);
  text('Sans bold').at([0, 20]).size(8).font('Liberation Sans').bold();
  text('Serif italic').at([0, 40]).size(8).font('liberation  serif').italic();
  text('Mono\nboth').at([0, 70]).size(8).font('Liberation Mono').weight('bold').italic().lineSpacing(1.4).letterSpacing(0.5);
});
extrude(3).name('Raised');

sketch(plane('xy', { offset: 20 }), () => {
  text('Stands in').size(10).font('Courier New').weight(900).align('center');
});
extrude(2).new().name('Stand-in');

sketch(plane('xy', { offset: 40 }), () => {
  const rim = arc([40, 0], [-40, 0], [0, 0]).guide();
  text('ROUND THE RIM', rim).size(9).align('center').offset(2);
});
extrude(1).new().name('Along a path');
