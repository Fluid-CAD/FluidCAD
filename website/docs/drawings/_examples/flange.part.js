// @screenshot skip
import { circle, cut, extrude, part, section, sketch } from 'fluidcad/core';

// A flange, drawn in the top plane: a disc 100 across and 12 thick, a hub
// 40 across standing 30 high in its middle, a 20 mm bore through both, and
// three 10 mm holes through the disc on a bolt circle of radius 35, at 90°,
// 210° and 330° — no straight line through the middle meets two of them, so
// a section that shows two needs a cutting line with a bend. Each feature
// is named, so a drawing can reference it, and the part saves one section:
// 'Middle', the YZ plane, which passes through the bore and the hole at 90°.
export const flange = part('Flange', () => {
  sketch('top', () => {
    circle([0, 0], 100);
  });
  extrude(12).name('Disc');

  sketch('top', () => {
    circle([0, 0], 40);
  });
  extrude(30).name('Hub');

  sketch('top', () => {
    circle([0, 0], 20);
  });
  cut(-30).name('Bore');

  const reach = 35;
  sketch('top', () => {
    for (const degrees of [90, 210, 330]) {
      const angle = (degrees * Math.PI) / 180;
      circle([reach * Math.cos(angle), reach * Math.sin(angle)], 10);
    }
  });
  cut(-12).name('Holes');

  section('Middle', 'yz');
});
