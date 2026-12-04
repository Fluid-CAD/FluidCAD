// @screenshot hideGrid
import { sketch, extrude, line, circle, plane, select, bridge, curve, sweep } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';
import { edge } from 'fluidcad/filters';

sketch('xy', () => {
  rect([0, 0], 40, 20);
});
const block = extrude(10);

const tail = sketch(plane('xy', 10), () => {
  const l = line([60, 10], [80, 10]);
  return { l };
});

const rim = select(edge().onPlane('xy', 10).onPlane('xz'));
const br = bridge(rim.end(), tail.geometries.l.start());
const path = curve(rim, br, tail);

// A circle on a plane square to the curve where it starts.
const profile = sketch(plane(path.edges(0), 'start'), () => {
  circle([0, 0], 3);
});

// One sweep along the whole run: along the edge of the block, round the
// bridge and out along the line. A sweep path is one curve, and the
// composite is one.
// highlight-next-line
sweep(path, profile);
