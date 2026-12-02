// @screenshot hideGrid
import { sketch, extrude, circle, plane, cut } from 'fluidcad/core';
import { rect } from 'fluidcad/shapes';

// A 60 x 40 plate, 8 thick.
sketch('xy', () => {
  rect([0, 0], 60, 40);
});
extrude(8);

// A round boss on top of it, diameter 20 and 10 high.
sketch(plane('xy', 8), () => {
  circle([20, 20], 20);
});
const boss = extrude(10);

// A hole of diameter 12 through the plate.
sketch(plane('xy', 8), () => {
  circle([45, 20], 12);
});
cut();
