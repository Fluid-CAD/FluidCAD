// A model over the conformance project's features and helpers: statements in
// a sketch, a part body, a helper of another file, a loop, a class and a callback.
import { circle, cut, cylinder, extrude, fillet, line, part, select, sketch } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';
import { edge, face } from 'fluidcad/filters';
import { standoff } from '../features/standoff.feature.js'; import { twist } from '../features/twist.feature.js';
import { fastener } from '../features/fastener.feature.js';
import * as sizes from './helpers/sizes.js';
import { post } from './post.js';

const corners = [[0, 0], [40, 0], [40, 30], [0, 30]];

class Pins {
  constructor(count) {
    this.pins = Array.from({ length: count }, (_, n) => this.pin(n));
  }

  pin(n) { return cylinder(1 + n, 4).new(); }
}

const outline = () => sketch('xy', () => {
  const sides = corners.map((from, n) => line(from, corners[(n + 1) % 4])); sides.forEach((side, n) => {
    fix(side.start(), corners[n]); coincident(side.end(), sides[(n + 1) % 4].start());
  });
});

export const plate = part('Plate', () => {
  outline(); const body = extrude(5);
  fillet(1, select(edge().verticalTo('xy')));
  standoff(body.endFaces(), { height: 8 }); const top = body.endFaces();
  fastener(top.center(), { size: 'm4', depth: 4 });
  sketch(body.endFaces(), () => { circle([8, 8], sizes.SPACER_RADIUS * 10); });
  cut(2);
  twist(select(face().onPlane('xy', 0)), { height: 3, angle: 5 }).new();
  for (const n of [1, 2]) post(n); post(3);
  new Pins(2);
});
