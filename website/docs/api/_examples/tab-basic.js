import { sketch, line } from 'fluidcad/core';
import { coincident, distance, fix, horizontal, vertical } from 'fluidcad/constraints';
import { sheetMetal, tab } from 'fluidcad/sheet-metal';

sheetMetal(2);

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

// An ear over the right-hand edge of the plate: still one wall, 2 thick.
const ear = sketch(base.endFaces(), () => {
  const b = line([90, 20], [110, 20]);
  const r = line([110, 20], [110, 40]);
  const t = line([110, 40], [90, 40]);
  const l = line([90, 40], [90, 20]);
  coincident(b.end(), r.start());
  coincident(r.end(), t.start());
  coincident(t.end(), l.start());
  coincident(l.end(), b.start());
  horizontal(b);
  vertical(r);
  horizontal(t);
  vertical(l);
  fix(b.start(), [90, 20]);
  distance(b.start(), b.end(), 20);
  distance(r.start(), r.end(), 20);
});
tab(ear);
