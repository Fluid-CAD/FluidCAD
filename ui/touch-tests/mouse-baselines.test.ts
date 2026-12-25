import { describe, expect, it } from 'vitest';
import { BOX, BOX_AT, CIRCLE_SKETCH, CYLINDER, EMPTY, OPEN_SKETCH, SKETCH_AT, SKETCH_WITH_LINE_AND_CIRCLE } from './models.ts';
import { changedPixels } from './png.ts';
import { sleep } from './pointers.ts';
import {
  BAR_READS,
  BOX_READS,
  LINE,
  clearSelection,
  clearSketchSelection,
  clearsOnEmptySpace,
  deletesALineAndFinishesTheSketch,
  dimensionsALine,
  doubleTapIsADoubleClick,
  dragsTheCodePaneEdge,
  dragsTheEndOfALine,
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
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';

/**
 * The mouse on a desk, as it works today. Nothing in the touch and pen work
 * may change any of this: these pass before phase 1 and after every phase.
 * Each is a step the live run recorded as its mouse baseline.
 */
describe('with a mouse', () => {
  const open = useWorkbenches();

  describe('moving the view', () => {
    it('opens the box framed where these tests expect its faces and edges', async () => {
      const bench = await open('desk', BOX);
      expect(await bench.media()).toMatchObject({ coarse: false, hover: true, maxTouchPoints: 0 });
      const bounds = (await bench.modelBounds())!;
      // Every coordinate in `models.ts` was read off this framing; a few
      // pixels of drift is antialiasing, more is a view that moved.
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        expect(Math.abs(bounds[side] - BOX_AT.bounds[side]), `${side} of the model`).toBeLessThanOrEqual(3);
      }
    });

    it('turns the view with a left drag', async () => {
      const bench = await open('desk', BOX);
      const before = await bench.cameraAtRest();
      expect(before.position.map(Math.round)).toEqual([90, -25, 55]);
      await bench.mouse.drag(700, 600, 800, 650);
      const after = await bench.cameraAtRest();
      // The pose the live run recorded for this drag: [35.7, -21.8, 81.3].
      expect(after.position[0]).toBeCloseTo(35.7, 0);
      expect(after.position[1]).toBeCloseTo(-21.8, 0);
      expect(after.position[2]).toBeCloseTo(81.3, 0);
    });

    it('slides the model the way the cursor goes with a right drag', async () => {
      const bench = await open('desk', BOX);
      const before = (await bench.modelBounds())!;
      // From empty space: where the browser sends `contextmenu` on the
      // press (Linux, macOS), a right drag that starts on a face also opens
      // the selection menu there.
      await bench.mouse.drag(1000, 650, 900, 650, { button: 'right' });
      const after = (await bench.modelBounds())!;
      // 100 px of drag moves the model 200 px (the camera library's own pan
      // speed in this view). Fingers were slowed to track 1:1; the mouse's
      // pan is to stay as it is. Read off the model's right side: its left
      // one starts a few pixels under the History panel. Sideways only.
      expect(before.right - after.right).toBeGreaterThanOrEqual(190);
      expect(before.right - after.right).toBeLessThanOrEqual(205);
      expect(Math.abs(after.top - before.top)).toBeLessThanOrEqual(3);
      expect(Math.abs(after.bottom - before.bottom)).toBeLessThanOrEqual(3);
      // A right drag is a pan, not a right click: no menu was left open.
      expect(await bench.menuItems()).toEqual([]);
    });

    it('zooms in and out with the wheel', async () => {
      const bench = await open('desk', BOX);
      const before = (await bench.modelBounds())!;
      // Away from the hand: out, in the 3D view.
      await bench.mouse.wheel(613, 462, 120, 2);
      const out = (await bench.modelBounds())!;
      expect(out.width).toBeLessThan(before.width - 30);
      await bench.mouse.wheel(613, 462, -120, 4);
      const back = (await bench.modelBounds())!;
      expect(back.width).toBeGreaterThan(out.width + 30);
    });

    it('brings a model dragged aside back to the middle with Fit to view', async () => {
      const bench = await open('desk', BOX);
      const before = (await bench.modelBounds())!;
      await bench.mouse.drag(900, 650, 960, 690, { button: 'right' });
      const aside = (await bench.modelBounds())!;
      expect(aside.left).toBeGreaterThan(before.left + 40);
      await bench.press(bench.mouse, 'Fit to view');
      await eventually(async () => Math.abs((await bench.modelBounds())!.left - before.left)).toBeLessThanOrEqual(3);
    });

    it('looks along X after a click on the view sphere\'s X ball', async () => {
      const bench = await open('desk', BOX);
      await looksAlongXFromTheViewSphere(bench, bench.mouse);
    });
  });

  describe('selecting in the 3D view', () => {
    it('lights up the face under the cursor before any click', async () => {
      const bench = await open('desk', BOX);
      const before = await bench.picture();
      await bench.mouse.move(BOX_AT.topFace.x, BOX_AT.topFace.y);
      const face = { left: BOX_AT.topFace.x - 20, top: BOX_AT.topFace.y - 20, right: BOX_AT.topFace.x + 19, bottom: BOX_AT.topFace.y + 19 };
      // A 40 px square inside the face: most of its 1600 pixels change colour.
      await eventually(async () => changedPixels(before, await bench.picture(), face, 12)).toBeGreaterThan(1200);
      expect(await bench.selection()).toEqual([]);
    });

    it('selects the face that is clicked', async () => {
      const bench = await open('desk', BOX);
      await selectsAFace(bench, bench.mouse);
    });

    it('selects an edge clicked exactly, and the rim of the hole', async () => {
      const bench = await open('desk', BOX);
      await selectsAnEdgeAndARim(bench, bench.mouse);
    });

    it('takes the edge up to 4 px from it, and the face beside it from 5 px', async () => {
      const bench = await open('desk', BOX);
      // The mouse's reach for an edge. A finger's and a pen's are to grow;
      // this one is not.
      for (const [off, reads] of [[2, BOX_READS.frontEdge], [4, BOX_READS.frontEdge], [5, BOX_READS.rightFace], [8, BOX_READS.rightFace]] as const) {
        await bench.mouse.click(BOX_AT.frontEdge.x + off, BOX_AT.frontEdge.y);
        await eventually(() => bench.selection()).toEqual(reads);
        await clearSelection(bench, bench.mouse);
      }
    });

    it('clears the selection with a click on empty space', async () => {
      const bench = await open('desk', BOX);
      await clearsOnEmptySpace(bench, bench.mouse);
    });

    it('replaces the selection with a second plain click', async () => {
      const bench = await open('desk', BOX);
      await selectsAFace(bench, bench.mouse);
      await bench.mouse.click(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.rightFace);
    });

    it('adds a second face with Ctrl+click and measures the two', async () => {
      const bench = await open('desk', BOX);
      await selectsAFace(bench, bench.mouse);
      await bench.mouse.click(BOX_AT.rightFace.x, BOX_AT.rightFace.y, { modifiers: ['Control'] });
      await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);
    });

    it('adds an edge to a face with Ctrl+click', async () => {
      const bench = await open('desk', BOX);
      await selectsAFace(bench, bench.mouse);
      await bench.mouse.click(BOX_AT.frontEdge.x, BOX_AT.frontEdge.y, { modifiers: ['Control'] });
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFaceAndFrontEdge);
    });

    it('sends a double click on a face through as a dblclick and keeps the face selected', async () => {
      const bench = await open('desk', BOX);
      await doubleTapIsADoubleClick(bench, bench.mouse);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
    });

    it('opens the selection menu with a right click on a face', async () => {
      const bench = await open('desk', BOX);
      await bench.mouse.click(BOX_AT.topFace.x, BOX_AT.topFace.y, { button: 'right' });
      await eventually(() => bench.menuItems()).toEqual([
        'Connected Planar Faces (6)',
        'Extrude Start Faces (1)',
        'Extrude Side Faces (4)',
        'Extrude Internal Faces (1)',
      ]);
      await bench.press(bench.mouse, 'Extrude Side Faces (4)');
      // The four sides: two of 2400 mm² and two of 1500 mm².
      await eventually(async () => (await bench.selection()).join(' ')).toContain('7800.00 mm²');
    });
  });

  describe('sketching', () => {
    it('starts a sketch with Sketch and a click on the XY plane', async () => {
      const bench = await open('desk', EMPTY);
      await startsASketchOnXY(bench, bench.mouse);
    });

    it('draws a line with a rubber band and a size field between the two clicks', async () => {
      const bench = await open('desk', OPEN_SKETCH);
      await bench.press(bench.mouse, 'Line');
      await bench.mouse.move(LINE.from.x, LINE.from.y);
      // Armed and hovering: the cursor's place is read out, snapped to the grid.
      await eventually(async () => (await bench.textFields()).map((field) => field.value)).toEqual(['-40', '-25']);
      const armed = await bench.picture();

      await bench.mouse.click(LINE.from.x, LINE.from.y);
      await bench.mouse.move(470, 622);
      await sleep(A_BEAT);
      await bench.mouse.move(LINE.to.x, LINE.to.y);
      // The length so far, in a field that has the focus: typing sets it.
      await eventually(async () => (await bench.textFields()).filter((field) => field.focused).map((field) => field.value)).toEqual(['30.95']);
      // The dashed band from the first point toward the cursor, on the row
      // the first point snapped to; the strip leaves out the point's own
      // dot, the cursor's and the field.
      const band = { left: 395, top: 601, right: 540, bottom: 621 };
      expect(changedPixels(armed, await bench.picture(), band)).toBeGreaterThan(60);

      await bench.mouse.click(LINE.to.x, LINE.to.y);
      await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
      await eventually(() => bench.statements(/^horizontal\(/)).toEqual(['horizontal(l1);']);
    });

    it('shows the width field after a rectangle\'s first corner and the diameter after a circle\'s centre', async () => {
      const bench = await open('desk', OPEN_SKETCH);
      const focused = async () => (await bench.textFields()).filter((field) => field.focused).map((field) => field.value);
      await bench.press(bench.mouse, 'Rectangle');
      await bench.mouse.click(380, 620);
      await bench.mouse.move(450, 580);
      await sleep(A_BEAT);
      await bench.mouse.move(520, 540);
      await eventually(focused).toEqual(['24.25']);
      await bench.press(bench.mouse, 'Rectangle');

      await bench.press(bench.mouse, 'Circle');
      await bench.mouse.click(760, 620);
      await bench.mouse.move(790, 620);
      await sleep(A_BEAT);
      await bench.mouse.move(820, 620);
      await eventually(focused).toEqual(['20']);
    });

    it('draws a rectangle with three clicks and a circle with two', async () => {
      const bench = await open('desk', OPEN_SKETCH);
      await drawsARectangleAndACircle(bench, bench.mouse);
    });

    it('picks a sketch line, its end and a circle with a click', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await picksSketchEntities(bench, bench.mouse);
    });

    it('picks a sketch line from 9 px away and not from 12', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await bench.mouse.click(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y - 9);
      await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
      await clearSketchSelection(bench, bench.mouse);
      await bench.mouse.click(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y - 12);
      // A miss selects nothing, and nothing announces it: the bar has to
      // stay as it is for as long as a pick takes to show.
      await sleep(A_BEAT);
      expect(await bench.enabledConstraints()).toEqual(BAR_READS.nothing);
    });

    it('replaces the sketch selection with a second plain click', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await bench.mouse.click(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
      await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
      await bench.mouse.click(SKETCH_AT.circleTop.x, SKETCH_AT.circleTop.y);
      await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.circle);
    });

    it('moves the end of a line by dragging it, and the view stays put', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await dragsTheEndOfALine(bench, bench.mouse);
    });

    it('dimensions a line: Dimension, a click to place the label, a typed value', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await dimensionsALine(bench, bench.mouse);
    });

    it('deletes a line with the Delete button and leaves the sketch with Finish Sketch', async () => {
      const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
      await deletesALineAndFinishesTheSketch(bench, bench.mouse);
    });
  });

  describe('features and History', () => {
    it('extrudes a finished sketch from the Extrude dialog', async () => {
      const bench = await open('desk', CIRCLE_SKETCH);
      await extrudesTheSketch(bench, bench.mouse);
    });

    it('fillets two rims picked one after the other in the Fillet dialog', async () => {
      const bench = await open('desk', CYLINDER);
      await filletsBothRims(bench, bench.mouse);
    });

    it('shows the model as it was at a History row that is clicked', async () => {
      const bench = await open('desk', CYLINDER);
      await rollsBackToATappedRow(bench, bench.mouse);
    });

    it('lists Rename, Edit feature, Breakpoint here and Remove on a right click of a History row', async () => {
      const bench = await open('desk', CYLINDER);
      const row = await bench.historyRow('Extrude 1');
      await bench.mouse.click(row.x, row.y, { button: 'right' });
      await eventually(() => bench.menuItems()).toEqual(['Rename', 'Edit feature', 'Breakpoint here', 'Remove']);
    });

    it('opens a feature for editing with a double click on its History row', async () => {
      const bench = await open('desk', CYLINDER);
      await opensAFeatureFromItsRow(bench, bench.mouse);
    });

    it('rolls the model back by dragging the handle under the last History row', async () => {
      const bench = await open('desk', CYLINDER);
      await rollsBackWithTheHandle(bench, bench.mouse);
    });

    it('narrows the code pane by 100 px with a 100 px drag of its edge', async () => {
      const bench = await open('desk', BOX);
      expect(await dragsTheCodePaneEdge(bench, bench.mouse, -100)).toBe(-100);
    });
  });
});
