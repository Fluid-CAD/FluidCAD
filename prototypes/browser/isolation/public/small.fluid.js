import { circle, extrude, fillet, sketch } from "fluidcad/core";

sketch("xy", () => {
  circle([0, 0], 80);
});
const block = extrude(30);
fillet(4, block.startEdges());
