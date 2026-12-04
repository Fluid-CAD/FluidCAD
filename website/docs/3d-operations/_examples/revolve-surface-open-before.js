// @screenshot skip
import { sketch, line } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

// The open profile of a vase wall, on the front (xz) plane beside the Z
// axis: a foot, a belly and a neck drawn end to end. Nothing closes it, so
// it encloses no region and a solid has nothing to fill.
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
