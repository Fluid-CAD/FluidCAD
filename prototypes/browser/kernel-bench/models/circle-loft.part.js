// The loft study's `circle-circle`: Ø60 to Ø30, 50 apart.
import { sketch, plane, loft, circle } from 'fluidcad/core';
import { diameter, fix } from 'fluidcad/constraints';

const round = (z, d) => sketch(plane('xy', { offset: z }), () => {
  const c = circle([0, 0], d);
  fix(c.center(), [0, 0]);
  diameter(c, d);
});
loft(round(0, 60), round(50, 30));
