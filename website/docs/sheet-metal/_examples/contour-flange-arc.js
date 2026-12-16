// @screenshot hideGrid
import { sketch, line, arc } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, radius, tangent, vertical } from 'fluidcad/constraints';
import { sheetMetal, contourFlange } from 'fluidcad/sheet-metal';

sheetMetal(2);

// A segment, an arc of radius 20 tangent to it, and a segment tangent to the arc.
const profile = sketch("xz", () => {
    const floor = line([0, 0], [30, 0]);
    const roll = arc([30, 0], [50, 20], [30, 20]);
    const wall = line([50, 20], [50, 50]);
    coincident(floor.end(), roll.start());
    coincident(roll.end(), wall.start());
    tangent(floor, roll);
    tangent(roll, wall);
    horizontal(floor);
    vertical(wall);
    fix(floor.start(), [0, 0]);
    distance(floor.start(), floor.end(), 30);
    distance(wall.start(), wall.end(), 30);
    radius(roll, 20);
});

// The arc keeps its radius: one bend of inside radius 18 (the sheet is on
// the inside of the drawn arc), no extra bend at the tangent joints.
contourFlange(profile).distance(60);
