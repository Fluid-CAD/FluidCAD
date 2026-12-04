// @screenshot hideGrid noAxes
import { sketch, line, arc, revolve, axis } from 'fluidcad/core';

// A post of radius 15 with a domed top, turned about Z: a profile up the
// side, over the dome to the axis, and down the axis.
sketch('xz', () => {
  line([0, 0], [15, 0]);
  line([15, 0], [15, 20]);
  arc([15, 20], [0, 28], [0, 9.9375]);
  line([0, 28], [0, 0]);
});
const post = revolve(axis('z'));
