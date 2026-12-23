import {section, breakpoint, shell, loft, plane, yAxis, xAxis, bezier, project, origin, circle, sketch, part } from 'fluidcad/core';
import { symmetric, distance, diameter, coincident } from 'fluidcad/constraints';
const s = sketch('xy', () => {
  const c1 = circle([0, 0], 20);
  coincident(c1.center(), origin());
  diameter(c1, 20);

}).close();
const g = sketch('xz', () => {
  const prj1 = project(s).guide();
  const bz1 = bezier([10, 0], [35.45, 20], [0, 31.61], [10, 50]);
  const bz2 = bezier([-10, 0], [-35.45, 20], [0, 31.61], [-10, 50]);
  coincident(bz1.point(0), prj1.end());
  distance(bz1.point(3), xAxis(), 50);
  coincident(bz1.point(2), yAxis());
  distance(bz1.point(1), xAxis(), 20);
  distance(bz1.point(3), yAxis(), 10);
  symmetric(bz1.point(0), bz2.point(0), yAxis());
  symmetric(bz1.point(1), bz2.point(1), yAxis());
  symmetric(bz1.point(2), bz2.point(2), yAxis());
  symmetric(bz1.point(3), bz2.point(3), yAxis());

}).close();
const p = plane('xy', 50);
const s2 = sketch(p, () => {
  const c2 = circle([0, 0], 15);
  coincident(c2.center(), origin());
  diameter(c2, 20);

}).close();

const lf = loft(s, s2).guides(g);

section('A-A', 'xy', { offset: 20.2192 });
shell(-2, lf.endFaces());
