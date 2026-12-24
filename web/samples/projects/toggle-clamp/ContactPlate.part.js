import { chamfer, circle, color, connector, extrude, loft, origin, part, plane, sketch } from 'fluidcad/core';
import { coincident, diameter } from 'fluidcad/constraints';

export const contactPlate = part('Contact plate', () => {
  const s = sketch('xy', () => {
    const c1 = circle([0, 0], 20);
    coincident(c1.center(), origin());
    diameter(c1, 20);

  }).name('Sketch 1').close();
  const e = extrude(2.5, s).name('Extrude 1');
  const p = plane('xy', 7.5).name('Plane 1');

  const s2 = sketch(p, () => {
    const c2 = circle([0, 0], 10);
    coincident(c2.center(), origin());
    diameter(c2, 10);

  }).name('Sketch 2').close();
  const e2 = extrude(9-7.5, s2).name('Extrude 2');
  loft(e.endFaces(), e2.startFaces()).name('Loft 1');
  const s3 = sketch(e2.endFaces(), () => {
    const c3 = circle([0, 0], 10);
    coincident(c3.center(), origin());
    diameter(c3, 6);

  }).name('Sketch 3').close();
  const e3 = extrude(10, s3).name('Extrude 3');
  const f = chamfer(0.5, e3.endEdges()).name('Chamfer 1');
  connector('c1', e3.startFaces().center());
  color('dimgray', f).name('Color 1');
});
