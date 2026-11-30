// @screenshot hideGrid
import { sketch, line, point, plane, fill, origin } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';

// A closed rectangle, 40 by 30.
const outline = sketch('xy', () => {
  const a = line([0, 0], [40, 0]);
  const b = line([40, 0], [40, 30]);
  const c = line([40, 30], [0, 30]);
  const d = line([0, 30], [0, 0]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
  coincident(a.start(), origin());
  horizontal(a);
  vertical(b);
  horizontal(c);
  vertical(d);
  distance(a.start(), a.end(), 40);
  distance(b.start(), b.end(), 30);
});

// A point 12 above the middle of the rectangle, in a sketch of its own. The
// sketch returns it, so that the fill can name it from outside.
const marks = sketch(plane('xy', 12), () => {
  const p = point([20, 15]);
  fix(p, [20, 15]);
  return { p };
});

// Without the guide this is the flat rectangle. With it, the fill keeps
// its boundary and rises to pass through the point: a dome 12 high.
// highlight-next-line
fill(outline).guides(marks.geometries.p);
