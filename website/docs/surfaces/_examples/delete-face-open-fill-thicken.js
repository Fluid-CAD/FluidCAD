// @screenshot hideGrid
import { sketch, extrude, plane, point, deleteFace, fill, thicken } from 'fluidcad/core';
import { fix } from 'fluidcad/constraints';
import { rect } from 'fluidcad/shapes';

// A 40 x 20 box, 10 high.
sketch('xy', () => {
  rect([0, 0], 40, 20);
});
const box = extrude(10);

// A point 8 above the middle of its top, for the lid to rise to.
const marks = sketch(plane('xy', 18), () => {
  const p = point([20, 10]);
  fix(p, [20, 10]);
  return { p };
});

// Open the top, fill the rim with a lid domed up to the point, and thicken
// the two 1 toward the inside. .new() keeps the lid a surface of its own;
// without it the lid would join the opened box into a solid, with nothing
// left to thicken. Each is thickened on its own, then the two solids are
// added together: inward they overlap along the rim and fuse into one, a
// closed box again. Outward (a positive thickness) they would only touch
// along the rim, and thicken refuses them.
// highlight-start
const opened = deleteFace(box.endFaces()).mode('open');
const lid = fill(opened.boundaryEdges()).guides(marks.geometries.p).new();
thicken(-1, [opened, lid]);
// highlight-end
