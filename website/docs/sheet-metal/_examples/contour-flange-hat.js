// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, contourFlange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// A hat on the front plane: a 20 brim, 30 up, 40 across, 30 down, a 20 brim.
const hat = sketch("xz", () => {
    const a = line([0, 0], [20, 0]);
    const b = line([20, 0], [20, 30]);
    const c = line([20, 30], [60, 30]);
    const d = line([60, 30], [60, 0]);
    const e = line([60, 0], [80, 0]);
    coincident(a.end(), b.start());
    coincident(b.end(), c.start());
    coincident(c.end(), d.start());
    coincident(d.end(), e.start());
    horizontal(a);
    vertical(b);
    horizontal(c);
    vertical(d);
    horizontal(e);
    fix(a.start(), [0, 0]);
    distance(a.start(), a.end(), 20);
    distance(b.start(), b.end(), 30);
    distance(c.start(), c.end(), 40);
    distance(d.start(), d.end(), 30);
    distance(e.start(), e.end(), 20);
});

// Every segment a wall, every corner a bend: a hat channel 120 long.
// highlight-next-line
contourFlange(hat).distance(120);
