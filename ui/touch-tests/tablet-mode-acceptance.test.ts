import { describe, expect, it } from 'vitest';
import {
  BOX, BOX_AT, EVERY_CONSTRAINT_AT, SKETCH_AT, SKETCH_FOR_EVERY_CONSTRAINT, SKETCH_WITH_LINE_AND_CIRCLE,
} from './models.ts';
import { sleep, type Pointer } from './pointers.ts';
import {
  BAR_READS, BOX_READS, PICKS_FOR_EVERY_CONSTRAINT, clearSketchSelection, expectSameView, opensTheNumpad, picksTheSet, valueFields,
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';
import { CONSTRAINTS, throughout, type MeasuredControl, type Workbench } from './workbench.ts';

/**
 * Tablet mode: the app's own page under the comfortable density. The feature
 * tree is a docked panel there and closed until it is asked for, the
 * constraint bar shows only what the picks allow, a value field brings a
 * numpad, and what a hand needs and a mouse does not (pen mode, look straight
 * at the sketch) are circles in the column under the view sphere.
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

/** One of the two circles under the view sphere, as a finger finds it; null while it is not showing. */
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

describe('tablet mode: the circles under the view sphere', () => {
  const open = useWorkbenches();

  /** Clear of the docked Sketch dialog and of the view sphere, whole in the scene, round, and pressed at its own centre. */
  async function expectReachable(bench: Workbench, name: string): Promise<void> {
    const found = await circle(bench, name);
    expect(found, name).not.toBeNull();
    const { x, y, width, height, hit } = found!;
    expect([width, height], name).toEqual([44, 44]);
    expect(hit, name).toEqual({ width: 44, height: 44 });
    const around = await bench.page.evaluate(() => {
      const box = (el: Element | undefined) => el!.getBoundingClientRect().toJSON() as DOMRect;
      const showing = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((el) => el.getClientRects().length > 0);
      return {
        scene: box(showing('#fluidcad-scene canvas')[0]),
        dialog: box(showing('.fluidcad-dialog-column')[0]),
        sphere: box(showing('#fluidcad-scene > div').find((el) => el.style.width === '80px')),
      };
    });
    expect(x + width / 2, name).toBeLessThanOrEqual(around.dialog.left);
    expect(y - height / 2, name).toBeGreaterThanOrEqual(around.sphere.bottom);
    expect(x - width / 2, name).toBeGreaterThanOrEqual(around.scene.left);
    expect(y + height / 2, name).toBeLessThanOrEqual(around.scene.bottom);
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
    await expectReachable(bench, PEN_MODE);

    // On, a finger picks nothing and lets go of nothing.
    await bench.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    expect(await throughout(800, () => bench.enabledConstraints(), (now) => now.join() === BAR_READS.line.join())).toEqual(BAR_READS.line);

    // Off, by the finger itself: it picks again, and the button keeps its name.
    await bench.press(bench.finger, PEN_MODE);
    await eventually(pressed).toBe('false');
    await expectReachable(bench, PEN_MODE);
    await clearSketchSelection(bench, bench.finger);
    await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);

    // And on again: the finger's tap on nothing leaves the line picked.
    await bench.press(bench.finger, PEN_MODE);
    await eventually(pressed).toBe('true');
    await bench.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    expect(await throughout(800, () => bench.enabledConstraints(), (now) => now.join() === BAR_READS.line.join())).toEqual(BAR_READS.line);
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
    await expectReachable(bench, NORMAL_VIEW);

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

  it('asks for the device\'s keyboard only when its keyboard key is pressed, for what the pad has no keys for, and takes the pad back', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
    await placesADimension(bench, bench.finger);
    await opensTheNumpad(bench, bench.finger, '30');
    expect(await keyboardAsked(bench)).toBe(false);

    await bench.pressKeys(bench.finger, ['keyboard']);
    await eventually(() => bench.numpad()).toBeNull();
    // The focus is where it was, on a field that now asks for a keyboard.
    expect(await valueFields(bench)).toEqual(['30*']);
    expect(await keyboardAsked(bench)).toBe(true);

    await bench.press(bench.finger, 'Back to the number pad');
    await eventually(async () => (await bench.numpad()) !== null).toBe(true);
    expect(await keyboardAsked(bench)).toBe(false);
    expect(await valueFields(bench)).toEqual(['30*']);

    // A name, which only a keyboard can type.
    await bench.pressKeys(bench.finger, ['keyboard']);
    await eventually(() => bench.numpad()).toBeNull();
    await bench.page.keyboard.press('Control+A');
    await bench.page.keyboard.type('20*2');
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
