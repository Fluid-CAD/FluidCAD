import type { Files } from './engine.ts';

/** A small part for the tests that edit: a plate as wide as a global parameter says, and a sketch on it nothing is made of yet. */
export const PLATE: Files = {
  'init.js': `import { init } from 'fluidcad'\n\nexport default await init()\n`,
  'fluidcad.json': '{ "unit": "mm" }',
  'sizes.params.js': `import { param } from 'fluidcad/core';\n\nexport const width = param('Width', 60);\n`,
  'plate.part.js': `import { circle, extrude, line, origin, part, sketch } from 'fluidcad/core';
import { coincident, diameter, distance, horizontal, midpoint, vertical } from 'fluidcad/constraints';
import { width } from './sizes.params.js';

export const plate = part('Plate', () => {
  sketch('xy', () => {
    const bottom = line([-30, -20], [30, -20]);
    const right = line([30, -20], [30, 20]);
    const top = line([30, 20], [-30, 20]);
    const left = line([-30, 20], [-30, -20]);
    coincident(bottom.end(), right.start());
    coincident(right.end(), top.start());
    coincident(top.end(), left.start());
    coincident(left.end(), bottom.start());
    horizontal(bottom);
    horizontal(top);
    vertical(right);
    vertical(left);
    midpoint(origin(), bottom.start(), top.start());
    distance(bottom.start(), bottom.end(), width);
    distance(right.start(), right.end(), 40);
  });
  const base = extrude(10);

  sketch(base.endFaces(), () => {
    const c = circle([0, 0], 20);
    coincident(c.center(), origin());
    diameter(c, 20);
  });
});
`,
};
