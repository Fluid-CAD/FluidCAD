// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, bend } from 'fluidcad/sheet-metal';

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

// Two ears, 20 wide, standing 20 past the back edge: each a square drawn on
// the top face of the plate, partly past its edge, that merges with the wall.
const leftEar = sketch(base.endFaces(), () => {
    const b = line([10, 50], [30, 50]);
    const r = line([30, 50], [30, 80]);
    const t = line([30, 80], [10, 80]);
    const l = line([10, 80], [10, 50]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [10, 50]);
    distance(b.start(), b.end(), 20);
    distance(r.start(), r.end(), 30);
});
tab(leftEar);
const rightEar = sketch(base.endFaces(), () => {
    const b = line([70, 50], [90, 50]);
    const r = line([90, 50], [90, 80]);
    const t = line([90, 80], [70, 80]);
    const l = line([70, 80], [70, 50]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [70, 50]);
    distance(b.start(), b.end(), 20);
    distance(r.start(), r.end(), 30);
});
tab(rightEar);

// A line across the root of each ear, on the back edge of the plate.
const roots = sketch(base.endFaces(), () => {
    const left = line([10, 60], [30, 60]);
    const right = line([70, 60], [90, 60]);
    horizontal(left);
    horizontal(right);
    fix(left.start(), [10, 60]);
    fix(right.start(), [70, 60]);
    distance(left.start(), left.end(), 20);
    distance(right.start(), right.end(), 20);
    return { left, right };
});

// One bend on each line, alike. On the root itself the bend must start at the
// line and lie in the ear (align "start"): centred, half of it would be in
// the plate, which is wider than the ear.
// highlight-next-line
bend([roots.geometries.left, roots.geometries.right]).align("start");
