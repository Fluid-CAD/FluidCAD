// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick.
sheetMetal(2);

// The outline of the base, 100 × 60.
const plate = sketch("xy", () => {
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
});

// The base: the outline filled, as thick as the rules say.
const base = tab(plate).name('Tab 1');

// A square drawn on the top face of the base, half of it past the edge.
const ear = sketch(base.endFaces(), () => {
    const b = line([90, 20], [110, 20]);
    const r = line([110, 20], [110, 40]);
    const t = line([110, 40], [90, 40]);
    const l = line([90, 40], [90, 20]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [90, 20]);
    distance(b.start(), b.end(), 20);
    distance(r.start(), r.end(), 20);
});

// Drawn on a wall, the tab is added inside that wall's thickness and merges with it.
tab(ear).name('Tab 2');
