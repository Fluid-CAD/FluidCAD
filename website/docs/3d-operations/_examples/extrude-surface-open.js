// @screenshot hideGrid
import { sketch, line, arc, extrude } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';

// An open profile: a line, an arc and a line drawn end to end.
sketch('xy', () => {
  const a = line([0, 0], [30, 0]);
  const b = arc([30, 0], [50, 20], [30, 20]);
  const c = line([50, 20], [50, 45]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  tangent(a, b);
  tangent(b, c);
  horizontal(a);
  vertical(c);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 30);
  radius(b, 20);
  distance(c.start(), c.end(), 25);
});

// The Surface tab writes .surface(): each curve of the profile is swept 25
// along the plane's normal and nothing is filled. The result is one surface
// of three faces, a face per curve. `extrude()` takes the last sketch, as
// for a solid; keeping the result in `ribbon` gives later features its
// faces and edges (ribbon.sideFaces(), ribbon.boundaryEdges(), ...).
// highlight-next-line
const ribbon = extrude(25).surface()
