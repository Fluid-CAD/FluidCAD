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
// fill is that plane exactly: a flat lid. The tube is not changed; the lid
// is a surface of its own, lying on the rim.
// highlight-next-line
const lid = fill(tube.endEdges());

// Painted only so the picture tells the lid from the tube.
color('#5b9bd5', lid);
