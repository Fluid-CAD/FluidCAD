import { arc, chamfer, circle, color, connector, extrude, line, origin, part, select, sketch, xAxis } from 'fluidcad/core';
import { coincident, diameter, distance, equal, radius, tangent } from 'fluidcad/constraints';
import { edge } from 'fluidcad/filters';

export const cam = part('Cam', () => {
  const s = sketch('xy', () => {
    const l1 = line([0, -5], [40, -5]);
    const a1 = arc([40, -5], [40, 5], [40, 0]);
    const l2 = line([40, 5], [0, 5]);
    const a2 = arc([0, 5], [0, -5], [0, 0]);
    const c1 = circle([0, 0], 5);
    const c2 = circle([40, 0], 5);
    coincident(l1.end(), a1.start());
    coincident(a1.end(), l2.start());
    coincident(l2.end(), a2.start());
    coincident(a2.end(), l1.start());
    tangent(l1, a1);
    tangent(a1, l2);
    tangent(l2, a2);
    tangent(a2, l1);
    equal(a1, a2);
    distance(a2.center(), a1.center(), 40);
    radius(a1, 5);
    coincident(a2.center(), origin());
    coincident(a1.center(), xAxis());
    coincident(c1.center(), origin());
    diameter(c1, 5);
    coincident(c2.center(), a1.center());
    diameter(c2, 5);

  }).name('Sketch 1').close();
  const e = extrude(4, s).name('Extrude 1');
  const f = chamfer(0.5, e.endEdges(edge().nearest('x')), e.startEdges(edge().nearest('x'))).name('Chamfer 1');
  connector('c1', select(edge().holeOf(e.endFaces()).nearest('x')).center());
  connector('c2', select(edge().holeOf(e.endFaces()).farthest('x')).center());
  color('#b3b3b3', f).name('Color 1');
});
