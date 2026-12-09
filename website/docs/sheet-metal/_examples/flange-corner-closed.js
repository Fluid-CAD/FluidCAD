// @screenshot hideGrid view iso-btl
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// A small base, 40 × 30.
const plate = sketch("xy", () => {
    const b = line([0, 0], [40, 0]);
    const r = line([40, 0], [40, 30]);
    const t = line([40, 30], [0, 30]);
    const l = line([0, 30], [0, 0]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [0, 0]);
    distance(b.start(), b.end(), 40);
    distance(r.start(), r.end(), 30);
});
const base = tab(plate);

// Two neighbouring edges, the front and the right one: their corner is mitred,
// with no cut: the mitred walls and bends meet the gap apart.
// highlight-next-line
flange(15, [base.endEdges(1), base.endEdges(2)]).cornerRelief('closed');
