// Constraints, global and part parameters, a feature on a face, booleans,
// edges and patterns in one part.
import { arc, circle, cut, cylinder, extrude, fillet, line, origin, param, part, repeat, revolve, shell, sketch, xAxis } from 'fluidcad/core';
import { coincident, diameter, distance, horizontal, midpoint, vertical } from 'fluidcad/constraints';
import { posts } from './helpers/corner-posts.js';
import { finish, holes, width } from './sizes.params.js';

export const housing = part('Housing', () => {
  const height = param('Height', 20, 'number', { min: 5 });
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
  const block = extrude(height);
  fillet(6, block.sideEdges());
  shell(-2, block.endFaces());

  sketch(block.startFaces(), () => {
    const c = circle([20, 0], 5);
    distance(c.center(), origin(), 18);
    coincident(c.center(), xAxis());
    diameter(c, 5);
  });
  const hole = cut();
  repeat('circular', 'z', { count: holes, angle: 360 }, hole);
  if (finish === 'ribbed') {
    cylinder(2, 30);
  }
});

export const knob = part('Knob', () => {
  sketch('xz', () => {
    const base = line([0, 0], [12, 0]);
    const side = line([12, 0], [12, 8]);
    const round = arc([12, 8], [0, 14], [4, 4]);
    line([0, 14], [0, 0]);
    coincident(base.end(), side.start());
    coincident(side.end(), round.start());
    vertical(side);
  });
  revolve('z', 270);
  posts(5, 9);
});
