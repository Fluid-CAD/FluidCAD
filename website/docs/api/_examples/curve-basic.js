// @screenshot hideGrid view top
import { sketch, line, bridge, curve } from 'fluidcad/core';

const rails = sketch('xy', () => {
  const l1 = line([0, 0], [30, 0]);
  const l2 = line([50, 20], [80, 20]);
  return { l1, l2 };
});

// A bridge across the gap between the two lines.
const br = bridge(rails.geometries.l1.end(), rails.geometries.l2.start());

// The first line, the bridge and the second line as one curve of three
// edges, walked from the free end of the first line.
const path = curve(rails.geometries.l1, br, rails.geometries.l2);
