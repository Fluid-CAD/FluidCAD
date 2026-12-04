// @screenshot hideGrid
import { sketch, line, revolve } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// The open vase profile beside the Z axis.
sketch('xz', () => {
  const foot = line([20, 0], [30, 15]);
  const belly = line([30, 15], [18, 45]);
  const neck = line([18, 45], [24, 60]);
  coincident(foot.end(), belly.start());
  coincident(belly.end(), neck.start());
  fix(foot.start(), [20, 0]);
  fix(belly.start(), [30, 15]);
  fix(neck.start(), [18, 45]);
  fix(neck.end(), [24, 60]);
});

// The Surface tab writes .surface(): each line is turned a full 360° about
// Z and nothing is filled. The result is one surface of three faces, a
// face per line, with an open rim at the top and at the bottom.
// highlight-next-line
const vase = revolve('z').surface()
