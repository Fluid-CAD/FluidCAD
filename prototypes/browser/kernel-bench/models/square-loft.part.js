// The loft study's `square-square`: 60 to 30 squares, 50 apart.
import { sketch, plane, loft, line } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

const square = (z, w) => sketch(plane('xy', { offset: z }), () => {
  const h = w / 2;
  const corners = [[-h, -h], [h, -h], [h, h], [-h, h]];
  const lines = corners.map((p, i) => line(p, corners[(i + 1) % 4]));
  lines.forEach((l, i) => {
    coincident(l.end(), lines[(i + 1) % 4].start());
    fix(l.start(), corners[i]);
  });
});
loft(square(0, 60), square(50, 30));
