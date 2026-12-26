/**
 * The models the tests load, and where their features are on screen.
 *
 * Coordinates are CSS pixels at the tablet size (1180x820) in the view a
 * fresh page frames the model in. They were read off the evidence the suite
 * was written from (`research_notes/FluidCAD touch and pen usability/
 * live_test_evidence`) and hold for as long as the default view and the
 * layout around the 3D view do; a change to either moves them all at once,
 * and `modelBounds()` says by how much.
 */

/** Nothing: the view a new project opens on, with the origin at its centre. */
export const EMPTY = '';

/**
 * An 80 x 50 x 30 box with a 20 mm hole through it, one corner on the
 * origin. Its top face is 3685.84 mm², the long side face 2400 mm², the
 * short one 1500 mm²; every vertical edge is 30 mm.
 */
export const BOX = `import { sketch, line, circle } from "fluidcad/core";
import { extrude } from "fluidcad/core";

const s = sketch("xy", () => {
  line([0, 0], [80, 0]);
  line([80, 0], [80, 50]);
  line([80, 50], [0, 50]);
  line([0, 50], [0, 0]);
  circle([40, 25], 20);
}).close();
const e = extrude(30, s);
`;

/** Where the box's features are in the default view. */
export const BOX_AT = {
  /** The top face, clear of the hole. */
  topFace: { x: 450, y: 330 },
  /** The short side face, on the right. */
  rightFace: { x: 800, y: 550 },
  /** The vertical edge nearest the viewer: it runs down the screen at this x, so `x + d` is `d` pixels off it, on the right face. */
  frontEdge: { x: 684, y: 610 },
  /** The upper end of that edge. */
  frontVertex: { x: 684, y: 523 },
  /** The hole's rim on the top face, at its leftmost point. */
  holeRim: { x: 548, y: 376 },
  /** Nothing: the background, clear of the model and of every panel. */
  empty: { x: 1000, y: 600 },
  /** The model's outline. */
  bounds: { left: 312, top: 228, right: 915, bottom: 694 },
} as const;

/** A sketch on XY still being edited, with nothing in it: the page opens in sketch mode. */
export const OPEN_SKETCH = `import { sketch } from 'fluidcad/core';
sketch('xy', () => {

}).name('Sketch 1');
`;

/** A sketch still being edited that holds a 30 mm line and a 20 mm circle. */
export const SKETCH_WITH_LINE_AND_CIRCLE = `import { line, circle, sketch } from 'fluidcad/core';
sketch('xy', () => {
  const l1 = line([-40, -25], [-10, -25]);
  const c1 = circle([25, -25], 20);

}).name('Sketch 1');
`;

/** Where that sketch's entities are once the page has framed it. */
export const SKETCH_AT = {
  /** The middle of the line; `y - d` is `d` pixels above it. */
  lineBody: { x: 430, y: 462 },
  /** The line's right end. */
  lineEnd: { x: 556, y: 462 },
  /** The top of the circle; `y - d` is `d` pixels outside it. */
  circleTop: { x: 846, y: 379 },
  /** Nothing: the sketch plane, clear of both. */
  empty: { x: 450, y: 650 },
} as const;

/** The same line, 30 mm by a dimension: its value is a label over the middle of it. */
export const SKETCH_WITH_DIMENSION = `import { line, sketch } from 'fluidcad/core';
import { distance } from 'fluidcad/constraints';
sketch('xy', () => {
  const l1 = line([-40, -25], [40, -25]);
  distance(l1.start(), l1.end(), 80);
}).name('Sketch 1');
`;

/** A finished sketch of one circle, with nothing built on it: what Extrude picks up by itself. */
export const CIRCLE_SKETCH = `import { circle, sketch } from 'fluidcad/core';
const s = sketch('xy', () => {
  const c1 = circle([25, -25], 20);

}).name('Sketch 1').close();
`;

/** That circle extruded 40 mm: a cylinder with a rim at each end. */
export const CYLINDER = `import { extrude, circle, sketch } from 'fluidcad/core';
const s = sketch('xy', () => {
  const c1 = circle([25, -25], 20);

}).name('Sketch 1').close();
const e = extrude(40, s).name('Extrude 1');
`;

/** Where the cylinder's rims are in the default view. */
export const CYLINDER_AT = {
  /** The top rim at its lowest point on screen; `y + d` is `d` pixels below it, on the side face. */
  topRim: { x: 613, y: 295 },
  /** The bottom rim at its lowest point on screen. */
  bottomRim: { x: 613, y: 758 },
  /** The model's outline. */
  bounds: { left: 481, top: 166, right: 745, bottom: 757 },
} as const;

/**
 * A sketch still being edited whose two lines cross: a 30 mm one lying down
 * and a 40 mm one standing through it, 15 mm from its left end. The circle
 * beside them keeps the framing wide.
 */
export const SKETCH_WITH_CROSSING_LINES = `import { line, circle, sketch } from 'fluidcad/core';
sketch('xy', () => {
  const l1 = line([-40, -25], [-10, -25]);
  const c1 = circle([25, -25], 20);
  const l2 = line([-25, -45], [-25, -5]);

}).name('Sketch 1');
`;

/** Where the crossing lines are once the page has framed that sketch, at 7.5 px a millimetre. */
export const CROSSING_AT = {
  /** Where the two cross. */
  crossing: { x: 449, y: 462 },
  /** The lying line right of the crossing: the stretch a cut there takes away. */
  rightOfCrossing: { x: 505, y: 462 },
  /** The standing line below the crossing, half way down. */
  belowCrossing: { x: 449, y: 540 },
  /** Nothing: the sketch plane, clear of the lines, the circle and the bars. */
  empty: { x: 560, y: 600 },
} as const;

/**
 * The crossing lines again, and a second circle inside the first: between
 * them, picks for every button of the constraint bar.
 */
export const SKETCH_FOR_EVERY_CONSTRAINT = `import { line, circle, sketch } from 'fluidcad/core';
sketch('xy', () => {
  const l1 = line([-40, -25], [-10, -25]);
  const c1 = circle([25, -25], 20);
  const l2 = line([-25, -45], [-25, -5]);
  const c2 = circle([25, -25], 10);

}).name('Sketch 1');
`;

/** Where that sketch's entities are: framed as the crossing lines are. */
export const EVERY_CONSTRAINT_AT = {
  lyingLine: { x: 505, y: 462 },
  lyingLineEnd: { x: 561, y: 462 },
  standingLine: { x: 449, y: 560 },
  standingLineEnd: { x: 449, y: 312 },
  outerCircle: { x: 824, y: 387 },
  innerCircle: { x: 824, y: 424 },
  empty: { x: 560, y: 640 },
} as const;

/**
 * An assembly of one part inserted twice: two 40 x 30 x 20 blocks, `a` on
 * the origin and `b` 60 mm along Y. Neither is mated, so both can be moved.
 */
export const TWO_BLOCKS = {
  entry: 'two-blocks.assembly.js',
  files: {
    'block.part.js': `import { extrude, line, sketch, part } from 'fluidcad/core';
export const block = part('Block', () => {
  const s = sketch('xy', () => {
    line([0, 0], [40, 0]);
    line([40, 0], [40, 30]);
    line([40, 30], [0, 30]);
    line([0, 30], [0, 0]);
  }).close();
  extrude(20, s);
});
`,
    'two-blocks.assembly.js': `import { block } from './block.part.js';
import { insert } from 'fluidcad/core';

const a = insert(block).name('a');

const b = insert(block).name('b').translate(0, 60, 0);
`,
  },
} as const;

/** Where the two blocks are in the view a fresh page frames them in. */
export const TWO_BLOCKS_AT = {
  /** The top face of `a`, the block in front. */
  topOfA: { x: 470, y: 470 },
  /** The top face of `b`, the block behind. */
  topOfB: { x: 750, y: 330 },
  /** The side face of `b` that looks at the viewer. */
  sideOfB: { x: 690, y: 430 },
  /** Nothing: the background, clear of both blocks and of every panel. */
  empty: { x: 1000, y: 650 },
} as const;
