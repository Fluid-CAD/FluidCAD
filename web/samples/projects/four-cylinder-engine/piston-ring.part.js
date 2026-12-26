import { circle, color, connector, extrude, origin, part, sketch } from 'fluidcad/core';
import { coincident, diameter } from 'fluidcad/constraints';

export const pistonRing = part('Piston ring', () => {
  sketch('xy', () => {
    const c1 = circle([0, 0], 85);
    const c2 = circle([0, 0], 79);
    coincident(c1.center(), origin());
    diameter(c1, 85);
    coincident(c2.center(), origin());
    diameter(c2, 79);

  });
  const e = extrude(4.3);

  color('#4f565f');
  connector('c1', e.internalFaces().center());

});
