// @screenshot hideGrid
import { sketch, circle, extrude, fill, color, origin } from 'fluidcad/core';
import { coincident, diameter } from 'fluidcad/constraints';

// A round post, 30 across and 20 high: a solid.
sketch('xy', () => {
  const c = circle([0, 0], 30);
  coincident(c.center(), origin());
  diameter(c, 30);
});
const post = extrude(20);

// The post's top rim lies between two faces: its flat top and its round
// wall. A tangent fill can follow only one of them, and `.adjacent()` says
// which: the wall. The fill leaves the rim going straight up, as the wall
// does, and closes over the post as a dome. With the top face listed
// instead, it would lie flat on it.
// highlight-next-line
const dome = fill(post.endEdges()).continuity('g1').adjacent(post.sideFaces());

color('#5b9bd5', dome);
