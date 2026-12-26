import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  BOX, BOX_AT, CROSSING_AT, EMPTY, SKETCH_AT, SKETCH_WITH_CROSSING_LINES, SKETCH_WITH_LINE_AND_CIRCLE, TWO_BLOCKS, TWO_BLOCKS_AT,
} from './models.ts';
import { changedPixels } from './png.ts';
import { sleep, type Pointer } from './pointers.ts';
import { BAR_READS, BOX_READS, SKETCH_PANEL, expectSameView, opensTheNumpad, typesTheValue, valueFields } from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';
import { throughout, type Workbench } from './workbench.ts';

/**
 * What the phases' authors wrote but never saw in the built app: each was
 * covered by unit tests of its own module and flagged as unverified where
 * the modules meet. Grouped by the phase of the plan
 * (`reports/FluidCAD touch and pen usability.md`) the behaviour belongs to.
 */

/** Pages the toolbar until `name` is a tool that can be pressed, and presses it. */
async function pressTool(bench: Workbench, pointer: Pointer, name: string): Promise<void> {
  for (let page = 0; page < 6; page += 1) {
    const tool = await bench.control(name);
    const arrow = await bench.control('Scroll tools right');
    // In sight, and not under the arrow at the end of the strip.
    if (tool && (!arrow || tool.x + tool.width / 2 < arrow.x - arrow.width / 2)) {
      break;
    }
    await bench.press(pointer, 'Scroll tools right');
    // The strip eases to its next page.
    await sleep(700);
  }
  await bench.press(pointer, name);
}

/** The box around a stretch of sketch line, wide enough for the colour it is lit in. */
function around(from: { x: number; y: number }, to: { x: number; y: number }) {
  return { left: Math.min(from.x, to.x) - 10, top: Math.min(from.y, to.y) - 10, right: Math.max(from.x, to.x) + 10, bottom: Math.max(from.y, to.y) + 10 };
}

/**
 * Counts what the page draws from here on: every draw call of the 3D view.
 * A view at rest draws nothing, so a count that keeps growing is a render
 * loop that something is holding awake.
 */
async function countDraws(bench: Workbench): Promise<() => Promise<number>> {
  await bench.page.evaluate(() => {
    const page = window as unknown as { __touchTestDraws?: number };
    if (page.__touchTestDraws !== undefined) {
      return;
    }
    page.__touchTestDraws = 0;
    for (const context of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
      for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const) {
        const draw = (context as unknown as Record<string, (...args: unknown[]) => void>)[name];
        if (typeof draw !== 'function') {
          continue;
        }
        (context as unknown as Record<string, (...args: unknown[]) => void>)[name] = function (this: unknown, ...args: unknown[]) {
          page.__touchTestDraws! += 1;
          return draw.apply(this, args);
        };
      }
    }
  });
  return () => bench.page.evaluate(() => (window as unknown as { __touchTestDraws: number }).__touchTestDraws);
}

/** Whether the 3D view drew anything in the last `ms`. */
async function drawsWithin(read: () => Promise<number>, ms: number): Promise<number> {
  const before = await read();
  await sleep(ms);
  return (await read()) - before;
}

describe('flagged by phase 3: the sketcher', () => {
  const open = useWorkbenches();

  it('Trim by finger: the press shows the cut, a slide moves it, the lift cuts once, and a lift off every edge cuts nothing', async () => {
    const bench = await open('tablet', SKETCH_WITH_CROSSING_LINES);
    const lines = () => bench.statements(/line\(/);
    const untouched = lines();
    await pressTool(bench, bench.finger, 'Trim');
    await sleep(A_BEAT);
    const lying = around(CROSSING_AT.crossing, { x: 561, y: 462 });
    const standing = around({ x: 449, y: 475 }, { x: 449, y: 600 });
    const view = (await bench.cameraAtRest()).position;
    const before = await bench.picture();

    // The press lights the stretch a cut here would take: right of the crossing.
    await bench.finger.down(CROSSING_AT.rightOfCrossing.x, CROSSING_AT.rightOfCrossing.y);
    await sleep(A_BEAT);
    expect(changedPixels(before, await bench.picture(), lying)).toBeGreaterThan(100);
    expect(lines()).toEqual(untouched);

    // Slid onto the other line, the cut goes with it: the first stretch is as it was.
    for (let step = 1; step <= 8; step += 1) {
      await bench.finger.move(
        CROSSING_AT.rightOfCrossing.x + (CROSSING_AT.belowCrossing.x - CROSSING_AT.rightOfCrossing.x) * step / 8,
        CROSSING_AT.rightOfCrossing.y + (CROSSING_AT.belowCrossing.y - CROSSING_AT.rightOfCrossing.y) * step / 8,
      );
      await sleep(30);
    }
    await sleep(A_BEAT);
    const slid = await bench.picture();
    expect(changedPixels(before, slid, { ...lying, left: 470 })).toBe(0);
    expect(changedPixels(before, slid, standing)).toBeGreaterThan(100);
    expect(lines()).toEqual(untouched);

    // The lift cuts what was lit, and only that: the standing line loses its lower half.
    await bench.finger.up();
    await eventually(lines).toEqual(['const l1 = line([-40, -25], [-10, -25]);', 'const l2 = line([-25, -25], [-25, -5]);']);
    const cut = lines();

    // Pressed on an edge and slid off every edge, the lift cuts nothing.
    await sleep(A_BEAT);
    await bench.finger.down(CROSSING_AT.rightOfCrossing.x, CROSSING_AT.rightOfCrossing.y);
    await sleep(A_BEAT);
    await bench.finger.move(530, 530);
    await sleep(50);
    await bench.finger.move(CROSSING_AT.empty.x, CROSSING_AT.empty.y);
    await sleep(A_BEAT);
    await bench.finger.up();
    expect(await throughout(1200, lines, (now) => now.join() === cut.join())).toEqual(cut);
    // And none of it slid the sketch: the tool held the finger throughout.
    expectSameView((await bench.cameraAtRest()).position, view);
  });

  it('Split by finger: the lift splits the line where the finger is, once', async () => {
    const bench = await open('tablet', SKETCH_WITH_CROSSING_LINES);
    const lines = () => bench.statements(/line\(/);
    const untouched = lines();
    await pressTool(bench, bench.finger, 'Split');
    await sleep(A_BEAT);
    const before = await bench.picture();
    await bench.finger.down(CROSSING_AT.rightOfCrossing.x, CROSSING_AT.rightOfCrossing.y);
    await sleep(A_BEAT);
    expect(changedPixels(before, await bench.picture(), around(CROSSING_AT.crossing, { x: 561, y: 462 }))).toBeGreaterThan(100);
    expect(lines()).toEqual(untouched);
    await bench.finger.move(477, 500);
    await sleep(50);
    await bench.finger.move(CROSSING_AT.belowCrossing.x, CROSSING_AT.belowCrossing.y);
    await sleep(A_BEAT);
    expect(lines()).toEqual(untouched);
    await bench.finger.up();
    // The standing line is two now, meeting where the finger lifted; the lying one is whole.
    await eventually(lines).toHaveLength(3);
    expect(lines()[0]).toBe('const l1 = line([-40, -25], [-10, -25]);');
    expect(lines()[1]).toMatch(/^const l2 = line\(\[-25, -45\], \[-25, -3[45]\.\d+\]\);$/);
    expect(lines()[2]).toMatch(/^const l3 = line\(\[-25, -3[45]\.\d+\], \[-25, -5\]\);$/);
    expect(await throughout(1000, lines, (now) => now.length === 3)).toHaveLength(3);
  });

  it('a dimension placed by a mouse leaves the camera free: no button is taken for held, the wheel and a drag work at once, and the view goes back to rest', async () => {
    const bench = await open('desk', SKETCH_WITH_LINE_AND_CIRCLE);
    const draws = await countDraws(bench);
    await bench.mouse.click(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await bench.press(bench.mouse, 'Dimension');
    await sleep(A_BEAT);
    await bench.mouse.move(430, 520);
    await bench.mouse.click(430, 560);
    await typesTheValue(bench, bench.mouse, '30', '45');
    await eventually(() => bench.statements(/distance\(/)).toHaveLength(1);
    const placed = (await bench.cameraAtRest()).position;

    // The mouse moves on with nothing pressed: a camera that had heard the
    // press and not the release would slide the sketch along with it.
    await bench.mouse.move(600, 620);
    await bench.mouse.move(760, 680);
    await sleep(A_BEAT);
    expectSameView((await bench.cameraAtRest()).position, placed);

    // The wheel zooms at once...
    const before = await bench.picture();
    await bench.mouse.wheel(700, 600, -240);
    await bench.cameraAtRest();
    await sleep(A_BEAT);
    expect(changedPixels(before, await bench.picture(), { left: 300, top: 300, right: 900, bottom: 600 })).toBeGreaterThan(500);
    // ...a drag slides the sketch...
    await bench.mouse.drag(700, 640, 780, 690);
    expect((await bench.cameraAtRest()).position).not.toEqual(placed);
    // ...and with the mouse still, nothing is drawn any more.
    await bench.mouse.move(760, 700);
    await sleep(1500);
    expect(await drawsWithin(draws, 1000)).toBe(0);
  });

  it('opens a tapped readout clear of the finger and inside the scene, and its numpad too, under the comfortable density', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, { density: 'comfortable' });
    await bench.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await bench.press(bench.finger, 'Dimension');
    await sleep(A_BEAT);
    const contact = { x: 430, y: 560 };
    await bench.finger.tap(contact.x, contact.y);
    await eventually(() => valueFields(bench)).toEqual(['30']);

    /** The field and its two buttons, each with whether a press on its centre is its own. */
    const editor = () => bench.page.evaluate(() => {
      const field = [...document.querySelectorAll<HTMLInputElement>('input')].find((input) => input.getClientRects().length > 0 && !input.closest('.monaco-editor') && input.type === 'text')!;
      const parts = [field, ...['Confirm (Enter)', 'Cancel (Escape)'].map((name) => document.querySelector<HTMLElement>(`button[aria-label="${name}"]`)!)];
      const scene = document.querySelector('#fluidcad-scene')!.getBoundingClientRect();
      return {
        scene: { left: scene.left, top: scene.top, right: scene.right, bottom: scene.bottom },
        parts: parts.map((el) => {
          const rect = el.getBoundingClientRect();
          const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
          // The field lets a finger's press through to the row it is in, which answers it (ui/value-keypad.ts).
          const own = at !== null && (el.contains(at) || (el === field && at === field.parentElement));
          return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height, own };
        }),
      };
    });
    const check = async () => {
      const { scene, parts } = await editor();
      for (const part of parts) {
        // Not under the finger...
        expect(contact.x >= part.left && contact.x <= part.right && contact.y >= part.top && contact.y <= part.bottom).toBe(false);
        // ...all of it in the scene, and nothing over it.
        expect(part.left).toBeGreaterThanOrEqual(scene.left);
        expect(part.right).toBeLessThanOrEqual(scene.right);
        expect(part.top).toBeGreaterThanOrEqual(scene.top);
        expect(part.bottom).toBeLessThanOrEqual(scene.bottom);
        expect(part.own).toBe(true);
      }
      // The two buttons are 44 px square at this density, and the field as
      // tall: the size of the touch chips, which is 32 px at the compact one
      // (`ACTION_CLASS` in ui/value-entry-touch.ts).
      expect([parts[1].width, parts[1].height, parts[2].width, parts[2].height]).toEqual([44, 44, 44, 44]);
      expect(parts[0].height).toBe(44);
    };
    await check();
    // Tapped, it opens its numpad under it, and moves where it has to for the
    // two to be as clear of that contact and as whole in the scene.
    await opensTheNumpad(bench, bench.finger, '30');
    await check();
    const pad = (await bench.numpad())!;
    const { scene } = await editor();
    expect(contact.x >= pad.left && contact.x <= pad.right && contact.y >= pad.top && contact.y <= pad.bottom).toBe(false);
    expect([pad.left >= scene.left, pad.right <= scene.right, pad.top >= scene.top, pad.bottom <= scene.bottom]).toEqual([true, true, true, true]);
    // Typed into there, by the numpad's own keys, and its check mark confirms.
    await bench.pressKeys(bench.finger, ['4', '5']);
    await bench.press(bench.finger, 'Confirm (Enter)');
    await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 45\)/);
  });
});

describe('flagged by phase 2: the 3D view', () => {
  const open = useWorkbenches();

  it('a press held where no menu is offered stays a press: held on a plane with Sketch armed, its lift starts the sketch', async () => {
    const bench = await open('tablet', EMPTY);
    await bench.press(bench.finger, 'Sketch');
    await bench.page.locator(SKETCH_PANEL).waitFor({ state: 'visible' });
    // The XY plane's quad, as the tap of the baseline has it, held well past a long press.
    await bench.finger.longPress(880, 480, 700);
    expect(await bench.menuItems()).toEqual([]);
    await eventually(() => bench.statements(/sketch\(/)).toEqual(["sketch('xy', () => {"]);
    await eventually(() => bench.inSketch()).toBe(true);
  });
});

describe('flagged by phase 5: pen mode and the drawing buffer', () => {
  const open = useWorkbenches();
  const pressed = (bench: Workbench) => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed');
  const saved = async (bench: Workbench) => (await (await fetch(`${bench.server.url}/api/preferences`)).json()).penMode as string;
  const reload = async (bench: Workbench) => {
    await bench.page.reload({ waitUntil: 'load' });
    await bench.page.locator('#fluidcad-scene canvas').first().waitFor({ state: 'visible' });
    await bench.loadModel(BOX);
    await bench.cameraAtRest();
  };

  it('keeps pen mode as it was switched, off or on, when the page is loaded again', async () => {
    const bench = await open('tablet', BOX);
    expect(await saved(bench)).toBe('auto');
    await bench.pen.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await eventually(() => pressed(bench)).toBe('true');
    // On by itself is not a choice: nothing is saved for it.
    expect(await saved(bench)).toBe('auto');

    // Switched off: the next page leaves fingers their taps, whatever the pen does.
    await bench.press(bench.finger, 'Pen mode');
    await eventually(() => pressed(bench)).toBe('false');
    await eventually(() => saved(bench)).toBe('off');
    await reload(bench);
    await bench.pen.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
    expect(await pressed(bench)).toBe('false');
    await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
    await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);

    // Switched on: the next page starts with it on and its button showing, before any pen.
    // Off or on, the button keeps its name; `aria-pressed` says which.
    await bench.press(bench.finger, 'Pen mode');
    await eventually(() => pressed(bench)).toBe('true');
    await eventually(() => saved(bench)).toBe('on');
    await reload(bench);
    await eventually(() => pressed(bench)).toBe('true');
    await bench.finger.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
    expect(await throughout(800, () => bench.selection(), (now) => now.length === 0)).toEqual([]);
  });

  it('ignores a finger that lands as the pen lifts, and lets one that comes later turn the view', async () => {
    const bench = await open('tablet', BOX);
    await bench.pen.tap(BOX_AT.empty.x, BOX_AT.empty.y);
    await eventually(() => pressed(bench)).toBe('true');
    const before = (await bench.cameraAtRest()).position;

    // The pen lifts and the hand that held it comes down at once: nothing turns.
    await bench.pen.tap(BOX_AT.empty.x, BOX_AT.empty.y);
    await bench.finger.drag(700, 600, 800, 650);
    expectSameView((await bench.cameraAtRest()).position, before);

    // Well after the pen has gone, the same drag turns the view.
    await sleep(700);
    await bench.finger.drag(700, 600, 800, 650);
    expect((await bench.cameraAtRest()).position).not.toEqual(before);
  });

  it('in pen mode a finger drags no sketch geometry: its drag on a line\'s end slides the sketch', async () => {
    const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE);
    await bench.pen.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
    await eventually(() => pressed(bench)).toBe('true');
    await sleep(700);
    const lines = () => bench.statements(/line\(/);
    const untouched = lines();
    const before = (await bench.cameraAtRest()).position;
    await bench.finger.drag(SKETCH_AT.lineEnd.x, SKETCH_AT.lineEnd.y, SKETCH_AT.lineEnd.x + 60, SKETCH_AT.lineEnd.y - 50, { steps: 8 });
    expect((await bench.cameraAtRest()).position).not.toEqual(before);
    expect(await throughout(1000, lines, (now) => now.join() === untouched.join())).toEqual(untouched);
  });

  it('draws the desk\'s view at the screen\'s own pixel ratio, and at the cap when the address names one', async () => {
    const bench = await open('desk', BOX, { deviceScaleFactor: 2 });
    const buffer = () => bench.page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('#fluidcad-scene canvas')!;
      return { ratio: canvas.width / canvas.clientWidth, dpr: devicePixelRatio };
    });
    expect(await buffer()).toEqual({ ratio: 2, dpr: 2 });

    await bench.page.goto(`${bench.server.url}/?pixelRatioCap=1`, { waitUntil: 'load' });
    await bench.page.locator('#fluidcad-scene canvas').first().waitFor({ state: 'visible' });
    await bench.loadModel(BOX);
    expect(await buffer()).toEqual({ ratio: 1, dpr: 2 });
  });

  it('holds a tablet denser than 2 to a ratio of 2', async () => {
    const bench = await open('tablet', BOX, { deviceScaleFactor: 3 });
    expect(await bench.page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('#fluidcad-scene canvas')!;
      return { ratio: canvas.width / canvas.clientWidth, dpr: devicePixelRatio };
    })).toEqual({ ratio: 2, dpr: 3 });
  });
});

describe('flagged by phase 2: an assembly by finger', () => {
  const open = useWorkbenches();

  /** A page on the two blocks, and the reading of what the assembly's file says of `b`. */
  async function assembly(device: 'tablet' | 'desk' = 'tablet') {
    const bench = await open(device, EMPTY);
    const file = await bench.loadProject(TWO_BLOCKS.files, TWO_BLOCKS.entry);
    const b = () => fs.readFileSync(file, 'utf8').split('\n').find((line) => line.startsWith('const b ='))!;
    return { bench, b };
  }
  const chipsUp = (bench: Workbench) => bench.page.evaluate(() => [...document.querySelectorAll('[data-ref="touch-chips"]')]
    .filter((row) => row.getClientRects().length > 0)
    .flatMap((row) => [...row.querySelectorAll('button')].filter((chip) => chip.getClientRects().length > 0).map((chip) => chip.textContent!.trim())));
  const B_AS_WRITTEN = "const b = insert(block).name('b').translate(0, 60, 0);";

  it('a tap selects a block\'s face and stands the move handle on it, with Snap as a chip', async () => {
    const { bench, b } = await assembly();
    await bench.finger.tap(TWO_BLOCKS_AT.topOfB.x, TWO_BLOCKS_AT.topOfB.y);
    await eventually(() => bench.selection()).toEqual(['Plane', 'Area', '1200.00 mm²']);
    // Snap from the start, to be latched before the drag it applies to;
    // Cancel joins it once there is a drag or an open value to cancel
    // (tests/gizmo-pointers.test.ts).
    await eventually(() => chipsUp(bench)).toEqual(['Snap']);
    expect(b()).toBe(B_AS_WRITTEN);
  });

  it('shows a mouse the same handle with no chips', async () => {
    const { bench } = await assembly('desk');
    await bench.mouse.click(TWO_BLOCKS_AT.topOfB.x, TWO_BLOCKS_AT.topOfB.y);
    await eventually(() => bench.selection()).toEqual(['Plane', 'Area', '1200.00 mm²']);
    await sleep(A_BEAT);
    expect(await chipsUp(bench)).toEqual([]);
  });

  it('one finger dragged on a block moves the block and not the view', async () => {
    const { bench, b } = await assembly();
    const before = (await bench.cameraAtRest()).position;
    await bench.finger.drag(TWO_BLOCKS_AT.sideOfB.x, TWO_BLOCKS_AT.sideOfB.y, TWO_BLOCKS_AT.sideOfB.x + 90, TWO_BLOCKS_AT.sideOfB.y + 60, { steps: 10 });
    await eventually(b).not.toBe(B_AS_WRITTEN);
    expect(b()).toMatch(/^const b = insert\(block\)\.name\('b'\)\.translate\(/);
    expectSameView((await bench.cameraAtRest()).position, before);
  });

  it('two fingers that start on a block move the view and not the block', async () => {
    const { bench, b } = await assembly();
    const before = await bench.picture();
    await bench.finger.twoFingerPan(TWO_BLOCKS_AT.sideOfB.x, TWO_BLOCKS_AT.sideOfB.y, 90, 60);
    await bench.cameraAtRest();
    // Both blocks slid: the one the fingers were not on moved as well.
    expect(changedPixels(before, await bench.picture(), { left: 320, top: 400, right: 640, bottom: 660 })).toBeGreaterThan(2000);
    expect(await throughout(1000, b, (now) => now === B_AS_WRITTEN)).toBe(B_AS_WRITTEN);
  });

  it('in pen mode a finger moves no block: its drag on one turns the view', async () => {
    const { bench, b } = await assembly();
    await bench.pen.tap(TWO_BLOCKS_AT.empty.x, TWO_BLOCKS_AT.empty.y);
    await eventually(() => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed')).toBe('true');
    await sleep(700);
    const before = (await bench.cameraAtRest()).position;
    await bench.finger.drag(TWO_BLOCKS_AT.sideOfB.x, TWO_BLOCKS_AT.sideOfB.y, TWO_BLOCKS_AT.sideOfB.x + 90, TWO_BLOCKS_AT.sideOfB.y + 60, { steps: 10 });
    expect((await bench.cameraAtRest()).position).not.toEqual(before);
    expect(await throughout(1000, b, (now) => now === B_AS_WRITTEN)).toBe(B_AS_WRITTEN);
  });

  it('a press held on a block while a mate is being picked opens no menu, and picks as a tap does', async () => {
    const picked = async (hold: boolean) => {
      const { bench } = await assembly();
      await bench.press(bench.finger, 'Fastened mate');
      await sleep(600);
      const dialog = () => bench.page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.fluidcad-dialog-column')]
        .filter((column) => column.getClientRects().length > 0).map((column) => column.innerText.replace(/\s+/g, ' ').trim()).join(' | '));
      const before = await dialog();
      if (hold) {
        await bench.finger.longPress(TWO_BLOCKS_AT.topOfB.x, TWO_BLOCKS_AT.topOfB.y, 700);
        expect(await bench.menuItems()).toEqual([]);
      } else {
        await bench.finger.tap(TWO_BLOCKS_AT.topOfB.x, TWO_BLOCKS_AT.topOfB.y);
      }
      await sleep(800);
      const after = await dialog();
      await bench.close();
      return { before, after };
    };
    const tapped = await picked(false);
    const held = await picked(true);
    // The tap picked something: the dialog says so.
    expect(tapped.after).not.toBe(tapped.before);
    expect(held.before).toBe(tapped.before);
    expect(held.after).toBe(tapped.after);
  });
});
