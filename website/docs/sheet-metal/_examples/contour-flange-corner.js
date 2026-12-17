// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, contourFlange } from 'fluidcad/sheet-metal';

sheetMetal(2);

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
const base = tab(plate);

// The lip of the previous example, drawn square to the front edge.
const lip = sketch("yz", () => {
    const up = line([0, 2], [0, 32]);
    const out = line([0, 32], [-20, 32]);
    coincident(up.end(), out.start());
    vertical(up);
    horizontal(out);
    fix(up.start(), [0, 2]);
    distance(up.start(), up.end(), 30);
    distance(out.start(), out.end(), 20);
});

// Along the front and the left edge: the two sections mitred where they
// meet, a corner relief where their first bends meet.
// highlight-next-line
contourFlange(lip, [base.endEdges(1), base.endEdges(0)]);
