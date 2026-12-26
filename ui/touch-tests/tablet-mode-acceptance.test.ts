import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOX, BOX_AT, CIRCLE_SKETCH, EVERY_CONSTRAINT_AT, OPEN_SKETCH, SKETCH_AT, SKETCH_FOR_EVERY_CONSTRAINT,
  SKETCH_WITH_DIMENSION, SKETCH_WITH_LINE_AND_CIRCLE, TWO_BLOCKS, TWO_BLOCKS_AT,
} from './models.ts';
import { pickedLabelIn } from './png.ts';
import { changedPixels } from './png.ts';
import { sleep, type Pointer } from './pointers.ts';
import {
  BAR_READS, BOX_READS, LINE, PICKS_FOR_EVERY_CONSTRAINT, clearSketchSelection, dimensionsALine, drawsALine, expectSameView,
  extrudesTheSketch, opensTheNumpad, picksTheSet, selectsAFace, valueFields,
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';
import { CONSTRAINTS, throughout, type MeasuredControl, type Workbench } from './workbench.ts';

/**
 * Tablet mode: the app's own page under the comfortable density. The feature
 * tree is a docked panel there and closed until it is asked for, the
 * constraint bar shows only what the picks allow, a value field brings a
 * numpad, and what a hand needs and a mouse does not are circles by the view
 * sphere: pen mode beside it, look straight at the sketch in the column under
 * it.
 *
 * What these take from the scene, and the size of their buttons, is measured
 * in `phase4-acceptance.test.ts`.
 */

const COMFORTABLE = { density: 'comfortable' } as const;

/** The status row's box and the scene's, and the controls of the row a finger can press, in CSS px. */
async function statusRow(bench: Workbench) {
  const boxes = await bench.page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)!.getBoundingClientRect();
      return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    };
    return { row: box('[data-ref="bottom-right-row"]'), scene: box('#fluidcad-scene canvas') };
  });
  const controls = (await bench.controlSizes()).filter((control) => control.part === 'status' && control.region !== 'offscreen' && control.opacity > 0);
  return { ...boxes, controls };
}

/** One of the two circles by the view sphere, as a finger finds it; null while it is not showing. */
async function circle(bench: Workbench, name: string): Promise<MeasuredControl | null> {
  return (await bench.controlSizes()).find((control) => control.part === 'hand-circle' && control.name === name) ?? null;
}

const PEN_MODE = 'Pen mode';
const NORMAL_VIEW = 'Look straight at the sketch (N)';

describe('tablet mode: the feature tree', () => {
  const open = useWorkbenches();
  const latch = (bench: Workbench) => bench.page.locator('button[aria-label="Feature tree"]').getAttribute('aria-pressed');

  it('is closed until its button on the rail opens it, docked: the scene begins where the column ends, and has its width back when it closes', async () => {
    const bench = await open('tablet', BOX, COMFORTABLE);
    // Closed, by itself, and still closed once everything has loaded.
    expect(await throughout(1000, () => bench.tree(), ({ column }) => column === null)).toEqual({ column: null, scene: { left: 48, right: 1180 } });
    expect(await latch(bench)).toBe('false');
    expect(await bench.historyRows()).toEqual([]);
    expect(await bench.modelBounds()).toMatchObject(BOX_AT.bounds);

    await bench.press(bench.finger, 'Feature tree');
    // From the rail to the scene's new left edge, and down to the window's bottom.
    await eventually(() => bench.tree()).toEqual({ column: { left: 48, right: 268, bottom: 820 }, scene: { left: 268, right: 1180 } });
    expect(await latch(bench)).toBe('true');
    expect((await bench.historyRows()).map((row) => row.name)).toContain('Extrude 1');

    // The model is as large as it was, in the middle of the narrower scene:
    // nothing of it is behind the column. And a tap finds it where it is drawn.
    await bench.cameraAtRest();
    const shift = (268 - 48) / 2;
    const { left, right, top, bottom } = BOX_AT.bounds;
    await eventually(() => bench.modelBounds()).toMatchObject({ left: left + shift, right: right + shift, top, bottom });
    await bench.finger.tap(BOX_AT.topFace.x + shift, BOX_AT.topFace.y);
    await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
    // (Let go of again: a picked face wears another colour, and is no part of the outline below.)
    await bench.finger.tap(BOX_AT.empty.x + shift, BOX_AT.empty.y);
    await eventually(() => bench.selection()).toEqual([]);

    await bench.press(bench.finger, 'Feature tree');
    await eventually(() => bench.tree()).toEqual({ column: null, scene: { left: 48, right: 1180 } });
    expect(await latch(bench)).toBe('false');
    await bench.cameraAtRest();
    await eventually(() => bench.modelBounds()).toMatchObject(BOX_AT.bounds);
  });

  it('is open from the start at the compact density, and floats over a scene that keeps its width', async () => {
    const bench = await open('tablet', BOX);
    const { column, scene } = await bench.tree();
    expect(column).not.toBeNull();
    expect(scene).toEqual({ left: 48, right: 1180 });
    expect(column!.right).toBeGreaterThan(scene.left);
    expect(await latch(bench)).toBe('true');
  });
});

describe('the toolbar while the app loads', () => {
  const open = useWorkbenches();

  /** A tool on the bar: its caption, its left edge and width in CSS px, and whether it is greyed. */
  type Tool = [caption: string, left: number, width: number, greyed: boolean];

  /**
   * Writes down the toolbar's buttons from the page's first frame on, each
   * time one differs from the frame before, with the two answers that change
   * the bar held up: the feature catalog, and after it the code editor.
   */
  const watchTheBar = async (page: Workbench['page']) => {
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { __toolbarSeen: seen });
      const look = () => {
        const bar = document.querySelector('[data-ref="navbar-cover"]')?.parentElement;
        const tools = [...bar?.querySelectorAll<HTMLButtonElement>('button:has(> span:last-child)') ?? []]
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => {
            const { left, width } = button.getBoundingClientRect();
            return [button.lastElementChild!.textContent!.trim(), left, width, button.disabled] as const;
          })
          // The arrow that scrolls the bar has no caption: it lies over the bar's end and moves nothing.
          .filter(([caption]) => caption !== '');
        const now = JSON.stringify(tools);
        if (tools.length > 0 && now !== seen.at(-1)) {
          seen.push(now);
        }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
    await page.route('**/api/features/catalog', async (route) => {
      await sleep(1000);
      await route.continue();
    });
    await page.route(/\/assets\/editor-[^/]*\.js$/, async (route) => {
      await sleep(2500);
      await route.continue();
    });
  };

  it.each([
    { how: 'under a finger', device: 'tablet', options: COMFORTABLE },
    { how: 'at the compact density with a mouse', device: 'desk', options: {} },
  ] as const)('keeps every tool in its place from the first frame, $how: Undo, Redo and Draft are there greyed until they work', async ({ device, options }) => {
    const bench = await open(device, BOX, { ...options, prepare: watchTheBar });
    await sleep(A_BEAT);
    const frames = (await bench.page.evaluate(() => (window as unknown as { __toolbarSeen: string[] }).__toolbarSeen))
      .map((frame) => JSON.parse(frame) as Tool[]);
    const greyed = (tools: Tool[]) => tools.filter(([, , , off]) => off).map(([caption]) => caption);
    const places = (tools: Tool[]) => tools.map(([caption, left, width]) => [caption, left, width]);

    expect(frames.map(greyed)).toEqual([['Undo', 'Redo', 'Draft'], ['Undo', 'Redo'], []]);
    for (const frame of frames) {
      expect(places(frame)).toEqual(places(frames[0]));
    }
  });
});

describe('tablet mode: the constraint bar', () => {
  const open = useWorkbenches();

  it('shows Dimension alone while nothing is picked, and what a picked line allows once one is', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    await eventually(() => bench.constraintButtons()).toEqual(['Dimension']);
    await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.constraintButtons()).toEqual(['Horizontal', 'Vertical', 'Dimension', 'Delete']);
    await clearSketchSelection(bench, bench.finger);
    await eventually(() => bench.constraintButtons()).toEqual(['Dimension']);
  });

  it('shows, for every set of picks, the buttons that set allows and no greyed one, and each of the bar\'s buttons for some set', async () => {
    const bench = await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
    const seen = new Set<string>();
    for (const set of PICKS_FOR_EVERY_CONSTRAINT) {
      await picksTheSet(bench, bench.finger, set);
      await eventually(() => bench.constraintButtons()).toEqual(set.allow);
      set.allow.forEach((name) => seen.add(name));
    }
    // Horizontal and Vertical of a line are in the test above; here, of two points.
    expect(CONSTRAINTS.filter((name) => !seen.has(name))).toEqual([]);
  }, 90_000);

  it('applies a constraint from the button it shows', async () => {
    const bench = await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
    await bench.finger.tap(EVERY_CONSTRAINT_AT.outerCircle.x, EVERY_CONSTRAINT_AT.outerCircle.y);
    await sleep(A_BEAT);
    await bench.finger.tap(EVERY_CONSTRAINT_AT.innerCircle.x, EVERY_CONSTRAINT_AT.innerCircle.y);
    await eventually(() => bench.constraintButtons()).toContain('Concentric');
    await bench.press(bench.finger, 'Concentric');
    await eventually(() => bench.statements(/^concentric\(/)).toEqual(['concentric(c1, c2);']);
  });

  it('keeps all its buttons at the compact density, and greys what the picks do not allow', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    expect(await bench.constraintButtons()).toEqual(CONSTRAINTS.map((name) => (BAR_READS.line.includes(name) ? name : `${name}!`)));
  });
});

describe('tablet mode: the circles by the view sphere', () => {
  const open = useWorkbenches();

  /** The boxes the two circles share their corner of the scene with; null for one that is not showing. */
  function surroundings(bench: Workbench) {
    return bench.page.evaluate(() => {
      const box = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().toJSON() as DOMRect : null);
      const showing = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0);
      return {
        scene: box(showing('#fluidcad-scene canvas')[0])!,
        sphere: box(showing('#fluidcad-scene > div').find((el) => el.style.width === '80px'))!,
        dialog: box(showing('.fluidcad-dialog-column')[0]),
        constraintBar: box(showing('button[aria-label="Dimension"]')[0]?.closest('.panel-bg')),
      };
    });
  }

  /** Whole in the scene, round, a finger's size and pressed at its own centre. */
  async function expectReachable(bench: Workbench, name: string): Promise<MeasuredControl> {
    const found = (await circle(bench, name))!;
    expect(found, name).not.toBeNull();
    const { x, y, width, height, hit } = found;
    expect([width, height], name).toEqual([44, 44]);
    expect(hit, name).toEqual({ width: 44, height: 44 });
    const { scene } = await surroundings(bench);
    expect(x - width / 2, name).toBeGreaterThanOrEqual(scene.left);
    expect(y + height / 2, name).toBeLessThanOrEqual(scene.bottom);
    return found;
  }

  /** The pen mode button: just left of the view sphere, its centre level with the sphere's, over a docked dialog. */
  async function expectBesideTheSphere(bench: Workbench): Promise<void> {
    const { x, y, width, height } = await expectReachable(bench, PEN_MODE);
    const { sphere, dialog } = await surroundings(bench);
    expect(Math.abs(y - (sphere.top + sphere.bottom) / 2)).toBeLessThanOrEqual(1);
    expect(sphere.left - (x + width / 2)).toBeCloseTo(8, 0);
    if (dialog) {
      expect(y + height / 2).toBeLessThanOrEqual(dialog.top);
    }
  }

  /** Look straight at the sketch: under the view sphere, and left of the docked Sketch dialog at the height it starts at. */
  async function expectBesideTheDialog(bench: Workbench): Promise<void> {
    const { x, y, width, height } = await expectReachable(bench, NORMAL_VIEW);
    const { sphere, dialog } = await surroundings(bench);
    expect(y - height / 2).toBeGreaterThanOrEqual(sphere.bottom);
    expect(y - height / 2).toBeCloseTo(dialog!.top, 0);
    expect(x + width / 2).toBeLessThanOrEqual(dialog!.left);
  }

  it('pen mode is within a finger\'s reach in a sketch once a pen has been used, and switches whether a finger picks', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    await bench.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    await sleep(A_BEAT);
    // No pen yet: nothing to switch.
    expect(await circle(bench, PEN_MODE)).toBeNull();
    const pressed = () => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed');

    await bench.pen.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await eventually(pressed).toBe('true');
    await expectBesideTheSphere(bench);

    // On, a finger picks nothing and lets go of nothing.
    await bench.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    expect(await throughout(800, () => bench.enabledConstraints(), (now) => now.join() === BAR_READS.line.join())).toEqual(BAR_READS.line);

    // Off, by the finger itself: it picks again, and the button keeps its name.
    await bench.press(bench.finger, PEN_MODE);
    await eventually(pressed).toBe('false');
    await expectBesideTheSphere(bench);
    await clearSketchSelection(bench, bench.finger);
    await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);

    // And on again: the finger's tap on nothing leaves the line picked.
    await bench.press(bench.finger, PEN_MODE);
    await eventually(pressed).toBe('true');
    await bench.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    expect(await throughout(800, () => bench.enabledConstraints(), (now) => now.join() === BAR_READS.line.join())).toEqual(BAR_READS.line);
  });

  it('pen mode stands level with the sphere with and without a dialog, and neither of the two takes a finger meant for the other', async () => {
    const bench = await open('tablet', BOX, COMFORTABLE);
    const pressed = () => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed');
    await bench.pen.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await eventually(pressed).toBe('true');
    await expectBesideTheSphere(bench);

    // The view turned by the ball at the sphere's left, and on across the button.
    const { sphere } = await surroundings(bench);
    const ball = { x: sphere.left + 18, y: (sphere.top + sphere.bottom) / 2 };
    const before = (await bench.cameraAtRest()).position;
    await bench.finger.drag(ball.x, ball.y, ball.x - 60, ball.y);
    const turned = (await bench.cameraAtRest()).position;
    expect(Math.hypot(...turned.map((value, axis) => value - before[axis]))).toBeGreaterThan(10);
    expect(await pressed()).toBe('true');

    // Pressed at the edge that faces the sphere, the button switches the mode and turns nothing.
    const { x, y, width } = (await circle(bench, PEN_MODE))!;
    await bench.finger.tap(x + width / 2 - 3, y);
    await eventually(pressed).toBe('false');
    expectSameView((await bench.cameraAtRest()).position, turned);

    await bench.press(bench.finger, 'Extrude');
    await bench.page.locator('#fluidcad-extrude-panel').waitFor({ state: 'visible' });
    await expectBesideTheSphere(bench);
  });

  it('the constraint bar keeps clear of the pen mode button, at its widest and beside the open tree on an upright tablet', async () => {
    const bench = await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
    const widest = PICKS_FOR_EVERY_CONSTRAINT[0];
    await picksTheSet(bench, bench.pen, widest);
    await eventually(() => bench.constraintButtons()).toEqual(widest.allow);
    const expectClear = async (state: string) => {
      await expectBesideTheSphere(bench);
      const { x, width } = (await circle(bench, PEN_MODE))!;
      const { constraintBar, scene } = await surroundings(bench);
      // Side by side at one height, so clear of it is left of it.
      expect(constraintBar!.right, state).toBeLessThanOrEqual(x - width / 2 - 8);
      expect(constraintBar!.left, state).toBeGreaterThanOrEqual(scene.left);
      expect(await bench.constraintButtons(), state).toEqual(widest.allow);
    };
    await expectClear('1180x820');
    await bench.resize({ width: 820, height: 1180 });
    await expectClear('820x1180');
    await bench.openTree(bench.finger);
    await expectClear('820x1180 with the tree open');
  });

  it.each(['finger', 'pen'] as const)('looking straight at the sketch is offered to a %s once the camera is unlocked, and straightens a turned view', async (kind) => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    const pointer: Pointer = bench.pointer(kind);
    const straight = (await bench.cameraAtRest()).position;
    await pointer.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    await sleep(A_BEAT);
    // Locked, which a sketch opens as, the view cannot be anything but straight.
    expect(await bench.page.locator('[data-role="lock-camera"]:visible').isChecked()).toBe(true);
    expect(await circle(bench, NORMAL_VIEW)).toBeNull();
    // Nor is there a chip for it at the bottom of the scene.
    expect(await bench.control('Normal view')).toBeNull();

    await bench.press(pointer, 'Lock camera');
    await eventually(async () => (await circle(bench, NORMAL_VIEW)) !== null).toBe(true);
    await expectBesideTheDialog(bench);

    // Turned by a drag, and brought back by the button: where it was, to a
    // thousandth, and the line under the same spot of the screen.
    await pointer.drag(SKETCH_AT.empty.x + 50, SKETCH_AT.empty.y, SKETCH_AT.empty.x + 150, SKETCH_AT.empty.y - 90);
    const turned = (await bench.cameraAtRest()).position;
    expect(Math.hypot(...turned.map((value, axis) => value - straight[axis]))).toBeGreaterThan(10);
    await bench.press(pointer, NORMAL_VIEW);
    await eventually(async () => (await bench.cameraAtRest()).position[2]).toBeCloseTo(straight[2], 3);
    expectSameView((await bench.cameraAtRest()).position, straight);
    await pointer.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);

    // Not for a mouse, which has the N key beside it, and not once locked again.
    await bench.mouse.move(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    await eventually(() => circle(bench, NORMAL_VIEW)).toBeNull();
    await pointer.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    await eventually(async () => (await circle(bench, NORMAL_VIEW)) !== null).toBe(true);
    await bench.press(pointer, 'Lock camera');
    await eventually(() => circle(bench, NORMAL_VIEW)).toBeNull();
  });
});

describe('tablet mode: the popup beside a picked value', () => {
  const open = useWorkbenches();
  type Box = { left: number; top: number; right: number; bottom: number };

  /** The scene, the popup and the value input (null while not up), and what of the page lies over the scene. */
  function onScreen(bench: Workbench) {
    return bench.page.evaluate(() => {
      const box = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().toJSON() as DOMRect : null);
      const showing = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0);
      return {
        scene: box(showing('#fluidcad-scene canvas')[0])!,
        popup: box(showing('[data-ref="touch-chips"][aria-label="Picked dimension"]')[0]),
        input: box(showing('.expression-wrapper')[0]),
        dialog: box(showing('#fluidcad-sketch-panel')[0])!,
        chrome: [
          showing('button[aria-label="Dimension"]')[0].closest('.panel-bg'),
          showing('#fluidcad-scene > div').find((el) => el.style.width === '80px'),
          ...showing('#fluidcad-sketch-panel, #fluidcad-sketch-dof, [data-ref="bottom-right-row"], [data-role="pen-mode"], [data-role="normal-view"]'),
        ].map((el) => box(el)!),
      };
    });
  }

  const overlap = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const middle = (box: Box) => ({ x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 });

  /** Where the label of the picked value is drawn. */
  async function pickedLabel(bench: Workbench): Promise<Box> {
    const { scene: { left, top, right, bottom }, chrome } = await onScreen(bench);
    const label = pickedLabelIn(await bench.picture(), { left: Math.ceil(left), top: Math.ceil(top), right: Math.floor(right), bottom: Math.floor(bottom) }, chrome);
    expect(label, 'the picked label on screen').not.toBeNull();
    return label!;
  }

  /** The popup is up beside the label, and over nothing of the page. Returned is how far it is from the label, middle to middle. */
  async function expectAtTheLabel(bench: Workbench, state: string): Promise<{ x: number; y: number }> {
    const label = await pickedLabel(bench);
    const { scene, popup, chrome } = await onScreen(bench);
    expect(popup, state).not.toBeNull();
    expect(Math.min(popup!.width, popup!.height), state).toBeGreaterThanOrEqual(44);
    expect(overlap(popup!, label), `${state}: over the label`).toBe(false);
    expect(chrome.filter((box) => overlap(popup!, box)), `${state}: over the page`).toEqual([]);
    expect(popup!.left, state).toBeGreaterThanOrEqual(scene.left);
    expect(popup!.right, state).toBeLessThanOrEqual(scene.right);
    expect(popup!.top, state).toBeGreaterThanOrEqual(scene.top);
    expect(popup!.bottom, state).toBeLessThanOrEqual(scene.bottom);
    const away = { x: middle(popup!).x - middle(label).x, y: middle(popup!).y - middle(label).y };
    expect(Math.hypot(away.x, away.y), state).toBeLessThan(90);
    return away;
  }

  /** Pans with a finger on the empty sketch until the label is at a point of the page, give or take 8 px. */
  async function bringLabelTo(bench: Workbench, x: number, y: number): Promise<void> {
    const { scene } = await onScreen(bench);
    const from = { x: scene.left + scene.width * 0.4, y: scene.bottom - 170 };
    // The finger has gone this far before a drag of it counts as one.
    const slop = 8;
    for (let drags = 0; drags < 8; drags++) {
      const at = middle(await pickedLabel(bench));
      const far = Math.hypot(x - at.x, y - at.y);
      if (far <= 8) {
        return;
      }
      const length = Math.min(far, 150) + slop;
      await bench.finger.drag(from.x, from.y, from.x + ((x - at.x) / far) * length, from.y + ((y - at.y) / far) * length);
      await bench.cameraAtRest();
    }
    throw new Error(`The label did not come to ${x}, ${y}.`);
  }

  it.each([
    ['1180x820', { width: 1180, height: 820 }, { x: 614, y: 474 }],
    ['820x1180', { width: 820, height: 1180 }, { x: 434, y: 658 }],
  ])('stands at the label wherever the view takes it, clear of the page, and opens the value there: %s', async (_size, viewport, label) => {
    const bench = await open('tablet', SKETCH_WITH_DIMENSION, { ...COMFORTABLE, viewport });
    const { scene, dialog } = await onScreen(bench);
    await bench.finger.tap(label.x, label.y);
    await bench.controlOnScreen('Edit');
    // Over the middle of it, whatever part of it the finger met.
    const over = await expectAtTheLabel(bench, 'picked');
    expect(Math.abs(over.x)).toBeLessThanOrEqual(2);
    expect(over.y).toBeLessThan(-40);

    await bringLabelTo(bench, label.x - 90, label.y - 60);
    const panned = await expectAtTheLabel(bench, 'panned');
    expect(Math.hypot(panned.x - over.x, panned.y - over.y)).toBeLessThanOrEqual(2);
    await bench.finger.pinch(scene.left + scene.width * 0.4, scene.bottom - 170, 120, 200);
    await bench.cameraAtRest();
    const zoomed = await expectAtTheLabel(bench, 'zoomed');
    expect(Math.hypot(zoomed.x - over.x, zoomed.y - over.y)).toBeLessThanOrEqual(2);

    // With no room beside the dialog to be over the middle of the label, it is as near to that as it gets: 8 px off the dialog.
    await bringLabelTo(bench, dialog.left - 26, dialog.top + 200);
    expect((await expectAtTheLabel(bench, 'by the dialog')).x).toBeLessThan(0);
    expect(Math.abs((await onScreen(bench)).popup!.right - (dialog.left - 8))).toBeLessThanOrEqual(1);
    await bringLabelTo(bench, scene.left + 170, scene.top + 28);
    expect((await expectAtTheLabel(bench, 'at the top')).y).toBeGreaterThan(40);

    // The input takes its place, at the value and not over it.
    await bench.press(bench.finger, 'Edit');
    await eventually(async () => (await onScreen(bench)).input !== null).toBe(true);
    const { input, popup } = await onScreen(bench);
    expect(popup).toBeNull();
    const value = await pickedLabel(bench);
    expect(overlap(input!, value)).toBe(false);
    // Nor over the toolbar, near as the value is to it.
    expect(input!.top).toBeGreaterThanOrEqual(scene.top);
    const gap = { x: Math.max(input!.left - value.right, value.left - input!.right, 0), y: Math.max(input!.top - value.bottom, value.top - input!.bottom, 0) };
    expect(Math.hypot(gap.x, gap.y)).toBeLessThan(60);
    // Another value is another label, in another place, once it is typed.
    await bench.pressKeys(bench.finger, ['6', '0']);
    await bench.press(bench.finger, 'Confirm (Enter)');
    await eventually(() => bench.statements(/^distance\(/)).toEqual(['distance(l1.start(), l1.end(), 60);']);
    await bench.controlOnScreen('Edit');
    await expectAtTheLabel(bench, 'edited');

    // With the label off the scene there is none.
    await bench.finger.drag(scene.left + scene.width * 0.4, scene.bottom - 170, scene.left + scene.width * 0.4, scene.bottom - 330);
    await eventually(async () => (await onScreen(bench)).popup).toBeNull();
  });

  it('follows a label that is dragged to another place, and is not in the way of the drag', async () => {
    const bench = await open('tablet', SKETCH_WITH_DIMENSION, COMFORTABLE);
    await bench.finger.tap(614, 474);
    await bench.controlOnScreen('Edit');
    await bench.finger.drag(614, 474, 560, 330, { release: false });
    expect((await onScreen(bench)).popup).toBeNull();
    await bench.finger.up();
    await bench.controlOnScreen('Edit');
    await expectAtTheLabel(bench, 'dragged');
    expect(middle(await pickedLabel(bench)).y).toBeLessThan(400);
  });
});

describe('tablet mode: the numpad of a value', () => {
  const open = useWorkbenches();

  /** Has the value of a dimension on the line open, as a readout of its 30 mm. */
  async function placesADimension(bench: Workbench, pointer: Pointer): Promise<void> {
    await pointer.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await bench.press(pointer, 'Dimension');
    await sleep(A_BEAT);
    await pointer.tap(430, 560);
  }

  const keyboardAsked = async (bench: Workbench) => (await bench.textFields())[0].inputMode !== 'none';

  it.each(['finger', 'pen'] as const)('types a value with a %s that reaches the file, and asks for no keyboard', async (kind) => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    const pointer = bench.pointer(kind);
    await placesADimension(bench, pointer);
    await opensTheNumpad(bench, pointer, '30');
    expect(Object.keys((await bench.numpad())!.keys).sort())
      .toEqual(['-', '.', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'backspace', 'keyboard']);

    // The tap selected the measure: the first key replaces it. Every key
    // leaves the focus in the field and the keyboard down.
    for (const [key, reads] of [['4', '4'], ['5', '45'], ['.', '45.'], ['7', '45.7'], ['backspace', '45.'], ['2', '45.2'], ['5', '45.25']] as const) {
      await bench.pressKeys(pointer, [key]);
      await eventually(() => valueFields(bench)).toEqual([`${reads}*`]);
      expect(await keyboardAsked(bench), key).toBe(false);
    }
    expect(bench.statements(/distance\(/)).toEqual([]);
    await bench.press(pointer, 'Confirm (Enter)');
    await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 45\.25\)\.labelAt\(/);
    expect(await bench.numpad()).toBeNull();
  });

  it.each(['finger', 'pen'] as const)('leaves nothing of a %s on the value to the browser: a second tap goes on behind it, a long press does nothing, and no text is ever selected', async (kind) => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    const pointer = bench[kind];
    await placesADimension(bench, pointer);
    await opensTheNumpad(bench, pointer, '30');
    const [field] = await bench.textFields();
    const selected = async () => (await bench.textFields())[0].selected;

    await pointer.tap(field.x, field.y);
    await eventually(selected).toBeNull();
    await pointer.longPress(field.x, field.y);
    expect(await throughout(500, selected, (now) => now === null)).toBeNull();
    expect(await bench.numpad()).not.toBeNull();
    await bench.pressKeys(pointer, ['5']);
    await eventually(() => valueFields(bench)).toEqual(['305*']);
    // Selected again, all of it goes at once.
    await pointer.tap(field.x, field.y);
    await eventually(selected).toBe('app');
    await bench.pressKeys(pointer, ['backspace']);
    await eventually(() => valueFields(bench)).toEqual(['*']);
    await bench.pressKeys(pointer, ['4', '5']);
    await bench.press(pointer, 'Confirm (Enter)');
    await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 45\)\.labelAt\(/);
  });

  it('asks for the device\'s keyboard only when its keyboard key is pressed, for what the pad has no keys for, and takes the pad back', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    await placesADimension(bench, bench.finger);
    await opensTheNumpad(bench, bench.finger, '30');
    expect(await keyboardAsked(bench)).toBe(false);

    await bench.pressKeys(bench.finger, ['keyboard']);
    await eventually(() => bench.numpad()).toBeNull();
    // The focus is where it was, on a field that now asks for a keyboard.
    expect(await valueFields(bench)).toEqual(['30*']);
    expect((await bench.textFields())[0].selected).toBe('app');
    expect(await keyboardAsked(bench)).toBe(true);

    await bench.press(bench.finger, 'Back to the number pad');
    await eventually(async () => (await bench.numpad()) !== null).toBe(true);
    expect(await keyboardAsked(bench)).toBe(false);
    expect(await valueFields(bench)).toEqual(['30*']);

    // A name, which only a keyboard can type.
    await bench.pressKeys(bench.finger, ['keyboard']);
    await eventually(() => bench.numpad()).toBeNull();
    // As an on-screen keyboard enters it, with no key to tell: over the value, which is still selected.
    await bench.cdp.send('Input.imeSetComposition', { text: '20', selectionStart: 2, selectionEnd: 2 });
    await eventually(() => valueFields(bench)).toEqual(['20*']);
    await bench.cdp.send('Input.insertText', { text: '20' });
    await bench.page.keyboard.type('*2');
    await eventually(() => valueFields(bench)).toEqual(['20*2*']);
    await bench.press(bench.finger, 'Confirm (Enter)');
    await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 20 ?\* ?2\)\.labelAt\(/);
  });
});

describe('tablet mode: the status row beside the open tree', () => {
  const open = useWorkbenches();

  it('is inside the scene of an upright tablet with a tool armed and with its coordinates typed into, whether or not the column holds build timings', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, { ...COMFORTABLE, viewport: { width: 820, height: 1180 } });
    await bench.openTree(bench.finger);

    const expectInside = async (state: string, names: readonly string[]) => {
      const { row, scene, controls } = await statusRow(bench);
      expect(row.left, state).toBeGreaterThanOrEqual(scene.left);
      expect(row.right, state).toBeLessThanOrEqual(scene.right);
      expect(row.bottom, state).toBeLessThanOrEqual(scene.bottom);
      expect(controls.map((control) => control.name), state).toEqual(expect.arrayContaining([...names]));
      // Every control of the row too, pressed at its own centre: none runs
      // out of the row's end, or under another.
      const outside = controls.filter((control) => control.x - control.width / 2 < scene.left - 1 || control.x + control.width / 2 > scene.right + 1);
      expect(outside.map((control) => control.name), state).toEqual([]);
      expect(controls.filter((control) => control.hit === null && !control.disabled).map((control) => control.name), state).toEqual([]);
    };

    const armsAndTypes = async (column: string) => {
      await bench.press(bench.finger, 'Line');
      await bench.controlOnScreen('Type the coordinates');
      await expectInside(`${column}, armed`, ['Type the coordinates']);
      await bench.press(bench.finger, 'Type the coordinates');
      await eventually(async () => (await bench.textFields()).length).toBe(2);
      await expectInside(`${column}, typing`, ['Confirm (Enter)', 'Cancel (Escape)']);
      // With a name in the pill, its P comes up as well.
      await bench.page.keyboard.type('w=5');
      await bench.controlOnScreen('P');
      await expectInside(`${column}, naming`, ['P', 'Confirm (Enter)', 'Cancel (Escape)']);
      await bench.press(bench.finger, 'Cancel (Escape)');
      await eventually(() => bench.control('Type the coordinates')).toBeNull();
    };

    expect((await bench.tree()).column).toEqual({ left: 48, right: 268, bottom: 1180 });
    await armsAndTypes('220 px');
    const dots = (await bench.page.locator('[data-ref="history-dots"]').boundingBox())!;
    await bench.finger.tap(dots.x + dots.width / 2, dots.y + dots.height / 2);
    await bench.press(bench.finger, 'Show execution time');
    await eventually(() => bench.tree()).toEqual({ column: { left: 48, right: 318, bottom: 1180 }, scene: { left: 318, right: 820 } });
    await armsAndTypes('270 px');
  });
});

describe('tablet mode: a tap with two fingers', () => {
  const open = useWorkbenches();

  /** Opens a model and counts, from here on, every time the page says "Undo" over the scene. */
  const openCounting = async (model: string) => {
    const bench = await open('tablet', model, COMFORTABLE);
    // There from the first frame, and no use before the editor has loaded.
    await bench.enabledControl('Undo');
    await bench.page.evaluate(() => {
      const page = window as unknown as { undoNotices: number };
      page.undoNotices = 0;
      let up = false;
      new MutationObserver(() => {
        const now = [...document.querySelectorAll('.fluidcad-scene-message')]
          .some((message) => message.textContent === 'Undo' && message.getClientRects().length > 0);
        page.undoNotices += now && !up ? 1 : 0;
        up = now;
      }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    });
    return bench;
  };
  const notices = (bench: Workbench) => bench.page.evaluate(() => (window as unknown as { undoNotices: number }).undoNotices);

  it('takes back a feature, says so, and leaves the view and the selection alone; with nothing left it says nothing', async () => {
    const bench = await openCounting(CIRCLE_SKETCH);
    await extrudesTheSketch(bench, bench.finger);
    const view = (await bench.cameraAtRest()).position;
    // Both fingers on the solid, sliding a little as they do.
    await bench.finger.twoFingerTap(613, 500, { drift: 5 });
    await eventually(() => notices(bench)).toBe(1);
    await eventually(() => bench.source()).toBe(CIRCLE_SKETCH);
    expectSameView((await bench.cameraAtRest()).position, view);
    expect(await bench.selection()).toEqual([]);
    expect(await bench.menuItems()).toEqual([]);

    // The extrude was the only edit. The first notice has gone by itself.
    await eventually(() => bench.page.locator('.fluidcad-scene-message:visible').count()).toBe(0);
    await bench.finger.twoFingerTap(613, 500);
    expect(await throughout(1000, () => notices(bench), (count) => count === 1)).toBe(1);
    expect(bench.source()).toBe(CIRCLE_SKETCH);
  });

  it('neither selects nor clears: a selected face stays selected under it', async () => {
    const bench = await openCounting(BOX);
    await selectsAFace(bench, bench.finger);
    // The first finger on the other face, then on nothing.
    await bench.finger.twoFingerTap(BOX_AT.rightFace.x + 45, BOX_AT.rightFace.y);
    await sleep(A_BEAT);
    await bench.finger.twoFingerTap(BOX_AT.empty.x, BOX_AT.empty.y);
    expect(await throughout(700, () => bench.selection(), (now) => now.join() === BOX_READS.topFace.join())).toEqual(BOX_READS.topFace);
  });

  it('takes back a line with the Line tool armed, and places no point', async () => {
    const bench = await openCounting(OPEN_SKETCH);
    await drawsALine(bench, bench.finger);
    const view = (await bench.cameraAtRest()).position;
    await bench.finger.twoFingerTap(470, 500, { drift: 5 });
    await eventually(() => bench.source()).toBe(OPEN_SKETCH);
    await eventually(() => notices(bench)).toBe(1);
    expectSameView((await bench.cameraAtRest()).position, view);
    // The tool is still armed and has no first point: one tap makes none a
    // line, and the two after it are the line they would have been.
    await sleep(A_BEAT);
    await bench.finger.tap(LINE.from.x, LINE.from.y);
    expect(await throughout(700, () => bench.source(), (now) => now === OPEN_SKETCH)).toBe(OPEN_SKETCH);
    await bench.finger.tap(LINE.to.x, LINE.to.y);
    await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
  });

  it('takes back a dimension, with the first finger on the line it measures', async () => {
    const bench = await openCounting(SKETCH_WITH_LINE_AND_CIRCLE);
    await dimensionsALine(bench, bench.finger);
    await bench.cameraAtRest();
    await bench.finger.twoFingerTap(SKETCH_AT.lineBody.x + 45, SKETCH_AT.lineBody.y);
    await eventually(() => bench.statements(/distance\(/)).toEqual([]);
    expect(bench.statements(/line\(/)).toEqual(['const l1 = line([-40, -25], [-10, -25]);']);
  });

  it('puts a block back that a finger moved, with the first finger on the other block; in pen mode as well', async () => {
    const bench = await openCounting(BOX);
    const file = await bench.loadProject(TWO_BLOCKS.files, TWO_BLOCKS.entry);
    const blocks = () => fs.readFileSync(file, 'utf8');
    const { topOfA, topOfB, empty } = TWO_BLOCKS_AT;
    for (const penMode of [false, true]) {
      await bench.cameraAtRest();
      await bench.finger.drag(topOfB.x, topOfB.y, topOfB.x + 80, topOfB.y - 30);
      await eventually(blocks).not.toBe(TWO_BLOCKS.files[TWO_BLOCKS.entry]);
      if (penMode) {
        await bench.pen.tap(empty.x, empty.y);
        await eventually(() => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed')).toBe('true');
        // Past the moment in which a touch is taken for the hand that holds the pen.
        await sleep(700);
      }
      await bench.finger.twoFingerTap(topOfA.x + 45, topOfA.y);
      await eventually(blocks).toBe(TWO_BLOCKS.files[TWO_BLOCKS.entry]);
      expect(await bench.selection()).toEqual([]);
    }
  });

  it('is not a pinch, a slide of two fingers, two fingers that rest, or a finger held still', async () => {
    const bench = await openCounting(CIRCLE_SKETCH);
    await extrudesTheSketch(bench, bench.finger);
    const written = bench.source();
    const { finger } = bench;
    for (const navigate of [() => finger.pinch(613, 500, 200, 100), () => finger.twoFingerPan(613, 500, 100, 0)]) {
      await bench.cameraAtRest();
      const before = await bench.picture();
      await navigate();
      await bench.cameraAtRest();
      expect(changedPixels(before, await bench.picture(), { left: 320, top: 260, right: 900, bottom: 740 })).toBeGreaterThan(2000);
    }
    await finger.twoFingerTap(613, 500, { hold: 600 });
    await finger.longPress(613, 500);
    expect(await throughout(1000, () => bench.source(), (now) => now === written)).toBe(written);
    expect(await notices(bench)).toBe(0);
  });
});
