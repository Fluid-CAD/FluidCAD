// @screenshot hideGrid
import { sketch, line, bridge, extrude } from 'fluidcad/core';

// Two rails with a gap between them, and a bridge across the gap: a curve
// of its own, not a sketch.
const rails = sketch('xy', () => {
  const l1 = line([0, 0], [30, 0]);
  const l2 = line([50, 20], [80, 20]);
  return { l1, l2 };
});
const br = bridge(rails.geometries.l1.end(), rails.geometries.l2.start());

// A curve is a profile for a surface: it goes after the distance. The
// bridge lies in the plane of the two rails, so it is swept square to that
// plane, 20 up. A negative distance goes the other way.
// highlight-next-line
const wall = extrude(20, br).surface()
