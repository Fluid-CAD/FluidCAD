import { describe, expect, it } from 'vitest';
import { OPEN_SKETCH, SKETCH_WITH_LINE_AND_CIRCLE } from './models.ts';
import { changedPixels } from './png.ts';
import { sleep } from './pointers.ts';
import {
  BAR_READS,
  LINE,
  dimensionsALine,
  drawsALine,
  expectSameView,
  typesTheValue,
  valueFields,
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';
import { throughout, type Workbench } from './workbench.ts';

/**
 * Phase 3 of the touch and pen plan, as assertions: the sketcher reads
 * pointer events. An armed drawing tool takes a finger's press from the
 * camera, shows its rubber band, its snap marker and its size under the
 * finger for as long as it is down, and places a point where it lifts; a
 * press that slides draws from the press to the lift, and a tap still places
 * one point. Picking in a sketch is hit-tested where the finger lands.
 * Written from the plan's verification sentence (`reports/FluidCAD touch and
 * pen usability.md`, "Phases 2 and 3: the input layer").
 *
 * The README lists, test by test, what a build from before phase 3 did.
 */

/** The strip of the rubber band between the two ends of `LINE`, clear of the start dot: what the mouse baseline looks at. */
const BAND = { left: 395, top: 601, right: 540, bottom: 621 };
/** The band is drawn: a dashed line crosses the strip. */
const DRAWN = 60;

/** The four lines of the rectangle from (380, 620) to (520, 540), as three taps write them. */
const RECTANGLE = [
  'const l1 = line([-40, -25], [-15.75, -25]);',
  'const l2 = line([-15.75, -25], [-15.75, -13.07]);',
  'const l3 = line([-15.75, -13.07], [-40, -13.07]);',
  'const l4 = line([-40, -13.07], [-40, -25]);',
];

/** What the chips over the scene say, in the order they stand in. (N, look straight at the sketch, has its button in the column under the view sphere: `tablet-mode-acceptance.test.ts`.) */
function chipsUp(bench: Workbench): Promise<string[]> {
  return bench.page.evaluate(() => [...document.querySelectorAll('[data-ref="touch-chips"] button')]
    .filter((chip) => chip.getClientRects().length > 0).map((chip) => chip.textContent!.trim()));
}

describe('phase 3: drawing with a finger', () => {
  const open = useWorkbenches();

  it('with Line armed, a finger down and moving shows the rubber band, and the lift writes the line(...) statement', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    const view = await bench.cameraAtRest();
    await bench.press(bench.finger, 'Line');
    await sleep(A_BEAT);
    const armed = await bench.picture();

    // Press on the start, slide to the end, and stay down.
    await bench.finger.drag(LINE.from.x, LINE.from.y, LINE.to.x, LINE.to.y, { release: false });
    await eventually(async () => changedPixels(armed, await bench.picture(), BAND)).toBeGreaterThan(DRAWN);
    // The size rides along as a readout: shown, and not asking for a keyboard.
    expect(await valueFields(bench)).toEqual(['30.95']);
    // Still only a preview.
    expect(bench.statements(/line\(/)).toEqual([]);

    await bench.finger.up();
    await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
    await eventually(() => bench.statements(/^horizontal\(/)).toEqual(['horizontal(l1);']);
    // The finger drew; it did not slide the sketch.
    expectSameView((await bench.cameraAtRest()).position, view.position);
  });

  it('after a tapped start, a finger that presses, slides and lifts places the end: the band is over the start dot while it is down', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Line');
    await sleep(A_BEAT);
    await bench.finger.tap(LINE.from.x, LINE.from.y);
    await sleep(A_BEAT);
    // The start dot, and nothing else: a finger that has lifted points nowhere.
    const startDotOnly = await bench.picture();

    // Lands off to the side, and is slid onto the end.
    await bench.finger.drag(500, 560, LINE.to.x, LINE.to.y, { release: false });
    await eventually(async () => changedPixels(startDotOnly, await bench.picture(), BAND)).toBeGreaterThan(DRAWN);
    expect(bench.statements(/line\(/)).toEqual([]);
    await bench.finger.up();
    await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
  });

  it('still draws a line with two taps', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await drawsALine(bench, bench.finger);
  });

  it('draws a rectangle with one stroke from corner to corner, and a circle from its centre out', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Rectangle');
    await sleep(A_BEAT);
    await bench.finger.drag(380, 620, 520, 540);
    // The same four lines three taps write.
    await eventually(() => bench.statements(/line\(/)).toEqual(RECTANGLE);
    expect(bench.statements(/^coincident\(/)).toHaveLength(4);

    await bench.press(bench.finger, 'Rectangle');
    await bench.press(bench.finger, 'Circle');
    await sleep(A_BEAT);
    await bench.finger.drag(760, 620, 820, 620);
    await eventually(() => bench.statements(/circle\(/)).toEqual(['const c1 = circle([25, -25], 20);']);
  });

  it('a second finger during a stroke places nothing, and the two fingers zoom', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await bench.press(bench.finger, 'Line');
    await sleep(A_BEAT);
    const before = await bench.picture();
    // One finger draws: down on empty plane, and well past its slop.
    const a = { x: 500, y: 650, id: 0 };
    const b = { x: 700, y: 650, id: 1 };
    await bench.finger.touch('touchStart', [a]);
    await sleep(60);
    for (let step = 1; step <= 4; step++) {
      await bench.finger.touch('touchMove', [{ ...a, x: a.x + 10 * step }]);
      await sleep(20);
    }
    // The second lands, and the two spread.
    await bench.finger.touch('touchStart', [{ ...a, x: 540 }, b]);
    await sleep(60);
    for (let step = 1; step <= 10; step++) {
      await bench.finger.touch('touchMove', [{ ...a, x: 540 - 8 * step }, { ...b, x: b.x + 8 * step }]);
      await sleep(20);
    }
    await sleep(60);
    await bench.finger.up();
    await bench.cameraAtRest();
    // The sketch was zoomed: the circle is no longer where it was drawn…
    const circle = { left: 760, top: 370, right: 930, bottom: 560 };
    expect(changedPixels(before, await bench.picture(), circle)).toBeGreaterThan(200);
    // …and nothing was drawn: the file holds the line it came with, and the
    // tool is waiting for a first point, not for the end of a line the
    // stroke had begun.
    expect(await throughout(600, () => bench.statements(/line\(/), (lines) => lines.length === 1)).toHaveLength(1);
    await bench.finger.tap(300, 700);
    await sleep(A_BEAT);
    await bench.finger.tap(360, 700);
    await eventually(() => bench.statements(/line\(/)).toHaveLength(2);
  });

  it('shows the keys of a keyboard as chips to a finger, and none to a mouse', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Line');
    // The tool's keys, all of them. 32 px at the compact density, which this
    // page has; the size census (phase4-acceptance.test.ts) has them at 44
    // under the comfortable one.
    await eventually(() => chipsUp(bench)).toEqual(['Type size', 'Free', 'Cancel']);
    for (const chip of ['Type size', 'Free', 'Cancel']) {
      const control = await bench.controlOnScreen(chip);
      expect(control.height, chip).toBe(32);
    }
    // Escape's chip puts the tool away, as Escape does.
    await bench.finger.tap(LINE.from.x, LINE.from.y);
    await bench.press(bench.finger, 'Cancel');
    await eventually(() => bench.control('Cancel')).toBeNull();
    await bench.finger.tap(LINE.to.x, LINE.to.y);
    expect(await throughout(600, () => bench.statements(/line\(/), (lines) => lines.length === 0)).toEqual([]);

    // A mouse comes with the keys themselves.
    await bench.mouse.click(700, 300);
    await bench.press(bench.mouse, 'Line');
    await bench.mouse.move(LINE.from.x, LINE.from.y);
    await sleep(A_BEAT);
    expect(await chipsUp(bench)).toEqual([]);
    for (const chip of ['Cancel', 'Free', 'Type size']) {
      expect(await bench.control(chip), chip).toBeNull();
    }
  });

  it('changes the polyline\'s segment mode with a tap on its badge', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Polyline');
    const badge = await bench.controlOnScreen('Change the segment mode (Space)');
    expect(badge.height).toBeGreaterThanOrEqual(32);
    const mode = () => bench.page.locator('[data-ref="polyline-mode"]').innerText();
    expect(await mode()).toContain('Line');
    await bench.finger.tap(badge.x, badge.y);
    await eventually(mode).toContain('A-Line');
  });
});

describe('phase 3: typing a size with a finger', () => {
  const open = useWorkbenches();

  it('with Type size on, a finger-drawn line waits for its size, and the typed one ends up as a dimension', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Line');
    await bench.press(bench.finger, 'Type size');
    await sleep(A_BEAT);
    await bench.finger.drag(LINE.from.x, LINE.from.y, LINE.to.x, LINE.to.y);
    // The lift left the line open, with its size to be read and tapped.
    await eventually(() => valueFields(bench)).toEqual(['30.95']);
    expect(bench.statements(/line\(/)).toEqual([]);

    await typesTheValue(bench, bench.finger, '30.95', '45');
    // What a mouse gets for typing 45 between its two clicks.
    await eventually(() => bench.statements(/line\(/)).toEqual(['const l1 = line([-40, -25], [5, -25]);']);
    await eventually(() => bench.statements(/^distance\(/)).toEqual(['distance(l1.start(), l1.end(), 45);']);
  });

  it('types the height of a tapped rectangle into the readout the second tap leaves open', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Rectangle');
    await sleep(A_BEAT);
    await bench.finger.tap(380, 620);
    await sleep(A_BEAT);
    await bench.finger.tap(520, 540);
    // The width is taken; the height waits in its readout.
    await typesTheValue(bench, bench.finger, '11.93', '20');
    await eventually(() => bench.statements(/line\(/)).toEqual([
      'const l1 = line([-40, -25], [-15.75, -25]);',
      'const l2 = line([-15.75, -25], [-15.75, -5]);',
      'const l3 = line([-15.75, -5], [-40, -5]);',
      'const l4 = line([-40, -5], [-40, -25]);',
    ]);
    // Typed, so it is a dimension; the tapped width is not.
    await eventually(() => bench.statements(/^distance\(/)).toHaveLength(1);
  });

  it('dimensions a finger-drawn line: Dimension, a tap to place, a tap on the value, its check mark', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await dimensionsALine(bench, bench.finger);
  });

  it('offers Edit value for a dimension picked by its label', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await dimensionsALine(bench, bench.finger);
    await sleep(A_BEAT);
    expect(await bench.control('Edit value')).toBeNull();
    // The label is where the dimension was dropped.
    await bench.finger.tap(430, 560);
    await bench.press(bench.finger, 'Edit value');
    // Asked for by name: the field opens ready to be typed into.
    await eventually(() => valueFields(bench)).toEqual(['45*']);
    await bench.page.keyboard.type('50');
    await bench.press(bench.finger, 'Confirm (Enter)');
    await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 50\)/);
  });
});

describe('phase 3: picking in a sketch', () => {
  const open = useWorkbenches();

  it('two tapped lines enable Parallel', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.finger, 'Line');
    await sleep(A_BEAT);
    // A level line, and a slanted one above it.
    await bench.finger.drag(LINE.from.x, LINE.from.y, LINE.to.x, LINE.to.y);
    await eventually(() => bench.statements(/line\(/)).toHaveLength(1);
    await bench.finger.drag(380, 540, 520, 420);
    await eventually(() => bench.statements(/line\(/)).toHaveLength(2);
    await bench.press(bench.finger, 'Line');
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.nothing);

    await bench.finger.tap(470, 620);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await bench.finger.tap(450, 480);
    await eventually(() => bench.enabledConstraints()).toContain('Parallel');
  });

  it('lights the line under a resting finger before it lifts, and selects it at the lift', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    const before = await bench.picture();
    // A strip along the line, clear of its ends.
    const strip = { left: 400, top: 456, right: 520, bottom: 468 };
    await bench.finger.down(430, 462);
    await eventually(async () => changedPixels(before, await bench.picture(), strip, 12)).toBeGreaterThan(80);
    // Shown, not chosen.
    expect(await bench.enabledConstraints()).toEqual(BAR_READS.nothing);
    await bench.finger.up();
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
  });
});

describe('phase 3: a pen and fingers together', () => {
  const open = useWorkbenches();

  it('in pen mode a finger does not draw, and the pen does', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    // The pen arms the tool: its first contact is what turns pen mode on.
    await bench.press(bench.pen, 'Line');
    await sleep(A_BEAT);
    const view = await bench.cameraAtRest();
    await bench.finger.tap(LINE.from.x, LINE.from.y);
    await sleep(A_BEAT);
    await bench.finger.tap(LINE.to.x, LINE.to.y);
    expect(await throughout(800, () => bench.statements(/line\(/), (lines) => lines.length === 0)).toEqual([]);
    // Its drag is the camera's: the sketch slides, and still nothing is drawn.
    await bench.finger.drag(LINE.from.x, LINE.from.y, LINE.to.x, LINE.to.y - 80);
    expect((await bench.cameraAtRest()).position).not.toEqual(view.position);
    expect(bench.statements(/line\(/)).toEqual([]);

    await bench.pen.tap(400, 300);
    await sleep(A_BEAT);
    await bench.pen.tap(520, 240);
    await eventually(() => bench.statements(/line\(/)).toHaveLength(1);
  });
});

describe('phase 3: the pointers that hover draw as before', () => {
  const open = useWorkbenches();

  // The rubber band, the size field and the statements of a mouse and of a
  // hovering pen are pinned in `mouse-baselines.test.ts` and
  // `touch-baselines.test.ts`; these two are the short form of the same
  // claim, so that `npm run test:touch:phase3` alone says it.
  it('a mouse draws a line with two clicks', async () => {
    const bench = await open('desk', OPEN_SKETCH);
    await drawsALine(bench, bench.mouse);
  });

  it('a hovering pen draws a line with two taps, and its drag slides the sketch and draws nothing', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await drawsALine(bench, bench.pen);
    // The mouse's model, with the tool still armed: a press that travels is
    // not a click, and the camera has it.
    const view = await bench.cameraAtRest();
    await bench.pen.drag(400, 300, 520, 240);
    expect((await bench.cameraAtRest()).position).not.toEqual(view.position);
    expect(await throughout(600, () => bench.statements(/line\(/), (lines) => lines.length === 1)).toHaveLength(1);
  });
});
