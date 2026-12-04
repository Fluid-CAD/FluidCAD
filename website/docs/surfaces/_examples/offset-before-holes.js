// @screenshot hideGrid view iso-ftr
import { sketch, line, circle, extrude, offset, project, select } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { edge } from 'fluidcad/filters';

// A 40 x 40 plate, 10 thick, with a hole of diameter 16 in its middle.
sketch('xy', () => {
  const a = line([0, 0], [40, 0]);
  const b = line([40, 0], [40, 40]);
  const c = line([40, 40], [0, 40]);
  const d = line([0, 40], [0, 0]);
  const hole = circle([20, 20], 16);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  coincident(c.end(), d.start());
  coincident(d.end(), a.start());
  horizontal(a);
  vertical(b);
  horizontal(c);
  vertical(d);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 40);
  distance(b.start(), b.end(), 40);
  diameter(hole, 16);
  fix(hole.center(), [20, 20]);
});
const plate = extrude(10);

// The outline of the top face grown by 3 and its hole shrunk by 3, raised 5:
// what `extrude(5, offset(3, plate.endFaces()))` used to give. The outer
// loop and the hole are offset apart, each by its own sign, and the
// projections are guides so that only the offsets make the profile.
// highlight-start
const outer = select(edge().outerOf(plate.endFaces()));
const holes = select(edge().holeOf(plate.endFaces()));
sketch(plate.endFaces(), () => {
  offset(3, project(outer).guide());
  offset(-3, project(holes).guide());
});
extrude(5);
// highlight-end
