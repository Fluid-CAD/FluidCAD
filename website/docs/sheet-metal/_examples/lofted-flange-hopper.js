// @screenshot hideGrid
import { sketch, plane, line, circle } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, loftedFlange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// A 60 square on the top plane.
const small = sketch("xy", () => {
    const b = line([-30, -30], [30, -30]);
    const r = line([30, -30], [30, 30]);
    const t = line([30, 30], [-30, 30]);
    const l = line([-30, 30], [-30, -30]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [-30, -30]);
    distance(b.start(), b.end(), 60);
    distance(r.start(), r.end(), 60);
});

// A 100 square on a plane 50 above.
const large = sketch(plane("xy", { offset: 50 }), () => {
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

// Four walls, and one bend of the rules' radius where two of them meet.
// highlight-next-line
loftedFlange(small, large);
