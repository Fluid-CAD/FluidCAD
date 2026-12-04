// @screenshot hideGrid
import { sketch, circle, revolve } from 'fluidcad/core';
import { diameter, fix } from 'fluidcad/constraints';

// A closed profile: a Ø20 circle 40 off the Z axis.
sketch('xz', () => {
  const c = circle([40, 15], 20);
  fix(c.center(), [40, 15]);
  diameter(c, 20);
});

// As a solid this is a ring. As a surface it is the ring's skin only: the
// circle is turned and its inside is not filled. Three quarters of a turn
// show the hollow; a full turn closes the wall on itself, a torus wall with
// no rim at all, and still a surface.
// highlight-next-line
const wall = revolve('z', 270).surface()
