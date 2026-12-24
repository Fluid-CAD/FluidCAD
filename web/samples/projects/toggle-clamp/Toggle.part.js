import { arc, circle, color, connector, extrude, fillet, line, loft, origin, part, point, project, select, sketch, yAxis } from 'fluidcad/core';
import { coincident, diameter, distance, equal, horizontal, radius, symmetric, tangent, vertical } from 'fluidcad/constraints';
import { edge, face } from 'fluidcad/filters';

export const toggle = part('Toggle', () => {
  const s = sketch('xz', () => {
    const l1 = line([3, -8], [-20, -8]);
    const a1 = arc([-20, -8], [-20, 8], [-20, 0]).cw();
    const l2 = line([-20, 8], [-12, 8]);
    const l3 = line([-8, 12], [-8, 22]);
    const l4 = line([-8, 22], [8, 22]);
    const l5 = line([8, 22], [8, -3]);
    const c1 = circle([-20, 0], 5);
    const c2 = circle([0, 0], 5);
    const a2 = arc([-12, 8], [-8, 12], [-12, 12]);
    const a9 = arc([8, -3], [3, -8], [3, -3]).cw();
    coincident(a1.start(), l1.end());
    tangent(l1, a1);
    coincident(l2.start(), a1.end());
    tangent(a1, l2);
    vertical(l3);
    coincident(l4.start(), l3.end());
    coincident(l5.start(), l4.end());
    vertical(l5);
    horizontal(l2);
    coincident(c1.center(), a1.center());
    distance(c1.center(), c2.center(), 20, 'x');
    equal(c1, c2);
    diameter(c1, 5);
    radius(a1, 8);
    distance(l5, l3, 16);
    coincident(a2.start(), l2.end());
    coincident(a2.end(), l3.start());
    tangent(l2, a2);
    tangent(a2, l3);
    radius(a2, 4);
    horizontal(c2.center(), a1.center());
    horizontal(l1);
    coincident(c2.center(), origin());
    symmetric(l4.end(), l3.end(), yAxis());
    distance(l4, c2.center(), 22);
    coincident(a9.start(), l5.end());
    coincident(a9.end(), l1.start());
    tangent(l5, a9);
    tangent(a9, l1);
    radius(a9, 5);

  }).name('Sketch 1').close();

  const e = extrude(4, s).symmetric().name('Extrude 1');
  const s2 = sketch('yz', () => {
    const prj1 = project(e.sideEdges(edge().convex().below('yz'))).guide();

    const l6 = line([-8, 47], [8, 47]);
    const l7 = line([8, 47], [8, 52]);
    const l9 = line([11, 61], [11, 81]);
    const a3 = arc([11, 81], [0, 92], [0, 81]);
    const p1 = point([11, 61]);
    const a4 = arc([11, 61], [9, 54.99], [1, 61]).cw();
    const a5 = arc([8, 52], [9, 54.99], [13, 52]).cw();
    const a6 = arc([-11, 61], [-9, 55], [-1, 61]);
    const l10 = line([-8, 47], [-8, 52]);
    const a7 = arc([-8, 52], [-9, 55], [-13, 52]);
    const l11 = line([-11, 61], [-11, 81]);
    const a8 = arc([-11, 81], [0, 92], [0, 81]).cw();
    coincident(l7.start(), l6.end());
    vertical(l7);
    vertical(l9);
    coincident(a3.center(), yAxis());
    coincident(a3.start(), l9.end());
    coincident(a3.end(), yAxis());
    tangent(a3, l9);
    radius(a3, 11);
    distance(l6, a3.end(), 45);
    distance(prj1, l6, 25);
    distance(l7, yAxis(), 8);
    symmetric(l6.end(), l6.start(), yAxis());
    coincident(a4.start(), l9.start());
    tangent(l9, a4);
    coincident(p1, l9);
    radius(a4, 10);
    coincident(a5.start(), l7.end());
    tangent(l7, a5);
    radius(a5, 5);
    coincident(a5.end(), a4.end());
    distance(l9.start(), l9.end(), 20);
    tangent(a4, a5);
    symmetric(a4, a6, yAxis());
    symmetric(l7, l10, yAxis());
    symmetric(a5, a7, yAxis());
    symmetric(l9, l11, yAxis());
    symmetric(a3, a8, yAxis());

  }).name('Sketch 2').close();

  const e2 = extrude(4, s2).symmetric().name('Extrude 2');
  const lf = loft(e.sideFaces(face().farthest('z')), e2.sideFaces(face().parallelTo('xy'))).connect(e.endEdges(edge().farthest('z')).end(), e2.sideEdges(edge().above('yz').parallelTo('xz').nearest('z').nearest('y')).start()).startCondition('normal').endCondition('normal').name('Loft 1');
  const f = fillet(0.1, lf.sideEdges(edge().notLine()), e.endEdges(0, 1, 2, 6, 7), e2.sideEdges(10, 12, 13, 15, 16, 18, 19, 21, 22, 23, 24, 26, 27, 29, 30, 31), e.startEdges(0, 1, 2, 6, 7), select(edge().parallelTo('yz').parallelTo('xz').below('xy', 53).line())).name('Fillet 1');
  connector('c1', e.internalFaces(face().farthest('x')).center());
  connector('c2', e.startEdges(edge().circle().nearest('x')).center());
  connector('c3', e.endEdges(edge().circle().nearest('x')).center());
  connector('c4', e.internalFaces(face().nearest('x')).center());
  color('tomato', f).name('Color 1');

});
