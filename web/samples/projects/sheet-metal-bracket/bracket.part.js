import { circle, color, line, origin, part, sketch, xAxis, yAxis } from 'fluidcad/core';
import { coincident, diameter, distance, horizontal, vertical } from 'fluidcad/constraints';
import { cutout, flange, hem, sheetMetal, tab } from 'fluidcad/sheet-metal';
import { edge } from 'fluidcad/filters';

export const bracket = part('Sheet metal bracket', () => {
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

  // 4. Two Ø6.5 mounting holes through the base, 40 apart.
  const holesSketch = sketch(base.endFaces(), () => {
    const c1 = circle([20, 20], 6.5);
    const c2 = circle([60, 20], 6.5);
    diameter(c1, 6.5);
    diameter(c2, 6.5);
    distance(c1.center(), yAxis(), 20);
    distance(c1.center(), xAxis(), 20);
    horizontal(c1.center(), c2.center());
    distance(c1.center(), c2.center(), 40);
  }).name("Mounting holes sketch").close();
  cutout(holesSketch).name("Mounting holes");

  // 5. A Ø22.5 pass-through in the middle of the upright.
  const passSketch = sketch(upright.startFaces(), () => {
    const c3 = circle([40, 20], 22.5);
    diameter(c3, 22.5);
    distance(c3.center(), yAxis(), 40);
    distance(c3.center(), xAxis(), 20);
  }).name("Pass-through sketch").close();
  cutout(passSketch).name("Pass-through");

  // 6. A closed hem, 6 long, folded over the inside of the upright's top edge.
  hem(6, upright.endEdges(0)).name("Hem");

  color('#a9bccb').name('Color');
});
