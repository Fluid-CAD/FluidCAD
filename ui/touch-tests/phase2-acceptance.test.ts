import { describe, expect, it } from 'vitest';
import { BOX, BOX_AT } from './models.ts';
import { changedPixels } from './png.ts';
import { sleep } from './pointers.ts';
import { BOX_READS, clearSelection, selectsAFace } from './scenarios.ts';
import { eventually, useWorkbenches } from './suite.ts';
import { throughout, type Workbench } from './workbench.ts';

/**
 * Phase 2 of the touch and pen plan, as assertions: the 3D view reads taps,
 * long presses and the highlight of a press from pointer events, and the
 * camera waits behind a gate, so that a tap never moves the view and the pen
 * and the fingers each have a role. Written from the plan's verification
 * sentence (`reports/FluidCAD touch and pen usability.md`, "Phases 2 and 3:
 * the input layer").
 *
 * The README lists, test by test, what a build from before phase 2 did. A
 * few of these held then as well: they pin what the gate must not break.
 */

/** The patch of the top face a highlight is looked for in, clear of the hole and of the edges. */
const TOP_FACE_PATCH = {
  left: BOX_AT.topFace.x - 20,
  top: BOX_AT.topFace.y - 20,
  right: BOX_AT.topFace.x + 19,
  bottom: BOX_AT.topFace.y + 19,
};
/** Its 1600 pixels all change when the face is lit, and next to none when it is not. */
const LIT = 1200;
const UNLIT = 40;

/** An item the selection menu offers for the box's top face. */
const MENU_ITEM = 'Extrude Side Faces (4)';

/** How long the page is kept busy by `tapsWhileThePageIsFrozen`: well past the 400 ms a long press takes. */
const FREEZE_MS = 700;

/**
 * A 70 ms tap whose landing the page hears and whose lift it cannot, being
 * busy with one long task from then on, as a slow tablet is with a heavy
 * model. Checks that it went so: the finger was down for a tap's time, and
 * the page heard it lift only once it was free again.
 */
async function tapsWhileThePageIsFrozen(bench: Workbench, x: number, y: number): Promise<void> {
  type Heard = { landed: number; lifted: number; lateBy: number };
  await bench.page.evaluate((ms) => {
    const page = window as unknown as { __frozenTap?: Promise<Heard> };
    page.__frozenTap = new Promise((resolve) => {
      window.addEventListener('pointerdown', (down) => {
        window.addEventListener('pointerup', (up) => {
          resolve({ landed: down.timeStamp, lifted: up.timeStamp, lateBy: performance.now() - up.timeStamp });
        }, { capture: true, once: true });
        // In the next frame, once every listener has had the landing. Not in a
        // timer: Chromium holds those back for a moment after a finger lands,
        // and the lift would be heard first.
        requestAnimationFrame(() => {
          const until = performance.now() + ms;
          while (performance.now() < until) { /* busy */ }
        });
      }, { capture: true, once: true });
    });
  }, FREEZE_MS);
  await bench.finger.tap(x, y, 70);
  const heard = await bench.page.evaluate(() => (window as unknown as { __frozenTap: Promise<Heard> }).__frozenTap);
  expect(heard.lifted - heard.landed, 'ms the finger was down').toBeLessThan(400);
  expect(heard.lateBy, 'ms the page heard the lift late').toBeGreaterThan(300);
}

/**
 * A 70 ms tap whose lift the browser hands on late, as it does on a busy
 * machine while the page itself keeps time: the lift, and the click after it,
 * are held back on their way into the page until `meanwhile` is over, and
 * arrive then with the time they happened at.
 */
async function tapsWithTheLiftHeardLate(bench: Workbench, x: number, y: number, meanwhile: () => Promise<void>): Promise<void> {
  await bench.page.evaluate(() => {
    const held: { event: PointerEvent; target: EventTarget }[] = [];
    // Ahead of every listener of the app's: those of a press join the window as it lands.
    const holdBack = (event: Event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      held.push({ event: event as PointerEvent, target: event.target! });
    };
    window.addEventListener('pointerup', holdBack, true);
    window.addEventListener('click', holdBack, true);
    (window as unknown as { __letTheLiftIn?: () => string[] }).__letTheLiftIn = () => {
      window.removeEventListener('pointerup', holdBack, true);
      window.removeEventListener('click', holdBack, true);
      return held.map(({ event, target }) => {
        const { pointerId, pointerType, isPrimary, clientX, clientY, button, buttons, detail } = event;
        const again = new PointerEvent(event.type, {
          bubbles: true, cancelable: true, composed: true, view: window,
          pointerId, pointerType, isPrimary, clientX, clientY, button, buttons, detail,
        });
        Object.defineProperty(again, 'timeStamp', { value: event.timeStamp });
        target.dispatchEvent(again);
        return event.type;
      });
    };
  });
  await bench.finger.tap(x, y, 70);
  await meanwhile();
  const heard = await bench.page.evaluate(() => (window as unknown as { __letTheLiftIn: () => string[] }).__letTheLiftIn());
  expect(heard).toEqual(['pointerup', 'click']);
}

describe('phase 2: with a finger', () => {
  const open = useWorkbenches();

  describe('picking', () => {
    it('takes the edge from the finger\'s whole reach: on it, 8 px and 12 px beside it, and the face from 13 px', async () => {
      const bench = await open('tablet', BOX);
      // The mouse baseline's table (0, 2, 4 px the edge; 5 px the face) with
      // a fingertip's radius in the mouse's place.
      for (const [off, reads] of [
        [0, BOX_READS.frontEdge], [4, BOX_READS.frontEdge], [8, BOX_READS.frontEdge], [12, BOX_READS.frontEdge],
        [13, BOX_READS.rightFace], [20, BOX_READS.rightFace],
      ] as const) {
        await bench.finger.tap(BOX_AT.frontEdge.x + off, BOX_AT.frontEdge.y);
        await eventually(() => bench.selection()).toEqual(reads);
        await clearSelection(bench, bench.finger);
      }
    });

    it('leaves the camera exactly where it was when a tap slides 6 px, and still selects', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.cameraAtRest();
      await bench.finger.driftingTap(BOX_AT.topFace.x, BOX_AT.topFace.y, 6);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
      // Not "about where": the camera never heard of the tap.
      expect((await bench.cameraAtRest()).position).toEqual(before.position);
    });

    it('turns the view, and selects nothing, once the finger has slid past its slop', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.cameraAtRest();
      await bench.finger.driftingTap(BOX_AT.topFace.x, BOX_AT.topFace.y, 30, 4);
      expect((await bench.cameraAtRest()).position).not.toEqual(before.position);
      expect(await bench.selection()).toEqual([]);
    });
  });

  describe('the highlight of a press', () => {
    it('lights the face under a resting finger before it lifts, and takes the light off when the press is taken away', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.picture();
      await bench.finger.down(BOX_AT.topFace.x, BOX_AT.topFace.y);
      await eventually(async () => changedPixels(before, await bench.picture(), TOP_FACE_PATCH, 12)).toBeGreaterThan(LIT);
      // Shown, not chosen.
      expect(await bench.selection()).toEqual([]);
      await bench.finger.cancel();
      await eventually(async () => changedPixels(before, await bench.picture(), TOP_FACE_PATCH, 12)).toBeLessThan(UNLIT);
      expect(await bench.selection()).toEqual([]);
    });

    it('leaves nothing lit on a face that a second tap has taken back out of the selection', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.picture();
      await selectsAFace(bench, bench.finger);
      expect(changedPixels(before, await bench.picture(), TOP_FACE_PATCH, 12)).toBeGreaterThan(LIT);
      // Longer than the gap that makes two taps a double tap.
      await sleep(600);
      await bench.finger.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
      await eventually(() => bench.selection()).toEqual([]);
      // The face is as it was before it was ever touched: a deselected face
      // that stayed lit would read as still selected.
      await eventually(async () => changedPixels(before, await bench.picture(), TOP_FACE_PATCH, 12)).toBeLessThan(UNLIT);
    });
  });

  describe('press and hold', () => {
    it('opens the selection menu for a finger held 600 ms on a face, with no contextmenu event; the lift neither selects nor turns the view', async () => {
      const bench = await open('tablet', BOX);
      const before = await bench.cameraAtRest();
      await bench.recordEvents();
      await bench.finger.down(BOX_AT.topFace.x, BOX_AT.topFace.y);
      await sleep(600);
      // Open while the finger is still down.
      await eventually(() => bench.menuItems()).toContain(MENU_ITEM);
      // The finger moves on before it lifts: a spent press turns nothing.
      await bench.finger.move(BOX_AT.topFace.x + 40, BOX_AT.topFace.y + 30);
      await sleep(60);
      await bench.finger.up();
      const seen = (await bench.events()).map((event) => event.type);
      expect(seen).toContain('pointerdown');
      expect(seen).not.toContain('contextmenu');
      // The menu outlives the lift, nothing was selected by it…
      expect(await throughout(800, async () => ({ menu: (await bench.menuItems()).includes(MENU_ITEM), selection: await bench.selection() }),
        (now) => now.menu && now.selection.length === 0)).toEqual({ menu: true, selection: [] });
      // …and the view is where it was.
      expect((await bench.cameraAtRest()).position).toEqual(before.position);
      // The menu works: its item selects what it names.
      await bench.press(bench.finger, MENU_ITEM);
      await eventually(async () => (await bench.selection()).join(' ')).toContain('7800.00 mm²');
    });

    it('takes a short tap for a tap where the page froze before it could hear the lift: the face is selected, and no menu opens', async () => {
      const bench = await open('tablet', BOX);
      await tapsWhileThePageIsFrozen(bench, BOX_AT.topFace.x, BOX_AT.topFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
      expect(await throughout(600, () => bench.menuItems(), (items) => items.length === 0)).toEqual([]);
    });

    it('takes a short tap on a button for a tap where the page froze: the Feature tree button closes the tree and opens it again', async () => {
      const bench = await open('tablet', BOX);
      const button = await bench.controlOnScreen('Feature tree');
      const isOpen = async () => (await bench.tree()).column !== null;
      expect(await isOpen()).toBe(true);
      await tapsWhileThePageIsFrozen(bench, button.x, button.y);
      await eventually(isOpen).toBe(false);
      await tapsWhileThePageIsFrozen(bench, button.x, button.y);
      await eventually(isOpen).toBe(true);
    });

    it('takes the menu back where a tap\'s lift is heard only after it opened: the face is selected, and the menu is gone', async () => {
      const bench = await open('tablet', BOX);
      await tapsWithTheLiftHeardLate(bench, BOX_AT.topFace.x, BOX_AT.topFace.y, async () => {
        await eventually(() => bench.menuItems()).toContain(MENU_ITEM);
      });
      await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
      expect(await throughout(600, () => bench.menuItems(), (items) => items.length === 0)).toEqual([]);
    });

    it('gives a button its tap back where the lift is heard only after its tooltip showed: the Feature tree button closes the tree', async () => {
      const bench = await open('tablet', BOX);
      const button = await bench.controlOnScreen('Feature tree');
      const tooltips = () => bench.page.locator('.tooltip-open').count();
      expect((await bench.tree()).column).not.toBeNull();
      await tapsWithTheLiftHeardLate(bench, button.x, button.y, async () => {
        await eventually(tooltips).toBe(1);
      });
      await eventually(async () => (await bench.tree()).column).toBeNull();
      expect(await tooltips()).toBe(0);
    });

    it('keeps a press held on empty space a press: nothing opens, and its lift still clears the selection', async () => {
      const bench = await open('tablet', BOX);
      await selectsAFace(bench, bench.finger);
      await bench.finger.longPress(BOX_AT.empty.x, BOX_AT.empty.y, 700);
      await eventually(() => bench.selection()).toEqual([]);
      expect(await bench.menuItems()).toEqual([]);
    });
  });

  describe('two fingers', () => {
    it('starts a two-finger slide without a jump, and loses none of the travel to a dead zone', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      const a = { x: 860, y: 650, id: 0 };
      const b = { x: 940, y: 650, id: 1 };
      // The first finger drifts inside its slop before the second lands.
      await bench.finger.touch('touchStart', [a]);
      await sleep(40);
      await bench.finger.touch('touchMove', [{ ...a, x: a.x + 4, y: a.y + 3 }]);
      await sleep(40);
      await bench.finger.touch('touchStart', [{ ...a, x: a.x + 4, y: a.y + 3 }, b]);
      // Both down, neither moving: the model has not moved either.
      const landed = (await bench.modelBounds())!;
      for (const side of ['top', 'right', 'bottom'] as const) {
        expect(Math.abs(landed[side] - before[side]), `${side} of the model as the second finger lands`).toBeLessThanOrEqual(1);
      }
      // 100 px to the left, together.
      for (let step = 1; step <= 10; step++) {
        await bench.finger.touch('touchMove', [{ ...a, x: a.x + 4 - 10 * step, y: a.y + 3 }, { ...b, x: b.x - 10 * step }]);
        await sleep(20);
      }
      await sleep(60);
      await bench.finger.up();
      const after = (await bench.modelBounds())!;
      expect(landed.right - after.right).toBeGreaterThanOrEqual(96);
      expect(landed.right - after.right).toBeLessThanOrEqual(104);
      // Two fingers select nothing.
      expect(await bench.selection()).toEqual([]);
    });

    it('starts a pinch without a jump, and zooms from the first pixels the fingers spread', async () => {
      const bench = await open('tablet', BOX);
      const before = (await bench.modelBounds())!;
      const y = 460;
      await bench.finger.touch('touchStart', [{ x: 520, y, id: 0 }]);
      await sleep(40);
      await bench.finger.touch('touchStart', [{ x: 520, y, id: 0 }, { x: 720, y, id: 1 }]);
      const landed = (await bench.modelBounds())!;
      for (const side of ['top', 'right', 'bottom'] as const) {
        expect(Math.abs(landed[side] - before[side]), `${side} of the model as the second finger lands`).toBeLessThanOrEqual(1);
      }
      // 6 px apart further: inside a tap's slop, and already a zoom.
      await bench.finger.touch('touchMove', [{ x: 517, y, id: 0 }, { x: 723, y, id: 1 }]);
      await sleep(60);
      const spread = (await bench.modelBounds())!;
      expect(spread.bottom - spread.top).toBeGreaterThan(landed.bottom - landed.top);
      await bench.finger.up();
    });
  });
});

describe('phase 2: a pen and fingers together', () => {
  const open = useWorkbenches();

  it('shows no pen mode button until a pen has touched the screen', async () => {
    const bench = await open('tablet', BOX);
    await selectsAFace(bench, bench.finger);
    expect(await bench.control('Pen mode')).toBeNull();
    // A pen above the glass is not a contact either.
    await bench.pen.hover(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
    await sleep(200);
    expect(await bench.control('Pen mode')).toBeNull();
  });

  it('after a pen has tapped, a finger\'s tap selects nothing and its drag still turns the view; the Pen mode button gives fingers their taps back', async () => {
    const bench = await open('tablet', BOX);
    await bench.pen.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);

    // The mode shows itself, pressed, and is big enough for a finger.
    const button = await bench.controlOnScreen('Pen mode');
    expect(button.height).toBeGreaterThanOrEqual(32);
    const pressed = () => bench.page.locator('[data-role="pen-mode"]').getAttribute('aria-pressed');
    expect(await pressed()).toBe('true');

    // A finger's tap on another face: nothing is added, nothing is cleared.
    await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
    expect(await throughout(800, () => bench.selection(), (now) => now.join() === BOX_READS.topFace.join())).toEqual(BOX_READS.topFace);
    await bench.finger.tap(BOX_AT.empty.x, BOX_AT.empty.y);
    expect(await throughout(800, () => bench.selection(), (now) => now.join() === BOX_READS.topFace.join())).toEqual(BOX_READS.topFace);
    // Nor does resting it open a menu.
    await bench.finger.longPress(BOX_AT.rightFace.x, BOX_AT.rightFace.y, 700);
    expect(await bench.menuItems()).toEqual([]);

    // Switched off with the button, by the finger itself: its tap selects again.
    await bench.finger.tap(button.x, button.y);
    await eventually(pressed).toBe('false');
    await bench.finger.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
    await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);

    // And back on: the finger navigates, and only navigates.
    await bench.finger.tap(button.x, button.y);
    await eventually(pressed).toBe('true');
    const before = await bench.cameraAtRest();
    await bench.finger.drag(700, 600, 800, 650);
    expect((await bench.cameraAtRest()).position).not.toEqual(before.position);
    expect(await bench.selection()).toEqual(BOX_READS.topAndRightFace);
  });

  it('a pen\'s tap that slides 6 px leaves the camera where it was, and its drag turns the view', async () => {
    const bench = await open('tablet', BOX);
    const before = await bench.cameraAtRest();
    const { x, y } = BOX_AT.empty;
    await bench.pen.hover(x, y);
    await bench.pen.down(x, y);
    await sleep(30);
    await bench.pen.move(x + 4, y + 3);
    await sleep(30);
    await bench.pen.move(x + 6, y + 4);
    await sleep(30);
    await bench.pen.up(x + 6, y + 4);
    expect((await bench.cameraAtRest()).position).toEqual(before.position);
    await bench.pen.drag(x, y, x + 100, y + 50);
    expect((await bench.cameraAtRest()).position).not.toEqual(before.position);
  });

  it('opens the selection menu for a pen held still on a face, and the lift does not close it', async () => {
    const bench = await open('tablet', BOX);
    await bench.pen.hover(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await bench.pen.down(BOX_AT.topFace.x, BOX_AT.topFace.y);
    await sleep(600);
    await eventually(() => bench.menuItems()).toContain(MENU_ITEM);
    // To the browser this lift is a click, and a click outside the menu closes it.
    await bench.pen.up(BOX_AT.topFace.x, BOX_AT.topFace.y);
    expect(await throughout(800, () => bench.menuItems(), (items) => items.includes(MENU_ITEM))).toContain(MENU_ITEM);
    expect(await bench.selection()).toEqual([]);
  });
});
