// @screenshot hideGrid
import { sketch, line, arc, extrude, offset, color } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';

// An open profile: a line, an arc and a line drawn end to end.
const profile = sketch('xy', () => {
  const a = line([0, 0], [30, 0]);
  const b = arc([30, 0], [50, 20], [30, 20]);
  const c = line([50, 20], [50, 45]);
  coincident(a.end(), b.start());
  coincident(b.end(), c.start());
  tangent(a, b);
  tangent(b, c);
  horizontal(a);
  vertical(c);
  fix(a.start(), [0, 0]);
  distance(a.start(), a.end(), 30);
  radius(b, 20);
  distance(c.start(), c.end(), 25);
});

// The profile extruded 25 up on the Surface tab: a ribbon of three faces.
const ribbon = extrude(25, profile).surface();

// Surfaces › Offset with the ribbon picked whole: a second ribbon 6 away,
// on the ribbon's own side (the left of each curve as it was drawn, seen
// from above: into the bend). The arc's radius shrinks from 20 to 14; the
// flat faces move 6 and stay tangent to it. The source ribbon stays.
// highlight-next-line
const inner = offset(6, ribbon);

color('#5b9bd5', inner);
