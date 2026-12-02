// @screenshot hideGrid
import { sketch, extrude, circle, deleteFace, fill, thicken } from 'fluidcad/core';

// A can: a circle of diameter 40 extruded 30.
sketch('xy', () => {
  circle([0, 0], 40);
});
const can = extrude(30);

// Open the top, fill the rim with a dome tangent to the wall, and thicken
// the two together. They go to thicken as a list, so they are thickened as
// one: a closed can again, a shell 1 thick under a domed top.
// highlight-start
const opened = deleteFace(can.endFaces()).mode('open');
const lid = fill(opened.boundaryEdges()).continuity('g1');
thicken(1, [opened, lid]);
// highlight-end
