// @screenshot hideGrid
import { sketch, plane, line, circle } from 'fluidcad/core';
import { coincident, diameter, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, loftedFlange } from 'fluidcad/sheet-metal';

// The rules of the part: a sheet 2 thick, bent to an inside radius of 2.
sheetMetal(2);

// A circle of diameter 100 on the top plane.
const wide = sketch("xy", () => {
    const c = circle([0, 0], 100);
    fix(c.center(), [0, 0]);
    diameter(c, 100);
});

// A circle of diameter 60 on a plane 80 above, on the same axis.
const narrow = sketch(plane("xy", { offset: 80 }), () => {
    const c = circle([0, 0], 60);
    fix(c.center(), [0, 0]);
    diameter(c, 60);
});

// The two circles are on one axis: a cone, rolled smooth.
// highlight-next-line
loftedFlange(wide, narrow).rolled();
