// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, hem } from 'fluidcad/sheet-metal';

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

// The back and right edges of the top, hemmed alike: where they meet the two
// hems are mitred, the rules' minimal gap apart.
// highlight-next-line
hem(8, [base.endEdges(3), base.endEdges(2)]);
