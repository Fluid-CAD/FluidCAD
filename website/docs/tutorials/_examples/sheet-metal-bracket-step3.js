import { sketch, line, circle, origin, xAxis, yAxis } from "fluidcad/core";
import { coincident, horizontal, vertical, distance, diameter } from "fluidcad/constraints";
import { sheetMetal, tab, flange, cutout, hem } from "fluidcad/sheet-metal";

// 1. The rules: every wall of the part is a 2 mm sheet.
sheetMetal(2);

// 2. The base: an 80 × 50 rectangle from the origin, made a flat tab.
const baseSketch = sketch("xy", () => {
  const l1 = line([0, 0], [80, 0]);
  const l2 = line([80, 0], [80, 50]);
  const l3 = line([80, 50], [0, 50]);
  const l4 = line([0, 50], [0, 0]);
  coincident(l1.end(), l2.start());
  coincident(l2.end(), l3.start());
  coincident(l3.end(), l4.start());
  coincident(l4.end(), l1.start());
  horizontal(l1);
  horizontal(l3);
  vertical(l2);
  vertical(l4);
  distance(l1.start(), l1.end(), 80);
  distance(l2.start(), l2.end(), 50);
  coincident(l1.start(), origin());
}).name("Base sketch").close();
const base = tab(baseSketch).name("Base");

// 3. The upright: a 40 mm flange on the base's back edge.
const upright = flange(40, base.endEdges(3)).name("Upright");
