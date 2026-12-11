// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, bend } from 'fluidcad/sheet-metal';

sheetMetal(2);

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

const marks = sketch(base.endFaces(), () => {
    const fold = line([60, 0], [60, 60]);
    vertical(fold);
    fix(fold.start(), [60, 0]);
    distance(fold.start(), fold.end(), 60);
    return { fold };
});

// The side that moves folds down, away from the face the line is drawn on.
// highlight-next-line
bend(marks.geometries.fold).flip();
