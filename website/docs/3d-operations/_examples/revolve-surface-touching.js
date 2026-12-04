// @screenshot hideGrid
import { sketch, line, revolve } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// A bowl: the base starts on the Z axis and runs out to the side, which
// flares up. A profile may touch the axis; it may not cross it.
sketch('xz', () => {
  const base = line([0, 0], [20, 5]);
  const side = line([20, 5], [28, 30]);
  coincident(base.end(), side.start());
  fix(base.start(), [0, 0]);
  fix(side.start(), [20, 5]);
  fix(side.end(), [28, 30]);
});

// Where the profile touches the axis the surface closes to a point: the
// base is a shallow cone with no hole, and the only rim is at the top.
// highlight-next-line
const bowl = revolve('z').surface()
