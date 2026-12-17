// @screenshot hideGrid
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, flange, hem, cutout } from 'fluidcad/sheet-metal';

// 1. The rules: a sheet 1.5 thick, bent to an inside radius of 1.5.
sheetMetal(1.5);

// 2. The base: a plate 120 × 80.
const base = tab(sketch("xy", () => {
    const b = line([0, 0], [120, 0]);
    const r = line([120, 0], [120, 80]);
    const t = line([120, 80], [0, 80]);
    const l = line([0, 80], [0, 0]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [0, 0]);
    distance(b.start(), b.end(), 120);
    distance(r.start(), r.end(), 80);
}));

// 3. Four walls 40 high on the whole outline, mitred at the corners.
const walls = flange(40, base.endEdges());

// 4. A hem along the top of the back wall, folded inward.
hem(6, walls.endEdges(3));

// 5. An opening 30 × 12 for a connector, drawn on the front wall's outside
// face and cut through that wall only: the back wall is in line with it.
const port = sketch(walls.endFaces(1), () => {
    const b = line([45, 15], [75, 15]);
    const r = line([75, 15], [75, 27]);
    const t = line([75, 27], [45, 27]);
    const l = line([45, 27], [45, 15]);
    coincident(b.end(), r.start());
    coincident(r.end(), t.start());
    coincident(t.end(), l.start());
    coincident(l.end(), b.start());
    horizontal(b);
    vertical(r);
    horizontal(t);
    vertical(l);
    fix(b.start(), [45, 15]);
    distance(b.start(), b.end(), 30);
    distance(r.start(), r.end(), 12);
});
cutout(port).through("first");
