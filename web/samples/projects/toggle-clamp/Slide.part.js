import { chamfer, circle, color, connector, cut, extrude, hole, line, origin, part, repeat, sketch, xAxis, yAxis } from 'fluidcad/core';
import { coincident, diameter, distance, horizontal, vertical } from 'fluidcad/constraints';
import { edge } from 'fluidcad/filters';

export const slide = part('Slide', () => {
  const s = sketch('xz', () => {
    const c1 = circle([0, 0], 10);
    coincident(c1.center(), origin());
    diameter(c1, 10);

  }).name('Sketch 1').close();
  const e = extrude(100, s).name('Extrude 1');
  const s2 = sketch('xy', () => {
    const l1 = line([-7.56, -8.56], [-3.22, -8.56]);
    const l2 = line([-3.22, -8.56], [-3.22, 0]);
    const l3 = line([-3.22, 0], [-7.56, 0]);
    const l4 = line([-7.56, 0], [-7.56, -8.56]);
    coincident(l1.end(), l2.start());
    coincident(l2.end(), l3.start());
    coincident(l3.end(), l4.start());
    coincident(l4.end(), l1.start());
    horizontal(l1);
    horizontal(l3);
    vertical(l2);
    vertical(l4);
    coincident(l3.start(), xAxis());
    distance(l2, yAxis(), 2);
    distance(l3.start(), l3.end(), 5);
    distance(l4.start(), l4.end(), 11);

  }).name('Sketch 2').close();
  const f = cut(s2).symmetric().name('Cut 1');
  repeat('mirror', 'yz', f).name('Repeat 1');
  const s3 = sketch('yz', () => {
    const c2 = circle([-6.29, 0], 5);
    coincident(c2.center(), xAxis());
    diameter(c2, 5);
    distance(c2.center(), yAxis(), 5);

  }).name('Sketch 3').close();
  const c = cut(s3).symmetric().name('Cut 2');
  const h1 = connector('h1', e.endFaces().center());
  hole(5, h1).depth(17, 118).name('Hole 1');

  const f2 = hole('M6', h1).clearance('normal').depth(12).name('Hole 2');
  chamfer(0.5, f2.startEdges()).name('Chamfer 1');
  color('#a9bccb', e).name('Color 1');
  connector('c1', c.endEdges(edge().above('yz')).center());
  connector('c2', c.endEdges(edge().below('yz')).center());
  connector('c3', c.internalFaces().center());

});
