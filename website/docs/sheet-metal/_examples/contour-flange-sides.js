// @screenshot view front hideGrid hideDimensions hidePositional
import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, contourFlange } from 'fluidcad/sheet-metal';

sheetMetal(2);

// The same L three times on the front plane: 40 along x, then 30 up.
const ell = (x) => sketch("xz", () => {
    const along = line([x, 0], [x + 40, 0]);
    const up = line([x + 40, 0], [x + 40, 30]);
    coincident(along.end(), up.start());
    horizontal(along);
    vertical(up);
    fix(along.start(), [x, 0]);
    distance(along.start(), along.end(), 40);
    distance(up.start(), up.end(), 30);
});

// Each swept 40 back from the front plane, so the drawn L stays in front.
// Left (the default): the sheet inside the L, the lines its outside faces.
contourFlange(ell(0)).distance(0, 40);
// Right: the sheet outside the L, the lines its inside faces.
contourFlange(ell(70)).distance(0, 40).side('right');
// Center: half the thickness each side of the lines.
contourFlange(ell(140)).distance(0, 40).side('center');

// The same Ls again, drawn on their own and left on show.
ell(0);
ell(70);
ell(140);
