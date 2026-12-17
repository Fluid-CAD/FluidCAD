// @screenshot hideGrid view front crop 40,0,60,100
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, jog } from 'fluidcad/sheet-metal';

sheetMetal(2);

// A plate 100 × 60.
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

// The jog line on the top face, 60 from the left end.
const marks = sketch(base.endFaces(), () => {
    const step = line([60, 0], [60, 60]);
    vertical(step);
    fix(step.start(), [60, 0]);
    distance(step.start(), step.end(), 60);
    return { step };
});

// highlight-next-line
jog(marks.geometries.step, 10).angle(45);
// Two 45° bends: the wall between them slopes instead of standing square.
// The offset is still measured square to the walls.
