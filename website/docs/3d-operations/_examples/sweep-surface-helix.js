// @screenshot hideGrid
import { helix, line, sketch, sweep } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';

// Three turns of a helix about Z, radius 20 and pitch 10.
const spiral = helix('z').radius(20).pitch(10).turns(3);

// A straight line out from the start of the helix.
const blade = sketch('yz', () => {
  const l = line([-20, 0], [-30, 0]);
  fix(l.start(), [-20, 0]);
  fix(l.end(), [-30, 0]);
});

// The line carried along the helix: a helicoid, the face of a screw
// thread, one face per turn.
// highlight-next-line
const helicoid = sweep(spiral, blade).surface()
