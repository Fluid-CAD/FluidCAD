// @screenshot hideGrid
import { sketch, line, circle, plane } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, flange, cutout } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// The base: a plate 100 × 60.
const base = tab(sketch("xy", () => {
    const b = line([0, 0], [100, 0]);
    const r = line([100, 0], [100, 60]);
    const t = line([100, 60], [0, 60]);
    const l = line([0, 60], [0, 0]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [0, 0]);
    distance(b.start(), b.end(), 100);
    distance(r.start(), r.end(), 60);
}));

// The right side turned up at 60°: a sloping wall 30 long.
flange(30, base.endEdges(2)).angle(60);

// A circle 8 across on a plane 50 above the plate, over the sloping wall.
const marks = sketch(plane("xy", { offset: 50 }), () => {
    const c = circle([108, 30], 8);
    fix(c.center(), [108, 30]);
    diameter(c, 8);
});

// highlight-next-line
cutout(marks);
// The circle is projected straight down onto the wall: tilted 60° to the
// sketch, the wall takes it as an ellipse 8 × 16. The hole is cut square to
// the wall, through its thickness.
