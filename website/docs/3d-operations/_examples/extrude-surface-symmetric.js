// @screenshot hideGrid
import { sketch, extrude } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

sketch('xy', () => {
  rect([0, 0], 50, 30);
});

// Symmetric shares the distance between the two sides of the sketch plane:
// the tube runs 15 above the plane and 15 below it. Two distances
// (extrude(20, 5).surface()), a negative distance and .endOffset() work on
// a surface as they do on a solid.
// highlight-next-line
const tube = extrude(30).symmetric().surface()
