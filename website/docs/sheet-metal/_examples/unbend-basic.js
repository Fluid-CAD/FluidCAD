// @screenshot hideGrid crop 0,34,100,66 extent 1440x780
import { sketch, line, plane } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, flange, cutout, unbend, rebend } from 'fluidcad/sheet-metal';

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

// A flange 40 up on the right edge: an L.
const f = flange(40, base.endEdges(2));

// The bend laid flat: the plate is now 136.6 long.
const u = unbend(f);

// A slot 20 × 10 across the old bend line, on the flat's top face.
const slot = sketch(plane("xy", { offset: 2 }), () => {
    const b = line([90, 25], [110, 25]);
    const r = line([110, 25], [110, 35]);
    const t = line([110, 35], [90, 35]);
    const l = line([90, 35], [90, 25]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [90, 25]);
    distance(b.start(), b.end(), 20);
    distance(r.start(), r.end(), 10);
});
cutout(slot);

// Folded back: the slot runs from the plate round the bend up the flange.
rebend(u);
