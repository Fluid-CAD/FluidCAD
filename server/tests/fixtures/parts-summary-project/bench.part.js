// A test model the provider is tried on: a plate and a pin, two parts. It
// sits outside providers/, so it is not packed.

import { part, sketch, line, extrude, cylinder } from 'fluidcad/core';
import { coincident, fix } from 'fluidcad/constraints';

export const plate = part('Plate', () => {
  sketch('xy', () => {
    const a = line([0, 0], [40, 0]); const b = line([40, 0], [40, 20]); const c = line([40, 20], [0, 20]); const d = line([0, 20], [0, 0]);
    coincident(a.end(), b.start()); coincident(b.end(), c.start()); coincident(c.end(), d.start()); coincident(d.end(), a.start());
    fix(a.start(), [0, 0]); fix(b.start(), [40, 0]); fix(c.start(), [40, 20]); fix(d.start(), [0, 20]);
  });
  extrude(5);
});

export const pin = part('Pin', () => {
  cylinder(3, 12);
});
