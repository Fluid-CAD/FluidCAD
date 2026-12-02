// @screenshot hideGrid view from 45,-60,110
import { sketch, extrude, circle, deleteFace } from 'fluidcad/core';

// A can: a circle of diameter 40 extruded 30.
sketch('xy', () => {
  circle([0, 0], 40);
});
const can = extrude(30);

// Leave open: the top taken away and nothing put in its place. The can is
// now a surface of its wall and its bottom, open at the top;
// opened.boundaryEdges() answers the rim.
// highlight-next-line
const opened = deleteFace(can.endFaces()).mode('open');
