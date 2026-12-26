import { chamfer, circle, color, connector, extrude, origin, part, select, sketch } from 'fluidcad/core';
import { coincident, diameter } from 'fluidcad/constraints';
import { face } from 'fluidcad/filters';

export const pin = part('Pin', () => {
  const s = sketch('xy', () => {
    const c1 = circle([0, 0], 5);
    coincident(c1.center(), origin());
    diameter(c1, 5);

  }).name('Sketch 1').close();
  const e = extrude(12, s).name('Extrude 1');
  const f = chamfer(0.1, e.endFaces(), e.startFaces()).name('Chamfer 1');
  connector('c1', select(face().cylinder()).center());
  color('#525252', f).name('Color 1');
});
