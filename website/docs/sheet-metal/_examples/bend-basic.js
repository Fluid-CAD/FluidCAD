// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, bend } from 'fluidcad/sheet-metal';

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

// The bend line, drawn on the top face of the plate, 60 from its left end.
// The sketch returns it, so the bend can name it.
const marks = sketch(base.endFaces(), () => {
    const fold = line([60, 0], [60, 60]);
    vertical(fold);
    fix(fold.start(), [60, 0]);
    distance(fold.start(), fold.end(), 60);
    return { fold };
});

// highlight-next-line
bend(marks.geometries.fold);
// The plate folds along the line: the larger side (60 wide) stays, the other
// side (40 wide) turns 90° up, towards the face the line is drawn on. The
// bend is centred on the line, with the rules' radius and K-factor.
