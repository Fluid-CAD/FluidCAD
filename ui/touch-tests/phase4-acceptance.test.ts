import { describe, expect, it } from 'vitest';
import {
  BOX, BOX_AT, CIRCLE_SKETCH, CYLINDER, OPEN_SKETCH, SKETCH_AT, SKETCH_FOR_EVERY_CONSTRAINT, SKETCH_WITH_LINE_AND_CIRCLE,
} from './models.ts';
import { sleep, type Pointer } from './pointers.ts';
import {
  BAR_READS, BOX_READS, PICKS_FOR_EVERY_CONSTRAINT, dimensionsALine, extrudesTheSketch, filletsBothRims, opensTheNumpad, picksTheSet,
  selectsAFace, selectsAnEdgeAndARim,
} from './scenarios.ts';
import { A_BEAT, eventually, useWorkbenches } from './suite.ts';
import { CONSTRAINTS, type MeasuredControl, type Workbench } from './workbench.ts';

/**
 * Phase 4's verification sentence as assertions
 * (`reports/FluidCAD touch and pen usability.md`, "Phases 4 and 5: density,
 * then robustness"): the size census "under the touch density with a pass
 * mark of no control under 24 px and none of the listed primary controls
 * under 44", and the three layouts, 1180x820, 1024x768 and 820x1180.
 *
 * Every page here is opened in the comfortable density unless the test is
 * about which density a page takes; the baselines are all compact. The app's
 * own page is then in its tablet mode, which starts with the feature tree
 * closed: a test about the tree's rows or its column opens it first. What that
 * mode does by itself is in `tablet-mode-acceptance.test.ts`.
 *
 * Where a control falls short of the pass mark it is listed by name, with
 * what it measures and why it was left: the rule is not loosened, and a
 * control that joins the list, or leaves it, fails the test until the list
 * says so.
 */

const COMFORTABLE = { density: 'comfortable' } as const;

/** The three windows the plan names: a tablet on its side, a smaller one, and one held upright. */
const WINDOWS = [
  { name: '1180x820', width: 1180, height: 820, layout: 'wide' },
  { name: '1024x768', width: 1024, height: 768, layout: 'medium' },
  { name: '820x1180', width: 820, height: 1180, layout: 'medium' },
] as const;

interface Box { left: number; top: number; right: number; bottom: number }

/** How far two boxes lie over each other, px, across and down; zero either way when they do not. */
function overlap(a: Box | null, b: Box | null): { x: number; y: number } {
  if (!a || !b) {
    return { x: 0, y: 0 };
  }
  const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return x > 0 && y > 0 ? { x, y } : { x: 0, y: 0 };
}

/** Where the parts of the workspace that share the scene's edges are, in CSS px; null for one that is not showing. */
function layoutOf(bench: Workbench) {
  return bench.page.evaluate(() => {
    const box = (el: Element | null | undefined) => {
      if (!el || el.getClientRects().length === 0) {
        return null;
      }
      const rect = el.getBoundingClientRect();
      return { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) };
    };
    const showing = (selector: string) => [...document.querySelectorAll(selector)].find((el) => el.getClientRects().length > 0);
    return {
      window: { width: innerWidth, height: innerHeight },
      /** How wide the page itself is: the window's width unless something is laid out past its edge. */
      pageWidth: document.documentElement.scrollWidth,
      layout: document.documentElement.getAttribute('data-layout'),
      scene: box(document.querySelector('#fluidcad-scene')),
      /** The chips in the scene's bottom right corner: unit, grid, and in a sketch the coordinates. */
      statusRow: box(document.querySelector('[data-ref="bottom-right-row"]')),
      /** The docked feature dialog with what hangs under it (the statement it is about to write). */
      dialog: box(showing('.fluidcad-dialog-column')),
      constraintBar: box(document.querySelector('button[aria-label="Coincident"]')?.closest('.panel-bg')),
      /** The History column's own box. It runs to the bottom whatever it holds; its cards are what is seen. */
      history: box(document.querySelector('[data-ref="history-dots"]')?.closest('[class*="w-[220px]"], [class*="w-[270px]"]')),
      viewSphere: box([...document.querySelectorAll<HTMLElement>('#fluidcad-scene > div')].find((el) => el.style.width === '80px')),
      chipRows: [...document.querySelectorAll('[data-ref="touch-chips"]')]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => ({ name: el.getAttribute('aria-label') ?? '', box: box(el)! })),
      leftSlot: showing('[data-left-slot]')?.getAttribute('data-left-slot') ?? null,
    };
  });
}

/** The toolbar's tools as the strip holds them now: each with whether all of it is in sight and takes a press. */
function toolbarTools(bench: Workbench): Promise<{ name: string; reachable: boolean }[]> {
  return bench.page.evaluate(() => {
    const next = document.querySelector<HTMLElement>('button[aria-label="Scroll tools right"]')!;
    const bar = next.parentElement!.getBoundingClientRect();
    return [...next.parentElement!.querySelectorAll<HTMLButtonElement>('button')]
      .filter((button) => !/^Scroll tools/.test(button.getAttribute('aria-label') ?? '') && button.getClientRects().length > 0)
      .map((button) => {
        const rect = button.getBoundingClientRect();
        const at = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          name: (button.getAttribute('aria-label') || button.title || button.textContent!.trim()).replace(/\s+/g, ' '),
          // A disabled tool takes no press anywhere: in sight is all it can be.
          reachable: rect.left >= bar.left && rect.right <= bar.right && (button.disabled || (at !== null && button.contains(at))),
        };
      });
  });
}

function shows(bench: Workbench, name: string): Promise<boolean> {
  return bench.page.evaluate((label) => {
    const el = document.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
    return el !== null && el.getClientRects().length > 0;
  }, name);
}

/** One line a control: what the lists below are written in. */
function measured(control: MeasuredControl): string {
  const hit = control.hit ? `${control.hit.width}x${control.hit.height}` : 'none';
  return `${control.name}: ${control.width}x${control.height}, takes a press over ${hit}`;
}

/** A name without what changes from one row or model to the next. */
function kindOf(control: MeasuredControl): string {
  return control.name.replace(/: .*$/, '').replace(/\d+/g, 'N');
}

/** The controls a finger is asked to press in sight now: not the hidden, not what only a hover shows. */
async function inSight(bench: Workbench): Promise<MeasuredControl[]> {
  return (await bench.controlSizes()).filter((control) => control.region !== 'offscreen' && control.opacity > 0);
}

/**
 * The primary controls of the plan's pass mark, by where they are: the
 * toolbar's tools, the rail's buttons, a panel row's actions, a dialog's
 * buttons, the constraint bar's buttons and a tab's close button.
 */
function isPrimary(control: MeasuredControl): boolean {
  if (control.tag !== 'button') {
    return false;
  }
  return control.part === 'tab' || control.part === 'dialog' || control.part === 'history-row' || control.part === 'constraints'
    || (control.part === null && (control.region === 'toolbar' || control.region === 'rail'));
}

/**
 * Smaller than `px` where it is pressed: by what takes a press for it, and
 * by its box when nothing does (a disabled button). A tool of the toolbar
 * goes by its box too: the last one of a page lies half under the arrow
 * that pages the strip, and is paged into reach before it is pressed (the
 * layout tests below reach every tool).
 */
function shortOf(control: MeasuredControl, px: number): boolean {
  const inStrip = control.region === 'toolbar' && control.part === null;
  const width = inStrip ? control.width : control.hit?.width ?? control.width;
  const height = inStrip ? control.height : control.hit?.height ?? control.height;
  return Math.min(width, height) < px;
}

/** How many rows of buttons a constraint bar of this height has. */
function rowsOf(bar: Box): number {
  return Math.round((bar.bottom - bar.top) / 46);
}

describe('phase 4: touch density and tablet layout', () => {
  const open = useWorkbenches();

  /**
   * A sketch at the comfortable density with two crossing lines picked, which
   * shows the constraint bar at its widest (seven buttons), in a window of
   * this size with the feature tree open. The lines are picked at the size
   * the coordinates of `models.ts` are for, before the window takes its own.
   *
   * @param on A page that has the sketch open at that size already, its tree closed.
   */
  async function widestBarBesideTheTree(viewport: { width: number; height: number }, on?: Workbench): Promise<Workbench> {
    const bench = on ?? await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
    const widest = PICKS_FOR_EVERY_CONSTRAINT[0];
    await picksTheSet(bench, bench.finger, widest);
    await bench.resize(viewport);
    await bench.openTree(bench.finger);
    expect(await bench.constraintButtons()).toEqual(widest.allow);
    return bench;
  }

  describe('which density a page takes', () => {
    it('Automatic is comfortable on a tablet and compact on a desk', async () => {
      const tablet = await open('tablet', BOX, { density: 'auto' });
      expect(await tablet.density()).toBe('comfortable');
      await tablet.close();
      const desk = await open('desk', BOX, { density: 'auto' });
      expect(await desk.density()).toBe('compact');
    });

    it('Settings switches it at once, and it is still the saved one after the page is loaded again', async () => {
      const bench = await open('desk', BOX, { density: 'auto' });
      expect(await bench.density()).toBe('compact');
      const dotsOf = async () => (await bench.historyRow('Extrude 1')).buttons.find((button) => /^Feature actions/.test(button.name))!;
      const dotsBefore = await dotsOf();

      await bench.press(bench.mouse, 'Settings');
      await bench.page.locator('#settings-ui-density').selectOption('comfortable');
      await bench.page.locator('[data-ref="save"]:visible').click();
      await eventually(() => bench.density()).toBe('comfortable');
      // The tree nobody had opened or closed goes by the density's own
      // default, and is closed now. Opened, it has the same button in the
      // same row, a finger's size.
      await eventually(() => bench.historyRows()).toEqual([]);
      // (Saved, the settings stay up until they are closed.)
      await bench.press(bench.mouse, 'Cancel');
      await bench.page.locator('#settings-ui-density').waitFor({ state: 'hidden' });
      await bench.openTree(bench.mouse);
      await eventually(async () => (await dotsOf()).height).toBeGreaterThanOrEqual(44);
      expect(dotsBefore.height).toBeLessThan(24);
      await eventually(async () => (await (await fetch(`${bench.server.url}/api/preferences`)).json()).uiDensity).toBe('comfortable');

      // A desk left to itself is compact: comfortable after a reload is the
      // saved preference, which the server also writes into the page it sends.
      expect(await (await fetch(bench.server.url)).text()).toContain('data-density="comfortable"');
      await bench.page.reload({ waitUntil: 'load' });
      await bench.page.locator('#fluidcad-scene canvas').first().waitFor({ state: 'visible' });
      expect(await bench.density()).toBe('comfortable');
      await bench.controlOnScreen('Extrude');
      expect(await bench.historyRows()).toEqual([]);
      // And it stays once the saved preferences have arrived.
      await sleep(1000);
      expect(await bench.density()).toBe('comfortable');
    });
  });

  describe('the size census under the comfortable density', () => {
    /** Taken once and read by every test of the group: it is a list of sizes, and goes through half a dozen states of the page. */
    let taken: Promise<MeasuredControl[]> | null = null;
    const census = () => (taken ??= takeCensus());
    /** The census is taken inside whichever test asks first. */
    const TIMEOUT = 150_000;

    /**
     * What is on screen in each of the states a part is made in: the model
     * with the feature tree open and with a feature dialog; a sketch with a
     * line picked, with a tool armed, with its coordinates typed into, with a
     * dimension's value on the numpad and with a dimension picked; and the
     * constraint bar under every set of picks it has a button for, since it
     * shows no button the picks do not allow.
     */
    async function takeCensus(): Promise<MeasuredControl[]> {
      const model = await open('tablet', BOX, COMFORTABLE);
      await model.openTree(model.finger);
      const rows = await inSight(model);
      await model.press(model.finger, 'Extrude');
      await model.page.locator('#fluidcad-extrude-panel').waitFor({ state: 'visible' });
      await sleep(A_BEAT);
      rows.push(...(await inSight(model)).filter((control) => control.part === 'dialog'));
      await model.close();

      const sketch = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
      await sketch.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
      await eventually(() => sketch.enabledConstraints()).toContain('Horizontal');
      rows.push(...(await inSight(sketch)).filter((control) => control.part !== 'history-row' && control.region !== 'topbar' && control.region !== 'rail'));
      await sketch.finger.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
      const onlyByHand = async () => (await inSight(sketch)).filter((control) => ['chips', 'status', 'numpad', 'hand-circle'].includes(control.part ?? ''));
      // A tool armed: its chips, and the coordinate pill as a readout.
      await sketch.press(sketch.finger, 'Line');
      await sleep(A_BEAT);
      rows.push(...await onlyByHand());
      // The pill typed into, with a name in it that P can declare.
      await sketch.press(sketch.finger, 'Type the coordinates');
      await sketch.page.keyboard.type('w=5');
      await sketch.controlOnScreen('P');
      rows.push(...await onlyByHand());
      // The pill's cross is Escape: it lets go of the tool too.
      await sketch.press(sketch.finger, 'Cancel (Escape)');
      await eventually(() => sketch.control('Type the coordinates')).toBeNull();
      // A dimension's value, on the numpad; then the dimension picked.
      await sketch.finger.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
      await eventually(() => sketch.enabledConstraints()).toEqual(BAR_READS.line);
      await sketch.press(sketch.finger, 'Dimension');
      await sleep(A_BEAT);
      await sketch.finger.tap(430, 560);
      await opensTheNumpad(sketch, sketch.finger, '30');
      rows.push(...await onlyByHand());
      await sketch.pressKeys(sketch.finger, ['4', '5']);
      await sketch.press(sketch.finger, 'Confirm (Enter)');
      await eventually(() => sketch.statements(/distance\(/)).toHaveLength(1);
      await sleep(A_BEAT);
      await sketch.finger.tap(430, 560);
      await sketch.controlOnScreen('Edit value');
      rows.push(...await onlyByHand());
      // The circles a pen and a free camera bring.
      await sketch.press(sketch.finger, 'Lock camera');
      await sketch.controlOnScreen('Look straight at the sketch (N)');
      await sketch.pen.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y - 440);
      await sketch.controlOnScreen('Pen mode');
      rows.push(...await onlyByHand());
      await sketch.close();

      const picks = await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
      for (const set of PICKS_FOR_EVERY_CONSTRAINT) {
        await picksTheSet(picks, picks.finger, set);
        rows.push(...(await inSight(picks)).filter((control) => control.part === 'constraints'));
      }
      return rows;
    }

    it('shows no control with a side under 24 px', async () => {
      const small = (await census())
        // The mark drawn on the rollback handle is a part of the handle, which is the control.
        .filter((control) => control.name !== 'timeline-breakpoint-grip')
        .filter((control) => Math.min(control.width, control.height) < 24);
      expect([...new Set(small.map(kindOf))].sort()).toEqual([]);
    }, TIMEOUT);

    it('gives what only a finger or a pen is shown 44 px too: the on-screen keys, the numpad, the two circles under the view sphere, and the fields and buttons of the coordinate pill', async () => {
      const controls = (await census()).filter((control) => ['chips', 'status', 'numpad', 'hand-circle'].includes(control.part ?? ''));
      const names = controls.map((control) => control.name);
      const namesOf = (part: MeasuredControl['part']) => [...new Set(controls.filter((control) => control.part === part).map((control) => control.name))].sort();
      // The armed Line tool's three and the picked dimension's one; the
      // pill's key, its two fields and its P; the grid's value and lock, and
      // the unit; every key of the numpad; both circles.
      expect(namesOf('chips')).toEqual([/^Cancel the shape/, /^Draw free/, /^Keep the size open/, /^Type a new value/].map((name) => expect.stringMatching(name)));
      expect(names).toEqual(expect.arrayContaining(['Type the coordinates', 'P', 'Click to set the grid spacing']));
      expect(controls.filter((control) => control.tag === 'input').length).toBeGreaterThanOrEqual(2);
      expect(namesOf('numpad')).toHaveLength(14);
      expect(namesOf('hand-circle')).toEqual(['Look straight at the sketch (N)', 'Pen mode']);
      expect(controls.filter((control) => shortOf(control, 44)).map(measured)).toEqual([]);
    }, TIMEOUT);

    it('gives every primary control 44 px to be pressed on, but the ones listed', async () => {
      const controls = (await census()).filter(isPrimary);
      // Enough of each kind was measured for the list below to mean something.
      const count = (test: (control: MeasuredControl) => boolean) => controls.filter(test).length;
      expect(count((control) => control.region === 'toolbar' && control.part === null)).toBeGreaterThan(30);
      expect(count((control) => control.region === 'rail' && control.part === null)).toBeGreaterThanOrEqual(6);
      // Every button the bar has, each under picks that show it.
      expect([...new Set(controls.filter((control) => control.part === 'constraints').map((control) => control.name))].sort())
        .toEqual([...CONSTRAINTS].sort());
      expect(count((control) => control.part === 'history-row')).toBeGreaterThanOrEqual(8);
      expect(count((control) => control.part === 'dialog')).toBeGreaterThanOrEqual(6);
      expect(count((control) => control.part === 'tab')).toBe(1);

      // Not what is scrolled out of its list (a field below the fold of a
      // dialog): it is scrolled into reach before it is pressed.
      const short = controls.filter((control) => !control.clipped && shortOf(control, 44));
      const kinds = [...new Set(short.map((control) => `${control.part ?? control.region}: ${kindOf(control)}`))].sort();
      expect(kinds, short.map(measured).join('\n')).toEqual(SHORT_OF_44);
      // None of them is under the floor.
      expect(short.filter((control) => shortOf(control, 24)).map(measured)).toEqual([]);
      // And nothing lies over a primary control's centre: one that is not
      // disabled and not scrolled away takes its own press. (The toolbar's
      // paging arrow lies over the tool at the end of a page, by design.)
      const covered = controls.filter((control) => control.hit === null && !control.disabled && !control.clipped && control.region !== 'toolbar');
      expect(covered.map(measured)).toEqual([]);
    }, TIMEOUT);
  });

  describe.each(WINDOWS)('the layout at $name', ({ width, height, layout }) => {
    const WINDOW = { ...COMFORTABLE, viewport: { width, height } };

    it('keeps a docked dialog clear of the status chips', async () => {
      const bench = await open('tablet', BOX, WINDOW);
      await bench.press(bench.finger, 'Extrude');
      await bench.page.locator('#fluidcad-extrude-panel').waitFor({ state: 'visible' });
      await sleep(A_BEAT);
      const at = await layoutOf(bench);
      expect(at.layout).toBe(layout);
      expect(at.dialog).not.toBeNull();
      expect(at.statusRow).not.toBeNull();
      expect(overlap(at.dialog, at.statusRow)).toEqual({ x: 0, y: 0 });
      // All of the dialog is on screen, its Apply button with it.
      expect(at.dialog!.bottom).toBeLessThanOrEqual(height);
      expect((await bench.controlOnScreen('Apply')).y).toBeLessThan(at.statusRow!.top);
    });

    it('keeps the constraint bar at its widest clear of the feature tree, the view sphere and the dialog', async () => {
      const bench = await widestBarBesideTheTree({ width, height });
      const at = await layoutOf(bench);
      expect(at.constraintBar).not.toBeNull();
      expect(at.history).not.toBeNull();
      expect(at.viewSphere).not.toBeNull();
      expect(at.dialog).not.toBeNull();
      expect(overlap(at.constraintBar, at.history)).toEqual({ x: 0, y: 0 });
      expect(overlap(at.constraintBar, at.viewSphere)).toEqual({ x: 0, y: 0 });
      expect(overlap(at.constraintBar, at.dialog)).toEqual({ x: 0, y: 0 });
      // The bar is inside the scene, every button of it.
      expect(at.constraintBar!.left).toBeGreaterThanOrEqual(at.scene!.left);
      expect(at.constraintBar!.right).toBeLessThanOrEqual(at.scene!.right);
      // Holding only what the picks allow it is one row in all three windows,
      // and the dialog keeps its own place under it.
      expect(rowsOf(at.constraintBar!)).toBe(1);
      expect(at.dialog!.top).toBe(196);
    });

    it('keeps the chips of an armed tool clear of the status row and the dialog, and the status row clear of the feature tree', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, WINDOW);
      await bench.openTree(bench.finger);
      await bench.press(bench.finger, 'Line');
      // One row, the tool's own: the sketch has no chips of its own to stand under it.
      await eventually(async () => (await layoutOf(bench)).chipRows.map((row) => row.name)).toEqual(['Line tool']);
      // An armed tool also puts the coordinate pill at the head of the status row.
      const pill = await bench.controlOnScreen('Type the coordinates');
      const at = await layoutOf(bench);
      expect(at.history).not.toBeNull();
      expect(at.dialog).not.toBeNull();
      expect(at.statusRow).not.toBeNull();
      const [{ box, name }] = at.chipRows;
      expect(overlap(box, at.statusRow), name).toEqual({ x: 0, y: 0 });
      expect(overlap(box, at.dialog), name).toEqual({ x: 0, y: 0 });
      expect(overlap(box, at.constraintBar), name).toEqual({ x: 0, y: 0 });
      // The row of chips is in the scene, all of it.
      expect(box.left, name).toBeGreaterThanOrEqual(at.scene!.left);
      expect(box.right, name).toBeLessThanOrEqual(at.scene!.right);
      // The status row holds the coordinate pill while a tool is armed, and
      // the tree's column takes its width from the scene the row stands in:
      // the two never share a pixel, nor does the dialog above.
      expect(pill.x).toBeGreaterThan(at.statusRow!.left);
      expect(pill.x).toBeLessThan(at.statusRow!.right);
      expect(overlap(at.statusRow, at.history)).toEqual({ x: 0, y: 0 });
      expect(overlap(at.statusRow, at.dialog)).toEqual({ x: 0, y: 0 });
      // Whole and in the scene, the pill's first button with it.
      expect(at.statusRow!.left).toBeGreaterThanOrEqual(at.scene!.left);
      expect(at.statusRow!.right).toBeLessThanOrEqual(at.scene!.right);
      expect(pill.x - pill.width / 2).toBeGreaterThanOrEqual(at.scene!.left);
    });

    it('lays nothing out past the window: the page is as wide as the screen in a sketch too', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, WINDOW);
      const at = await layoutOf(bench);
      // A tablet's browser sizes its viewport by the page: a page wider than
      // the screen reports a wider window, and everything `fixed` follows it.
      expect(at.pageWidth).toBe(width);
      expect(at.window).toEqual({ width, height });
    });

    it('reaches every tool of the toolbar by paging it', async () => {
      const bench = await open('tablet', BOX, WINDOW);
      const all = (await toolbarTools(bench)).map((tool) => tool.name);
      expect(all.length).toBeGreaterThan(25);
      const reached = new Set<string>();
      for (let page = 0; page < 8; page += 1) {
        for (const tool of await toolbarTools(bench)) {
          if (tool.reachable) {
            reached.add(tool.name);
          }
        }
        if (!(await shows(bench, 'Scroll tools right'))) {
          break;
        }
        await bench.press(bench.finger, 'Scroll tools right');
        // The strip eases to its next page.
        await sleep(600);
      }
      expect(all.filter((name) => !reached.has(name))).toEqual([]);
      expect(await shows(bench, 'Scroll tools right')).toBe(false);
    });

    it(layout === 'wide'
      ? 'docks the code pane beside the scene, and a tap on the scene leaves it open'
      : 'lays the code pane over the scene, and a tap on the scene closes it', async () => {
      const bench = await open('tablet', BOX, WINDOW);
      const before = await layoutOf(bench);
      await bench.openCodePane(bench.finger);
      const withPane = await layoutOf(bench);
      // Clear of the pane and of the History column, on the scene.
      const onScene = { x: width - 120, y: height - 200 };
      if (layout === 'wide') {
        expect(withPane.leftSlot).toBe('dock');
        expect(withPane.scene!.left).toBeGreaterThan(before.scene!.left + 200);
        await bench.finger.tap(onScene.x, onScene.y);
        await sleep(600);
        expect(await bench.codePane()).not.toBeNull();
        return;
      }
      expect(withPane.leftSlot).toBe('overlay');
      // The scene keeps the width it had: the pane takes none of it.
      expect(withPane.scene).toEqual(before.scene);
      await bench.finger.tap(onScene.x, onScene.y);
      await eventually(() => bench.codePane()).toBeNull();
    });
  });

  it('starts the docked dialog under a constraint bar that wraps to two rows', async () => {
    // Narrower than any of the three windows, half a landscape screen: beside
    // the open tree the widest set of buttons does not fit one row here.
    const bench = await widestBarBesideTheTree({ width: 678, height: 1024 });
    await eventually(async () => rowsOf((await layoutOf(bench)).constraintBar!)).toBe(2);
    const at = await layoutOf(bench);
    // The bar ends below where a dialog starts, and the dialog starts under
    // it: every button of the bar keeps its whole 44 px.
    expect(at.constraintBar!.bottom).toBeGreaterThan(196);
    expect(at.dialog!.top).toBe(at.constraintBar!.bottom + 4);
    expect(overlap(at.constraintBar, at.dialog)).toEqual({ x: 0, y: 0 });
    expect(overlap(at.constraintBar, at.viewSphere)).toEqual({ x: 0, y: 0 });
    expect(at.constraintBar!.left).toBeGreaterThanOrEqual(at.scene!.left);
    const buttons = (await bench.controlSizes()).filter((control) => control.part === 'constraints' && control.region !== 'offscreen');
    expect(buttons).toHaveLength(7);
    expect(buttons.filter((button) => shortOf(button, 44)).map(measured)).toEqual([]);
  });

  it('keeps the constraint bar clear of the feature tree when build timings widen its column', async () => {
    const WINDOW = { width: 1024, height: 768 };
    const bench = await open('tablet', SKETCH_FOR_EVERY_CONSTRAINT, COMFORTABLE);
    await bench.resize(WINDOW);
    await bench.openTree(bench.finger);
    const narrow = await layoutOf(bench);
    const dots = await bench.page.locator('[data-ref="history-dots"]').boundingBox();
    await bench.finger.tap(dots!.x + dots!.width / 2, dots!.y + dots!.height / 2);
    await bench.press(bench.finger, 'Show execution time');
    // 220 px without the timings, 270 with them.
    await eventually(async () => {
      const { history } = await layoutOf(bench);
      return history!.right - history!.left;
    }).toBe(270);
    expect(narrow.history!.right - narrow.history!.left).toBe(220);
    // The scene gives the column what it gained, and the bar, which stands in
    // the middle of what is left beside the view sphere, moves by half of it.
    await eventually(async () => (await layoutOf(bench)).scene!.left - narrow.scene!.left).toBe(50);
    await eventually(async () => (await layoutOf(bench)).constraintBar!.left - narrow.constraintBar!.left).toBe(25);

    // And at its widest, beside the wider column: the tree closed and the
    // window at its first size while the lines are picked.
    await bench.press(bench.finger, 'Feature tree');
    await eventually(async () => (await bench.tree()).column).toBeNull();
    await bench.resize({ width: 1180, height: 820 });
    await widestBarBesideTheTree(WINDOW, bench);
    const wide = await layoutOf(bench);
    expect(wide.history!.right - wide.history!.left).toBe(270);
    expect(wide.scene!.left).toBe(wide.history!.right);
    expect(overlap(wide.constraintBar, wide.history)).toEqual({ x: 0, y: 0 });
    expect(overlap(wide.constraintBar, wide.viewSphere)).toEqual({ x: 0, y: 0 });
    expect(overlap(wide.constraintBar, wide.dialog)).toEqual({ x: 0, y: 0 });
    expect(rowsOf(wide.constraintBar!)).toBe(1);
  });

  /**
   * The main flows once more, with the controls at a finger's size. The
   * baselines run them compact, where every control is where the evidence
   * had it; these catch a control that moved over the model, or a dialog
   * over a control.
   */
  describe.each(['finger', 'pen'] as const)('the main flows under the comfortable density, by %s', (kind) => {
    const pointerOf = (bench: Workbench): Pointer => bench.pointer(kind);

    it('finds the model where the compact density has it', async () => {
      const bench = await open('tablet', BOX, COMFORTABLE);
      expect(await bench.modelBounds()).toMatchObject(BOX_AT.bounds);
    });

    it('selects a face, an edge and a rim, and adds a second face', async () => {
      const bench = await open('tablet', BOX, COMFORTABLE);
      const pointer = pointerOf(bench);
      await selectsAnEdgeAndARim(bench, pointer);
      await pointer.tap(BOX_AT.empty.x, BOX_AT.empty.y);
      await eventually(() => bench.selection()).toEqual([]);
      await selectsAFace(bench, pointer);
      await pointer.tap(BOX_AT.rightFace.x, BOX_AT.rightFace.y);
      await eventually(() => bench.selection()).toEqual(BOX_READS.topAndRightFace);
    });

    it('draws a line and a rectangle, clear of the chips', async () => {
      const bench = await open('tablet', OPEN_SKETCH, COMFORTABLE);
      const pointer = pointerOf(bench);
      await bench.press(pointer, 'Line');
      await sleep(A_BEAT);
      // Left of the chips, which stand in the middle of the scene's lower third.
      await pointer.tap(340, 500);
      await sleep(A_BEAT);
      await pointer.tap(460, 501);
      await eventually(() => bench.statements(/line\(/)).toHaveLength(1);
      await eventually(() => bench.statements(/^horizontal\(/)).toEqual(['horizontal(l1);']);

      await bench.press(pointer, 'Rectangle');
      await sleep(A_BEAT);
      await pointer.tap(340, 420);
      await sleep(A_BEAT);
      // The opposite corner, then the same spot again to accept the height.
      await pointer.tap(460, 340);
      await sleep(A_BEAT);
      await pointer.tap(460, 340);
      await eventually(() => bench.statements(/line\(/)).toHaveLength(5);
    });

    it('dimensions a line', async () => {
      const bench = await open('tablet', SKETCH_WITH_LINE_AND_CIRCLE, COMFORTABLE);
      await dimensionsALine(bench, pointerOf(bench));
    });

    it('extrudes a sketch', async () => {
      const bench = await open('tablet', CIRCLE_SKETCH, COMFORTABLE);
      await extrudesTheSketch(bench, pointerOf(bench));
    });

    it('fillets both rims of a cylinder', async () => {
      const bench = await open('tablet', CYLINDER, COMFORTABLE);
      await filletsBothRims(bench, pointerOf(bench));
    });

    it('opens a History row\'s menu from its dots', async () => {
      const bench = await open('tablet', CYLINDER, COMFORTABLE);
      await bench.openTree(pointerOf(bench));
      const row = await bench.historyRow('Extrude 1');
      const dots = row.buttons.find((button) => /^Feature actions/.test(button.name));
      expect(dots, 'a menu button on the Extrude 1 row').toBeDefined();
      await pointerOf(bench).tap(dots!.x, dots!.y);
      await eventually(() => bench.menuItems()).toEqual(expect.arrayContaining(['Rename', 'Edit feature', 'Breakpoint here', 'Remove']));
    });
  });
});

/**
 * The primary controls that take a press over less than 44 px under the
 * comfortable density, by where they are and what they are, as measured on
 * the 1180x820 tablet. Each is a choice its own code explains, not an
 * oversight; none is under 34 px either way, well over the 24 px floor.
 */
const SHORT_OF_44: string[] = [
  // The line number on a pick's chip ("4 ↗"): 44 tall, the chip's whole
  // height, and 36 wide, of which the cross beside it lies over the last
  // two. Wider, it would take the taps meant for the pick's name on its
  // left (interactive/pick-slot.ts).
  'dialog: Go to line N',
  // A History row's dots and its eye, 36 wide by 44, of which the 40 px row
  // is theirs: the column is 220 px, and at 44 each the two left a feature's
  // name 56 px (rail-styles.ts). The dots of the row the rollback handle
  // hangs under give the handle their last 9 px.
  'history-row: Feature actions',
  'history-row: Show the sketch (a feature used it)',
];
