import { cylinder, repeat } from 'fluidcad/core';

/** `count` posts in a circle: statements of the part that calls this. */
export function posts(count, radius) {
  const post = cylinder(3, 14).translate(radius, 0, 0);
  repeat('circular', 'z', { count, angle: 360 }, post);
  return post;
}
