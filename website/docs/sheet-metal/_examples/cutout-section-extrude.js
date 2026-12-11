// @screenshot hideGrid view front crop 62,0,38,100
import { sketch, line, circle, plane, extrude } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { rect } from 'fluidcad/shapes';
import { sheetMetal, tab, flange } from 'fluidcad/sheet-metal';

// The part of cutout-basic.js, seen from the front and cut open through the
// middle of the hole: the picture beside the code of the guide.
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

// The right side turned up at 60°: a sloping wall 30 long.
flange(30, base.endEdges(2)).angle(60);

// A circle 8 across on a plane 50 above the plate, over the sloping wall.
const marks = sketch(plane("xy", { offset: 50 }), () => {
    const c = circle([108, 30], 8);
    fix(c.center(), [108, 30]);
    diameter(c, 8);
});

// A plain cut: straight down, the sides of the hole upright.
extrude(100, marks).symmetric().remove();

// All but a slice 2 thick through the middle of the hole taken away, to
// show the hole in section.
extrude(-40, sketch(plane("xz", { offset: -30 }), () => {
    rect([-10, -10], 140, 60);
})).remove();
extrude(40, sketch(plane("xz", { offset: -32 }), () => {
    rect([-10, -10], 140, 60);
})).remove();
