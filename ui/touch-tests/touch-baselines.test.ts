import { describe, expect, it } from 'vitest';
import { BOX, BOX_AT, CIRCLE_SKETCH, CYLINDER, EMPTY, OPEN_SKETCH, SKETCH_WITH_LINE_AND_CIRCLE } from './models.ts';
import { changedPixels } from './png.ts';
import { sleep } from './pointers.ts';
import {
  BOX_READS,
  EXTRUDE_PANEL,
  LINE,
  clearSelection,
  clearsOnEmptySpace,
  deletesALineAndFinishesTheSketch,
  dimensionsALine,
  doubleTapIsADoubleClick,
  dragsTheCodePaneEdge,
  dragsTheEndOfALine,
  drawsALine,
  drawsARectangleAndACircle,
  extrudesTheSketch,
  filletsBothRims,
  looksAlongXFromTheViewSphere,
  opensAFeatureFromItsRow,
  picksSketchEntities,
  rollsBackToATappedRow,
  rollsBackWithTheHandle,
  selectsAFace,
  selectsAnEdgeAndARim,
  startsASketchOnXY,
  valueFields,
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';

/**
 * What already works on a tablet, as the live run observed it in Chromium:
 * a finger can carry a simple part from sketch to fillet by tapping, and a
 * pen that hovers gets what the mouse gets. The touch and pen work builds on
 * this and must not lose any of it.
 *
 * What a finger could not do then is not here: the acceptance tests of each
 * phase (`phase1-acceptance.test.ts` to `phase4-acceptance.test.ts`) hold
 * that.
 */
/** Longer than the gap that makes two taps on one spot a double tap. */
const DOUBLE_TAP_PAUSE = 600;

describe('with a finger', () => {
  const open = useWorkbenches();

  describe('moving the view', () => {
    it('opens on a device that has a coarse pointer and no hover', async () => {
      const bench = await open('tablet', BOX);
      expect(await bench.media()).toEqual({ coarse: true, hover: false, anyFine: false, anyHover: false, maxTouchPoints: 10, dpr: 1 });
      const bounds = (await bench.modelBounds())!;
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        expect(Math.abs(bounds[side] - BOX_AT.bounds[side]), `${side} of the model`).toBeLessThanOrEqual(3);
      }
    });

    it('turns the view with a one-finger drag', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.cameraAtRest();
      await bench.finger.drag(700, 600, 800, 650);
      const after = await bench.cameraAtRest();
      // The same turn the mouse makes of this drag, give or take the few
      // pixels a finger may be asked to travel before a drag counts as one.
      expect(Math.abs(after.position[0] - 35.7)).toBeLessThan(8);
      expect(Math.abs(after.position[2] - 81.3)).toBeLessThan(8);
      expect(after.position).not.toEqual(before.position);
    });

    it('slides the model the way two fingers go', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      await bench.finger.twoFingerPan(900, 650, -100, 0);
      const after = (await bench.modelBounds())!;
      // With the fingers, as far as they went, sideways only. Read off the
      // model's right side: its left one starts a few pixels under the
      // History panel, and would say less than the model moved.
      expect(before.right - after.right).toBeGreaterThanOrEqual(90);
      expect(before.right - after.right).toBeLessThanOrEqual(110);
      expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(12);
      expect(await bench.pageScale()).toBe(1);
    });

    it('zooms the model, not the page, with a pinch on the canvas', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      await bench.finger.pinch(613, 462, 200, 100);
      const smaller = (await bench.modelBounds())!;
      expect(smaller.width).toBeLessThan(before.width - 30);
      await bench.finger.pinch(613, 462, 100, 180);
      const larger = (await bench.modelBounds())!;
      expect(larger.width).toBeGreaterThan(smaller.width + 30);
      expect(await bench.pageScale()).toBe(1);
    });

    it('brings a model slid aside back to the middle with a tap on Fit to view', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      await bench.finger.twoFingerPan(900, 650, 60, 40);
      expect((await bench.modelBounds())!.left).toBeGreaterThan(before.left + 40);
      await bench.press(bench.finger, 'Fit to view');
      await eventually(async () => Math.abs((await bench.modelBounds())!.left - before.left)).toBeLessThanOrEqual(3);
    });

    it('looks along X after a tap on the view sphere\'s X ball', async () => {
      const bench = await open('tablet', BOX);
      await looksAlongXFromTheViewSphere(bench, bench.finger);
    });
  });

  describe('selecting in the 3D view', () => {
    it('selects the face that is tapped', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
    });

    it('selects an edge tapped exactly, and the rim of the hole', async () => {
      const bench = await open('tablet', BOX);
      await selectsAnEdgeAndARim(bench, bench.finger);
    });

    it('clears the selection with a tap on empty space', async () => {
      const bench = await open('tablet', BOX);
      await clearsOnEmptySpace(bench, bench.finger);
    });

    it('adds a second face to the first with a second tap, and measures the two', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);
    });

    it('takes a selected face back out with a second tap on it', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);
      // Slower than a double tap, which is another gesture.
      await sleep(DOUBLE_TAP_PAUSE);
      await bench.finger.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.rightFace);
      await sleep(DOUBLE_TAP_PAUSE);
      await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual([]);
    });

    it('takes the edge up to 12 px from it, and the face beside it from 13 px', async () => {
      const bench = await open('tablet', BOX);
      // A fingertip covers the edge it aims at: its reach is three times the mouse's 4 px.
      for (const [off, reads] of [[5, BOX_READS.frontEdge], [12, BOX_READS.frontEdge], [13, BOX_READS.rightFace], [16, BOX_READS.rightFace]] as const) {
        await bench.finger.tap(BOX_AT.frontEdge.x + off, BOX_AT.frontEdge.y);
        await eventually(() => bench.selection()).toEqual(reads);
        await clearSelection(bench, bench.finger);
      }
    });

    it('still selects the face when the finger slides 6 px during the tap', async () => {
      const bench = await open('tablet', BOX);
      await bench.finger.driftingTap(BOX_AT.topFace.x, BOX_AT.topFace.y, 6);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
    });

    it('opens the selection menu, and selects nothing, when the finger rests on the face for a second', async () => {
      const bench = await open('tablet', BOX);
      // Phase 2: a press held still is a long press. (It selected the face
      // on its late click before, and no menu could be opened by a finger.)
      await bench.finger.longPress(BOX_AT.topFace.x, BOX_AT.topFace.y, 900);
      await eventually(() => bench.menuItems()).toContain('Extrude Side Faces (4)');
      expect(await bench.selection()).toEqual([]);
    });

    it('sends a double tap on the canvas through as a dblclick, and the page does not zoom', async () => {
      const bench = await open('tablet', BOX);
      await doubleTapIsADoubleClick(bench, bench.finger);
    });
  });

  describe('sketching', () => {
    it('starts a sketch with a tap on Sketch and a tap on the XY plane', async () => {
      const bench = await open('tablet', EMPTY);
      await startsASketchOnXY(bench, bench.finger);
    });

    it('draws a line with two taps, and the file gets the same line(...) a mouse writes', async () => {
      const bench = await open('tablet', OPEN_SKETCH);
      await drawsALine(bench, bench.finger);
    });

    it('draws a rectangle with three taps and a circle with two', async () => {
      const bench = await open('tablet', OPEN_SKETCH);
      await drawsARectangleAndACircle(bench, bench.finger);
    });

    it('picks a sketch line, its end and a circle with a tap', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
      await picksSketchEntities(bench, bench.finger);
    });

    it('moves the end of a line by dragging it, and the view stays put', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
      await dragsTheEndOfALine(bench, bench.finger);
    });

    it('dimensions a line: Dimension, a tap to place the label, a tap on the value to type it, its check mark', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
      await dimensionsALine(bench, bench.finger);
    });

    it('deletes a line with the Delete button and leaves the sketch with Finish Sketch', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
      await deletesALineAndFinishesTheSketch(bench, bench.finger);
    });
  });

  describe('features and History', () => {
    it('extrudes a finished sketch from the Extrude dialog, end to end', async () => {
      const bench = await open('tablet', CIRCLE_SKETCH);
      await extrudesTheSketch(bench, bench.finger);
    });

    it('fillets two rims tapped one after the other, end to end', async () => {
      const bench = await open('tablet', CYLINDER);
      await filletsBothRims(bench, bench.finger);
    });

    it('scrolls the Extrude dialog with a one-finger drag inside it', async () => {
      // A shorter screen, where the dialog does not fit and its body scrolls.
      const bench = await open('tablet', CIRCLE_SKETCH, { viewport: { width: 1024, height: 768 } });
      await bench.press(bench.finger, 'Extrude');
      const body = bench.page.locator(`${EXTRUDE_PANEL} [data-role="body"]`);
      await body.waitFor({ state: 'visible' });
      const box = (await body.boundingBox())!;
      expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
      const x = box.x + box.width / 2;
      await bench.finger.drag(x, box.y + box.height - 40, x, box.y + 40);
      await eventually(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(40);
    });

    it('shows the model as it was at a History row that is tapped', async () => {
      const bench = await open('tablet', CYLINDER);
      await rollsBackToATappedRow(bench, bench.finger);
    });

    it('opens a feature for editing with a double tap on its History row', async () => {
      const bench = await open('tablet', CYLINDER);
      await opensAFeatureFromItsRow(bench, bench.finger);
    });

    it('rolls the model back by dragging the History rollback handle', async () => {
      const bench = await open('tablet', CYLINDER);
      // The one control built for touch: no browser gesture takes its drag.
      expect(await bench.page.locator('.timeline-breakpoint-handle').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
      await rollsBackWithTheHandle(bench, bench.finger);
    });

    it('pages the toolbar with a tap on its chevron', async () => {
      const bench = await open('tablet', BOX);
      const undo = await bench.controlOnScreen('Undo');
      await bench.press(bench.finger, 'Scroll tools right');
      // The strip slides; it has arrived when the first tool has left the screen's start.
      await eventually(async () => (await bench.controlOnScreen('Undo')).x).toBeLessThan(undo.x - 200);
      await bench.press(bench.finger, 'Scroll tools left');
      await eventually(async () => (await bench.controlOnScreen('Undo')).x).toBe(undo.x);
    });

    it('opens a toolbar dropdown with a tap', async () => {
      const bench = await open('tablet', BOX);
      await bench.press(bench.finger, 'Transform tools');
      // A grid of tool buttons under the toolbar, each big enough for a finger.
      for (const tool of ['Mirror', 'Translate', 'Rotate']) {
        const button = await bench.controlOnScreen(tool);
        expect(button.height, tool).toBeGreaterThanOrEqual(44);
      }
    });

    it('opens the History panel\'s own menu with a tap on its dots', async () => {
      const bench = await open('tablet', BOX);
      // The panel header's dots, at its right end; the rows have none yet.
      await bench.finger.tap(255, 137);
      await eventually(() => bench.menuItems()).toEqual(['Recompute scene', 'Show execution time']);
    });

    it('measures the workspace\'s controls for the size census', async () => {
      const bench = await open('tablet', BOX);
      const onScreen = (await bench.controlSizes()).filter((control) => control.region !== 'offscreen');
      // The census is phase 4's yardstick; here it only has to see the
      // workspace. Today 46 of 55 controls have a side under 44 px.
      expect(onScreen.length).toBeGreaterThan(40);
      const toolbar = onScreen.filter((control) => control.region === 'toolbar' && control.tag === 'button');
      expect(toolbar.map((control) => control.name)).toEqual(expect.arrayContaining(['Undo', 'Redo']));
      // The tool buttons are the one row already tall enough for a finger.
      const extrude = (await bench.controlOnScreen('Extrude'));
      expect(extrude.height).toBeGreaterThanOrEqual(44);
    });
  });
});

/**
 * A pen whose hover the browser reports, as Chromium gives an S Pen or a
 * Surface Pen. A pen that does not hover is a finger to the page, and has
 * no emulation here.
 */
describe('with a pen that hovers', () => {
  const open = useWorkbenches();

  it('lights up the face under the hovering tip before it touches', async () => {
    const bench = await open('tablet', BOX);
    const before = await bench.picture();
    await bench.pen.hoverPath(900, 250, BOX_AT.topFace.x, BOX_AT.topFace.y, 6);
    const face = { left: BOX_AT.topFace.x - 20, top: BOX_AT.topFace.y - 20, right: BOX_AT.topFace.x + 19, bottom: BOX_AT.topFace.y + 19 };
    await eventually(async () => changedPixels(before, await bench.picture(), face, 12)).toBeGreaterThan(1200);
    expect(await bench.selection()).toEqual([]);
  });

  it('selects the face and the edge the tip taps, and clears on empty space', async () => {
    const bench = await open('tablet', BOX);
    await clearsOnEmptySpace(bench, bench.pen);
    await selectsAnEdgeAndARim(bench, bench.pen);
  });

  it('takes the edge up to 8 px from the tip, and the face beside it from 9 px', async () => {
    const bench = await open('tablet', BOX);
    // Between the mouse's 4 px and the finger's 12: a tip is fine, but lands a little off.
    for (const [off, reads] of [[5, BOX_READS.frontEdge], [8, BOX_READS.frontEdge], [9, BOX_READS.rightFace], [12, BOX_READS.rightFace]] as const) {
      await bench.pen.tap(BOX_AT.frontEdge.x + off, BOX_AT.frontEdge.y);
      await eventually(() => bench.selection()).toEqual(reads);
      await clearSelection(bench, bench.pen);
    }
  });

  it('sends a double tap of the tip through as a dblclick', async () => {
    const bench = await open('tablet', BOX);
    await doubleTapIsADoubleClick(bench, bench.pen);
  });

  it('opens the selection menu with the barrel button, and a tap of the tip picks from it', async () => {
    const bench = await open('tablet', BOX);
    await bench.pen.barrelClick(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await eventually(() => bench.menuItems()).toContain('Extrude Side Faces (4)');
    await bench.press(bench.pen, 'Extrude Side Faces (4)');
    await eventually(async () => (await bench.selection()).join(' ')).toContain('7800.00 mm²');
  });

  it('looks along X after a tap of the tip on the view sphere\'s X ball', async () => {
    const bench = await open('tablet', BOX);
    await looksAlongXFromTheViewSphere(bench, bench.pen);
  });

  it('draws a line with the rubber band and the size field following the hovering tip', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await bench.press(bench.pen, 'Line');
    await bench.pen.hover(LINE.from.x, LINE.from.y);
    await eventually(async () => (await bench.textFields()).map((field) => field.value)).toEqual(['-40', '-25']);
    const armed = await bench.picture();

    await bench.pen.tap(LINE.from.x, LINE.from.y);
    await bench.pen.hover(470, 622);
    await sleep(A_BEAT);
    await bench.pen.hover(LINE.to.x, LINE.to.y);
    // The size follows the tip as it follows the mouse. It is a readout
    // here, not a focused field: a pen has no keyboard under it, and a field
    // that took the focus at every move would raise the on-screen one.
    await eventually(() => valueFields(bench)).toEqual(['30.95']);
    // The same strip of the band the mouse baseline looks at.
    expect(changedPixels(armed, await bench.picture(), { left: 395, top: 601, right: 540, bottom: 621 })).toBeGreaterThan(60);

    await bench.pen.tap(LINE.to.x, LINE.to.y);
    await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
  });

  it('draws a rectangle and a circle with taps of the tip', async () => {
    const bench = await open('tablet', OPEN_SKETCH);
    await drawsARectangleAndACircle(bench, bench.pen);
  });

  it('picks sketch entities and moves the end of a line by dragging it', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await picksSketchEntities(bench, bench.pen);
    await bench.pen.tap(450, 650);
    await dragsTheEndOfALine(bench, bench.pen);
  });

  it('narrows the code pane by 50 px with a 50 px drag of its edge', async () => {
    const bench = await open('tablet', BOX);
    // A hovering pen is a mouse to Chromium on Linux, so the browser does
    // not take this drag as it takes a finger's.
    expect(await dragsTheCodePaneEdge(bench, bench.pen, -50)).toBe(-50);
  });
});
