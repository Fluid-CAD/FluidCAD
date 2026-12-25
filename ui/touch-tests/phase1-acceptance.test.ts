import { describe, expect, it } from 'vitest';
import { BOX, BOX_AT, CYLINDER, SKETCH_AT, SKETCH_WITH_LINE_AND_CIRCLE } from './models.ts';
import { BAR_READS, BOX_READS, clearSelection, clearSketchSelection, dragsTheCodePaneEdge, selectsAFace } from './scenarios.ts';
import { sleep } from './pointers.ts';
import { eventually, useWorkbenches } from './suite.ts';
import { throughout } from './workbench.ts';

/**
 * Phase 1 of the touch and pen plan, as assertions: the page stays inside
 * the app, every right-click action has a button, and a tap adds to the
 * selection. Written from the plan's verification paragraph (`reports/
 * FluidCAD touch and pen usability.md`, "Phase 1: twelve small fixes…").
 *
 * Against a build from before phase 1 every test here FAILS, and that is
 * the point: the README lists what each one finds today. They pass once
 * `ui/dist` is rebuilt from the phase 1 sources.
 */
/** A History row's eye, by its tooltip: "Show the sketch (a feature used it)", "Hide the plane". */
const EYE = /^(Show|Hide) the /;

describe('phase 1: with a finger', () => {
  const open = useWorkbenches();

  describe('the page stays inside the app', () => {
    it('does not zoom the page when two fingers spread on the History panel', async () => {
      const bench = await open('tablet', BOX);
      await bench.finger.pinch(170, 300, 60, 200);
      // No event says a zoom did not happen: the scale has to stay at 1 for
      // as long as the zoom took to show when it did.
      expect(await throughout(1_500, () => bench.pageScale(), (scale) => scale === 1)).toBe(1);
    });

    it('does not zoom the page when two fingers spread on the toolbar or on the top bar', async () => {
      const bench = await open('tablet', BOX);
      await bench.finger.pinch(500, 75, 60, 160);
      expect(await throughout(1_500, () => bench.pageScale(), (scale) => scale === 1), 'on the toolbar').toBe(1);
      await bench.finger.pinch(600, 24, 60, 160);
      expect(await throughout(1_500, () => bench.pageScale(), (scale) => scale === 1), 'on the top bar').toBe(1);
    });

    it('stays in the app when a finger swipes right on the toolbar', async () => {
      const bench = await open('tablet', BOX);
      const url = bench.url();
      await bench.finger.drag(400, 76, 800, 76);
      // The browser's swipe back took a tenth of a second to leave for `about:blank`.
      expect(await throughout(2_000, () => bench.url(), (now) => now === url)).toBe(url);
      // Nothing was armed by the swipe either: it is not a tap on a tool.
      expect(await bench.page.locator('[id^="fluidcad-"][id$="-panel"]:visible').count()).toBe(0);
    });

    it('scrolls the toolbar with a swipe: left to reach the hidden tools, right to come back', async () => {
      const bench = await open('tablet', BOX);
      const url = bench.url();
      const undo = await bench.controlOnScreen('Undo');
      await bench.finger.drag(800, 76, 500, 76);
      // The strip follows the finger: the first tool has gone off to the left.
      await eventually(async () => (await bench.control('Undo'))?.x).toBeLessThan(undo.x - 200);
      await bench.finger.drag(400, 76, 800, 76);
      await eventually(async () => (await bench.control('Undo'))?.x).toBe(undo.x);
      expect(await throughout(1_000, () => bench.url(), (now) => now === url)).toBe(url);
    });

    it('changes nothing when a finger swipes right on the top bar', async () => {
      const bench = await open('tablet', BOX);
      const url = bench.url();
      const before = (await bench.modelBounds())!;
      await bench.finger.drag(500, 24, 760, 24);
      expect(await throughout(2_000, () => bench.url(), (now) => now === url)).toBe(url);
      expect(await bench.pageScale()).toBe(1);
      const after = (await bench.modelBounds())!;
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        expect(Math.abs(after[side] - before[side]), `${side} of the model`).toBeLessThanOrEqual(1);
      }
    });
  });

  describe('drags the page keeps hold of', () => {
    it('narrows the code pane by about 100 px with a 100 px drag of its edge', async () => {
      const bench = await open('tablet', BOX);
      const delta = await dragsTheCodePaneEdge(bench, bench.finger, -100);
      // A finger may be asked to travel a few pixels before the drag counts.
      expect(delta).toBeLessThanOrEqual(-90);
      expect(delta).toBeGreaterThanOrEqual(-100);
    });
  });

  describe('the editor\'s tabs', () => {
    it('scrolls the strip with a swipe along the tabs, and moves a tab only once a finger has rested on it', async () => {
      const bench = await open('tablet', BOX);
      await bench.openTabs(bench.finger, 7);
      // The newest tab is in view, so the strip is at its far end: a swipe
      // to the right brings the earlier tabs back.
      const start = await bench.tabStrip();
      const y = start.tabs[0].y;
      const inView = (tab: { left: number; right: number }, strip: { left: number; right: number }) => tab.left >= strip.left && tab.right <= strip.right;
      const grabbed = start.tabs.find((tab) => inView(tab, start))!;
      const from = (grabbed.left + grabbed.right) / 2;
      await bench.finger.drag(from, y, from + 200, y);
      await eventually(async () => (await bench.tabStrip()).tabs[0].left - start.tabs[0].left).toBeGreaterThan(180);
      const swiped = await bench.tabStrip();
      expect(swiped.tabs[0].left - start.tabs[0].left).toBeLessThanOrEqual(200);
      expect(swiped.tabs.map((tab) => tab.name)).toEqual(start.tabs.map((tab) => tab.name));
      // The lift opened no tab: the last one opened is still the active one.
      expect(start.active).toBe('strip-of-tabs-7.part.js');
      expect(swiped.active).toBe(start.active);

      // A tab with a whole neighbour on its left, held until it lifts, then
      // taken past that neighbour's middle.
      const index = swiped.tabs.findIndex((tab, at) => at > 0 && inView(tab, swiped) && inView(swiped.tabs[at - 1], swiped));
      const held = swiped.tabs[index];
      const neighbour = swiped.tabs[index - 1];
      const press = (held.left + held.right) / 2;
      const drop = (neighbour.left + neighbour.right) / 2 - 20;
      await bench.finger.down(press, y);
      // The hold that lifts the tab is the one that opens its menu.
      await eventually(async () => (await bench.tabStrip()).lifted).toEqual([held.name]);
      expect(await bench.menuItems()).toEqual(expect.arrayContaining(['Rename', 'Close']));
      for (let step = 1; step <= 10; step++) {
        await bench.finger.move(press + (drop - press) * step / 10, y);
        await sleep(20);
      }
      // The tab is on its way: the menu was for a finger that stayed.
      expect(await bench.menuItems()).toEqual([]);
      expect((await bench.tabStrip()).lifted).toEqual([held.name]);
      await bench.finger.up();
      const moved = swiped.tabs.map((tab) => tab.name);
      moved.splice(index - 1, 2, held.name, neighbour.name);
      await eventually(async () => (await bench.tabStrip()).tabs.map((tab) => tab.name)).toEqual(moved);
      // The strip itself stayed where the swipe left it.
      const dropped = await bench.tabStrip();
      expect(dropped.tabs[0].left).toBe(swiped.tabs[0].left);
      // Nor did the drop open the tab it moved.
      expect(dropped.active).toBe(start.active);
      expect(dropped.lifted).toEqual([]);
    });

    it.each(['finger', 'pen'] as const)('opens a tab\'s menu for a %s held on the tab, and keeps it open when the press lifts', async (kind) => {
      const bench = await open('tablet', BOX);
      await bench.openTabs(bench.finger, 1);
      const strip = await bench.tabStrip();
      // The first tab, which is not the active one: the press must not open it.
      const tab = strip.tabs[0];
      expect(strip.active).not.toBe(tab.name);
      // On the tab's name, clear of its close button at the right end.
      const at = { x: tab.left + 40, y: tab.y };
      const down = async () => {
        if (kind === 'pen') {
          await bench.pen.hover(at.x, at.y);
          await bench.pen.down(at.x, at.y);
        } else {
          await bench.finger.down(at.x, at.y);
        }
      };
      const up = () => (kind === 'pen' ? bench.pen.up(at.x, at.y) : bench.finger.up());

      await down();
      // Not at once: a tap, or the start of a swipe along the strip, opens nothing.
      await sleep(150);
      expect(await bench.menuItems()).toEqual([]);
      expect((await bench.tabStrip()).lifted).toEqual([]);
      await eventually(() => bench.menuItems()).toEqual(['Rename', 'Close', 'Close other tabs', 'Remove file']);
      // The press that opens the menu is the one that lifts the tab.
      expect((await bench.tabStrip()).lifted).toEqual([tab.name]);
      const menu = (await bench.popupMenu())!;
      // Hung from the tab, under the bar: no row is under the pointer.
      expect(menu.left).toBe(tab.left);
      expect(menu.top).toBeGreaterThanOrEqual(48);
      expect(menu.top).toBeLessThanOrEqual(56);
      expect(menu.rowHeight).toBeGreaterThanOrEqual(44);
      // Held on, it stays one menu.
      expect(await throughout(700, () => bench.menuItems(), (rows) => rows.length === 4)).toHaveLength(4);

      await up();
      // The tab goes back down, the menu stays, and the click of the lift opens no tab.
      await eventually(async () => (await bench.tabStrip()).lifted).toEqual([]);
      expect(await throughout(900, () => bench.menuItems(), (rows) => rows.length === 4)).toHaveLength(4);
      const after = await bench.tabStrip();
      expect(after.active).toBe(strip.active);
      expect(after.tabs.map((item) => item.name)).toEqual(strip.tabs.map((item) => item.name));

      // A row of it takes the next tap.
      await bench.press(bench.pointer(kind), 'Rename');
      await eventually(async () => (await bench.textFields()).filter((field) => field.focused).map((field) => field.value)).toEqual(['touch']);
      expect(await bench.menuItems()).toEqual([]);
      await bench.page.keyboard.press('Escape');

      // And a press outside closes it, as it closes any menu.
      await down();
      await eventually(() => bench.menuItems()).toHaveLength(4);
      await up();
      await sleep(600);
      await bench.pointer(kind).tap(BOX_AT.empty.x, BOX_AT.empty.y);
      await eventually(() => bench.menuItems()).toEqual([]);
    });
  });

  describe('actions that had only a right click or a hover', () => {
    it('opens Rename, Edit feature, Breakpoint here and Remove from the dots on a feature\'s History row', async () => {
      const bench = await open('tablet', CYLINDER);
      const row = await bench.historyRow('Extrude 1');
      // The dots: the row's button that is not an eye.
      const dots = row.buttons.find((button) => !EYE.test(button.name));
      expect(dots, 'a menu button on the Extrude 1 row').toBeDefined();
      expect(dots!.opacity).toBeGreaterThan(0);
      await bench.finger.tap(dots!.x, dots!.y);
      await eventually(() => bench.menuItems()).toEqual(expect.arrayContaining(['Rename', 'Edit feature', 'Breakpoint here', 'Remove']));
    });

    it('shows the eye on a History row without a hover, where the device cannot hover', async () => {
      const bench = await open('tablet', BOX);
      expect((await bench.media()).hover).toBe(false);
      const row = await bench.historyRow('Sketch 1');
      const eye = row.buttons.find((button) => EYE.test(button.name));
      expect(eye, 'the eye on the Sketch 1 row').toBeDefined();
      expect(eye!.opacity).toBeGreaterThan(0);
    });

    it('shows the sketch a feature used with a tap on that eye', async () => {
      const bench = await open('tablet', BOX);
      const row = await bench.historyRow('Sketch 1');
      const eye = row.buttons.find((button) => EYE.test(button.name))!;
      expect(eye.name).toMatch(/^Show the sketch/);
      expect(eye.opacity).toBeGreaterThan(0);
      await bench.finger.tap(eye.x, eye.y);
      await eventually(async () => (await bench.historyRow('Sketch 1')).buttons.map((button) => button.name).join()).toMatch(/Hide the sketch/);
    });
  });

  describe('selecting without a keyboard', () => {
    it('keeps the face selected when an edge is tapped after it', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      await bench.finger.tap(BOX_AT.frontEdge.x, BOX_AT.frontEdge.y);
      // Both are selected when the readout is the measurement between them.
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFaceAndFrontEdge);
      // And empty space still clears, with nothing to hold down.
      await clearSelection(bench, bench.finger);
    });

    it('keeps the face selected when the pen taps an edge after it', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.pen);
      await bench.pen.tap(BOX_AT.frontEdge.x, BOX_AT.frontEdge.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFaceAndFrontEdge);
      await clearSelection(bench, bench.pen);
    });

    it('selects the edge when the finger lands 8 px beside it', async () => {
      const bench = await open('tablet', BOX);
      await bench.finger.tap(BOX_AT.frontEdge.x + 8, BOX_AT.frontEdge.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.frontEdge);
    });

    it('clears two selected faces with one tap on empty space', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);
      await clearSelection(bench, bench.finger);
    });

    it('adds a second sketch pick with a tap, and clears both with one tap on empty space', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
      await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
      await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
      await bench.finger.tap(SKETCH_AT.circleTop.x, SKETCH_AT.circleTop.y);
      // The bar offers what a line and a circle take together: both are selected.
      await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.lineAndCircle);
      await clearSketchSelection(bench, bench.finger);
    });

    it('goes back to replacing when a mouse clicks after the taps, and says so in the hint', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      expect(await bench.selectionHint()).toMatch(/^Tap another/);
      await bench.finger.tap(BOX_AT.frontEdge.x, BOX_AT.frontEdge.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFaceAndFrontEdge);
      // A mouse on the same screen is still a mouse: its plain click replaces.
      await bench.mouse.click(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.rightFace);
      expect(await bench.selectionHint()).toMatch(/^Ctrl\+click another/);
    });
  });

  describe('gestures that track the fingers', () => {
    it('slides the model about 100 px when two fingers travel 100 px', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      await bench.finger.twoFingerPan(900, 650, -100, 0);
      const after = (await bench.modelBounds())!;
      // The right side: the left one starts a few pixels under the History panel.
      expect(before.right - after.right).toBeGreaterThanOrEqual(95);
      expect(before.right - after.right).toBeLessThanOrEqual(105);
    });
  });
});
