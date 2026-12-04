// @screenshot hideGrid
import { sketch, circle, extrude, fill, color, origin } from 'fluidcad/core';
import { coincident, diameter } from 'fluidcad/constraints';

// A circle extruded 30 up on the Surface tab: a tube open at both ends.
const ring = sketch('xy', () => {
  const c = circle([0, 0], 40);
  coincident(c.center(), origin());
  diameter(c, 40);
});
const tube = extrude(30, ring).surface();

// Surfaces › Fill with the tube's top rim double-clicked into Boundary. The
// rim is one closed loop lying in a plane, and nothing else is asked, so the
// fill is that plane exactly: a flat lid. The rim is the tube's, so the lid
// joins the tube: one surface, a cup still open at the bottom.
// highlight-next-line
const lid = fill(tube.endEdges());

// lid.faces() is the lid's own face, painted only so the picture tells it
// from the tube.
color('#5b9bd5', lid.faces());
