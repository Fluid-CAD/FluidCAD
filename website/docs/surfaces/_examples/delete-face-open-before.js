// @screenshot hideGrid view from 45,-60,110
import { sketch, extrude, circle } from 'fluidcad/core';

// A can: a circle of diameter 40 extruded 30.
sketch('xy', () => {
  circle([0, 0], 40);
});
const can = extrude(30);
