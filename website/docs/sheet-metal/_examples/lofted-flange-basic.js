// @screenshot hideGrid
import { sketch, plane, line, circle } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, loftedFlange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// A plain 100 square on the top plane: no rounded corners.
const base = sketch("xy", () => {
    const b = line([-50, -50], [50, -50]);
    const r = line([50, -50], [50, 50]);
    const t = line([50, 50], [-50, 50]);
    const l = line([-50, 50], [-50, -50]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [-50, -50]);
    distance(b.start(), b.end(), 100);
    distance(r.start(), r.end(), 100);
});

// A circle of diameter 60 on a plane 80 above.
const top = sketch(plane("xy", { offset: 80 }), () => {
    const c = circle([0, 0], 60);
    fix(c.center(), [0, 0]);
    diameter(c, 60);
});

// Four flat sides, and each corner fanned out to its quarter of the circle.
// highlight-next-line
loftedFlange(base, top);
