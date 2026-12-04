// @screenshot hideGrid
import { sketch, line, revolve } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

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

// Half a turn: the same three faces, cut off by the profile at 0° and at
// 180°. Those two copies of the profile are the start and end edges, and
// they are part of the open rim with the two arcs at the top and the bottom.
// highlight-next-line
const half = revolve('z', 180).surface()
