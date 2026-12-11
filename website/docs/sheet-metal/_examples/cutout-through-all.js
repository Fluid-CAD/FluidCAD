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

// A channel: the front and the back edges turned up 30.
flange(30, base.endEdges(1));
flange(30, base.endEdges(3));

// A circle 10 across on a plane in front of the channel, parallel to its walls.
const marks = sketch(plane("xz", { offset: 20 }), () => {
    const c = circle([50, 18], 10);
    fix(c.center(), [50, 18]);
    diameter(c, 10);
});

// highlight-next-line
cutout(marks);
// Through every wall the projection meets: a hole in the front wall and
// one in the back wall, in line, for a pin through both.
