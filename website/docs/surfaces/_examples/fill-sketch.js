// @screenshot hideGrid
import { sketch, line, arc, fill, origin } from 'fluidcad/core';
import { coincident, distance, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';

// A closed outline: three lines and an arc, drawn end to end.
const outline = sketch('xy', () => {
  const a = line([0, 0], [40, 0]);
  const b = arc([40, 0], [40, 30], [40, 15]);
  const c = line([40, 30], [0, 30]);
  const d = line([0, 30], [0, 0]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
  coincident(a.start(), origin());
  horizontal(a);
  horizontal(c);
  vertical(d);
  tangent(a, b);
  distance(a.start(), a.end(), 40);
  radius(b, 15);
});

// Surfaces › Fill with the sketch clicked into Boundary: the flat face
// inside the outline, as a surface with no thickness. The sketch is hidden
// and stays readable, as it does after an extrude.
// highlight-next-line
fill(outline);
