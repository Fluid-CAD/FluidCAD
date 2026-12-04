// @screenshot hideGrid
import { helix, loft } from 'fluidcad/core';

// Two helices about the Z axis, one turn each, the same pitch: radius 20
// inside, radius 50 outside.
const inner = helix('z').radius(20).pitch(30).turns(1);
const outer = helix('z').radius(50).pitch(30).turns(1);

// Curves of their own are profiles too, and they need not lie in a plane:
// the skin between the two is a spiral ramp.
// highlight-next-line
const ramp = loft(inner, outer).surface()
