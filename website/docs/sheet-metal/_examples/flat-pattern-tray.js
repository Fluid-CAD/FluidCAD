// @screenshot skip
import { sketch, line, circle, cut } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2,
// K-factor 0.45. The bend table reads them.
sheetMetal(2);

// The base, 100 × 60.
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

// Four walls 20 high, mitred where they meet: a tray.
flange(20, base.endEdges());

// A hole of 16 through the middle of the base, drawn on its top face. The flat
// pattern is worked out from the folded part, so the hole is in it too.
sketch(base.endFaces(), () => {
    const c = circle([50, 30], 16);
    fix(c.center(), [50, 30]);
    diameter(c, 16);
});
cut();

// No flatPattern() statement: the flat keeps its defaults. The base stays
// fixed, its bottom face on the bench, so the four walls rise toward you: Up.
