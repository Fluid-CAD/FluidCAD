import { expect } from 'vitest';
import { BOX_AT, CYLINDER_AT, EVERY_CONSTRAINT_AT, SKETCH_AT } from './models.ts';
import { sleep, type Pointer } from './pointers.ts';
import { A_BEAT, eventually } from './suite.ts';
import type { Workbench } from './workbench.ts';

/**
 * What a user does that comes out the same whichever pointer does it: the
 * mouse baseline, the finger and the pen run these bodies, so a difference
 * between them is a difference in the app and not in the test.
 *
 * Each takes a workbench already open on the model its comment names.
 */

/** What the selection card reads for the features of `BOX`. */
export const BOX_READS = {
  topFace: ['Plane', 'Area', '3685.84 mm²'],
  rightFace: ['Plane', 'Area', '1500.00 mm²'],
  frontEdge: ['Line', 'Length', '30.00 mm'],
  holeRim: ['Circle', 'Radius', '10.00 mm'],
  /** Two faces at a right angle, both selected. */
  topAndRightFace: ['Perp planes angle:', '90.00 deg'],
  /** A face and an edge square to it, both selected. */
  topFaceAndFrontEdge: ['Line-plane angle:', '90.00 deg'],
};

/** The dialog Fillet, Chamfer and Shell share. */
export const MODIFY_PANEL = '#fluidcad-modify-pick-active';
export const EXTRUDE_PANEL = '#fluidcad-extrude-panel';
export const SKETCH_PANEL = '#fluidcad-sketch-panel';

/**
 * The camera is where it was, to a thousandth of a millimetre: an eased
 * move leaves a tail of changes far smaller than that, long after the view
 * has stopped for the eye.
 */
export function expectSameView(position: readonly number[], expected: readonly number[]): void {
  for (const axis of [0, 1, 2]) {
    expect(position[axis], `camera ${'xyz'[axis]}`).toBeCloseTo(expected[axis], 3);
  }
}

/** Taps empty space and waits for the 3D selection to be gone. */
export async function clearSelection(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(BOX_AT.empty.x, BOX_AT.empty.y);
  await eventually(() => bench.selection()).toEqual([]);
}

/** `BOX`: a tap on the top face selects it. */
export async function selectsAFace(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(BOX_AT.topFace.x, BOX_AT.topFace.y);
  await eventually(() => bench.selection()).toEqual(BOX_READS.topFace);
}

/** `BOX`: a tap exactly on an edge selects the edge, and one on the rim of the hole the circle. */
export async function selectsAnEdgeAndARim(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(BOX_AT.frontEdge.x, BOX_AT.frontEdge.y);
  await eventually(() => bench.selection()).toEqual(BOX_READS.frontEdge);
  await clearSelection(bench, pointer);
  await pointer.tap(BOX_AT.holeRim.x, BOX_AT.holeRim.y);
  await eventually(() => bench.selection()).toEqual(BOX_READS.holeRim);
}

/** `BOX`: a tap on empty space clears a selection. */
export async function clearsOnEmptySpace(bench: Workbench, pointer: Pointer): Promise<void> {
  await selectsAFace(bench, pointer);
  await pointer.tap(BOX_AT.empty.x, BOX_AT.empty.y);
  await eventually(() => bench.selection()).toEqual([]);
}

/** `BOX`: two quick taps on the canvas reach the page as a `dblclick`, and the browser does not zoom the page for them. */
export async function doubleTapIsADoubleClick(bench: Workbench, pointer: Pointer): Promise<void> {
  await bench.recordEvents();
  await pointer.doubleTap(BOX_AT.topFace.x, BOX_AT.topFace.y);
  const seen: string[] = [];
  await eventually(async () => {
    seen.push(...(await bench.events()).map((event) => `${event.type} on ${event.target}`));
    return seen;
  }).toContain('dblclick on canvas');
  expect(await bench.pageScale()).toBe(1);
}

/** `BOX`: a tap on the view sphere's X ball turns the view to look along X, at the model's middle. */
export async function looksAlongXFromTheViewSphere(bench: Workbench, pointer: Pointer): Promise<void> {
  // The ball marked X, at the lower right of the sphere in the default view.
  await pointer.tap(1151, 163);
  // On a slow machine the turn starts late, and a camera that has not left yet
  // is at rest too: wait for it to arrive before reading where it stays.
  await eventually(async () => (await bench.camera()).position[1]).toBeCloseTo(25, 0);
  const { position } = await bench.cameraAtRest();
  // On the X axis through the box's centre (40, 25, 15), out past the box.
  expect(position[0]).toBeGreaterThan(80);
  expect(position[1]).toBeCloseTo(25, 0);
  expect(position[2]).toBeCloseTo(15, 0);
}

/** `EMPTY`: Sketch, then a tap on the XY plane, starts a sketch on it in the file and opens the sketch tools. */
export async function startsASketchOnXY(bench: Workbench, pointer: Pointer): Promise<void> {
  await bench.press(pointer, 'Sketch');
  await bench.page.locator(SKETCH_PANEL).waitFor({ state: 'visible' });
  // The XY plane's quad, right of the origin and clear of the other two.
  await pointer.tap(880, 480);
  await eventually(() => bench.statements(/sketch\(/)).toEqual(["sketch('xy', () => {"]);
  await eventually(() => bench.inSketch()).toBe(true);
}

/** Where the scenarios below put the two points of a line, and what the snapped line is in the file. */
export const LINE = {
  from: { x: 380, y: 620 },
  to: { x: 560, y: 623 },
  statement: 'const l1 = line([-40, -25], [-9.05, -25]);',
};

/** `OPEN_SKETCH`: Line, then two taps, writes one horizontal line to the file. */
export async function drawsALine(bench: Workbench, pointer: Pointer): Promise<void> {
  await bench.press(pointer, 'Line');
  await sleep(A_BEAT);
  await pointer.tap(LINE.from.x, LINE.from.y);
  await sleep(A_BEAT);
  await pointer.tap(LINE.to.x, LINE.to.y);
  await eventually(() => bench.statements(/line\(/)).toEqual([LINE.statement]);
  // Near enough to level that the tool states it.
  await eventually(() => bench.statements(/^horizontal\(/)).toEqual(['horizontal(l1);']);
}

/** `OPEN_SKETCH`: Rectangle and three taps write four joined lines; Circle and two taps write a circle. */
export async function drawsARectangleAndACircle(bench: Workbench, pointer: Pointer): Promise<void> {
  await bench.press(pointer, 'Rectangle');
  await sleep(A_BEAT);
  await pointer.tap(380, 620);
  await sleep(A_BEAT);
  // The opposite corner, then the same spot again to accept the height.
  await pointer.tap(520, 540);
  await sleep(A_BEAT);
  await pointer.tap(520, 540);
  await eventually(() => bench.statements(/line\(/)).toEqual([
    'const l1 = line([-40, -25], [-15.75, -25]);',
    'const l2 = line([-15.75, -25], [-15.75, -13.07]);',
    'const l3 = line([-15.75, -13.07], [-40, -13.07]);',
    'const l4 = line([-40, -13.07], [-40, -25]);',
  ]);
  expect(bench.statements(/^coincident\(/)).toHaveLength(4);

  // An armed tool takes every tap: the button again puts it down.
  await bench.press(pointer, 'Rectangle');
  await bench.press(pointer, 'Circle');
  await sleep(A_BEAT);
  await pointer.tap(760, 620);
  await sleep(A_BEAT);
  await pointer.tap(820, 620);
  await eventually(() => bench.statements(/circle\(/)).toEqual(['const c1 = circle([25, -25], 20);']);
}

/** What the constraint bar offers for a selected line, a selected point, and nothing. */
export const BAR_READS = {
  nothing: ['Dimension'],
  line: ['Horizontal', 'Vertical', 'Dimension', 'Delete'],
  point: ['Fix', 'Dimension'],
  circle: ['Dimension', 'Delete'],
  /** A line and a circle, both selected. */
  lineAndCircle: ['Tangent', 'Dimension', 'Delete'],
};

/**
 * `SKETCH_FOR_EVERY_CONSTRAINT`: six sets of picks that between them allow
 * every button of the constraint bar, each with the buttons it allows, in the
 * bar's order.
 */
export const PICKS_FOR_EVERY_CONSTRAINT: readonly { picks: readonly (keyof typeof EVERY_CONSTRAINT_AT)[]; allow: readonly string[] }[] = [
  { picks: ['lyingLine', 'standingLine'], allow: ['Parallel', 'Perpendicular', 'Equal', 'Collinear', 'Dimension', 'Angle', 'Delete'] },
  { picks: ['outerCircle', 'innerCircle'], allow: ['Tangent', 'Equal', 'Concentric', 'Dimension', 'Delete'] },
  { picks: ['outerCircle', 'innerCircle', 'standingLine'], allow: ['Symmetric', 'Dimension', 'Delete'] },
  { picks: ['lyingLineEnd', 'standingLineEnd'], allow: ['Coincident', 'Horizontal', 'Vertical', 'Dimension'] },
  { picks: ['lyingLineEnd', 'standingLine'], allow: ['Coincident', 'Midpoint', 'Dimension', 'Delete'] },
  { picks: ['lyingLineEnd'], allow: ['Fix', 'Dimension'] },
];

/** `SKETCH_FOR_EVERY_CONSTRAINT`: taps one of those sets into an empty selection, and waits until the bar allows what it names. */
export async function picksTheSet(bench: Workbench, pointer: Pointer, set: (typeof PICKS_FOR_EVERY_CONSTRAINT)[number]): Promise<void> {
  await pointer.tap(EVERY_CONSTRAINT_AT.empty.x, EVERY_CONSTRAINT_AT.empty.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.nothing);
  for (const pick of set.picks) {
    await sleep(A_BEAT);
    await pointer.tap(EVERY_CONSTRAINT_AT[pick].x, EVERY_CONSTRAINT_AT[pick].y);
  }
  await eventually(() => bench.enabledConstraints()).toEqual(set.allow);
}

/** Taps the sketch plane clear of everything and waits for the sketch selection to be gone. */
export async function clearSketchSelection(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(SKETCH_AT.empty.x, SKETCH_AT.empty.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.nothing);
}

/** `SKETCH_WITH_LINE_AND_CIRCLE`: a tap on a line, on its end and on the circle selects each, a few pixels off included. */
export async function picksSketchEntities(bench: Workbench, pointer: Pointer): Promise<void> {
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.nothing);
  for (const off of [0, 6]) {
    await pointer.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y - off);
    await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
    await clearSketchSelection(bench, pointer);
  }
  await pointer.tap(SKETCH_AT.lineEnd.x, SKETCH_AT.lineEnd.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.point);
  await clearSketchSelection(bench, pointer);
  await pointer.tap(SKETCH_AT.circleTop.x, SKETCH_AT.circleTop.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.circle);
}

/** The two points of the one `line(...)` in the file. */
function lineEnds(bench: Workbench): number[] {
  const [statement] = bench.statements(/line\(/);
  return (statement?.match(/-?\d+(\.\d+)?/g) ?? []).slice(1).map(Number);
}

/** `SKETCH_WITH_LINE_AND_CIRCLE`: dragging the end of the line 60 px up moves that end in the file, and the view stays put. */
export async function dragsTheEndOfALine(bench: Workbench, pointer: Pointer): Promise<void> {
  const before = await bench.cameraAtRest();
  await pointer.drag(SKETCH_AT.lineEnd.x, SKETCH_AT.lineEnd.y, SKETCH_AT.lineEnd.x, SKETCH_AT.lineEnd.y - 60, { steps: 10 });
  // From [-40, -25] to [-10, -25]: the start stays, the end rises about 7 mm.
  await eventually(() => lineEnds(bench)[3]).toBeGreaterThan(-20);
  const [x0, y0, x1, y1] = lineEnds(bench);
  expect([x0, y0]).toEqual([-40, -25]);
  expect(x1).toBeCloseTo(-10, 0);
  expect(y1).toBeCloseTo(-17.8, 0);
  // A drag that begins on geometry is the geometry's, not the camera's.
  expectSameView((await bench.cameraAtRest()).position, before.position);
}

/** The value fields on screen, as `value` or `value*` for the one that has the focus. */
export async function valueFields(bench: Workbench): Promise<string[]> {
  return (await bench.textFields()).map((field) => (field.focused ? `${field.value}*` : field.value));
}

/**
 * With a finger or a pen: taps the one value field on screen, which holds
 * `holds` and has no focus, and has the numpad under it, the focus in it, and
 * its value selected by the app and not by the browser.
 */
export async function opensTheNumpad(bench: Workbench, pointer: Pointer, holds: string): Promise<void> {
  // Shown, and not focused: nothing has asked for a keyboard or a numpad yet.
  await eventually(() => valueFields(bench)).toEqual([holds]);
  expect(await bench.numpad()).toBeNull();
  const [field] = await bench.textFields();
  await pointer.tap(field.x, field.y);
  await eventually(() => valueFields(bench)).toEqual([`${holds}*`]);
  await eventually(async () => (await bench.numpad()) !== null).toBe(true);
  // The device is asked for no keyboard of its own.
  const [opened] = await bench.textFields();
  expect(opened.inputMode).toBe('none');
  expect(opened.selected).toBe('app');
}

/**
 * Types `value` over what the one value field on screen holds, and confirms
 * it. A mouse comes with a keyboard: its field has the focus from the moment
 * it opens, and Enter confirms. A finger and a pen find a readout that waits:
 * a tap on it takes the focus and opens the app's own numpad under it, with
 * `inputmode="none"` on the field so that the device's keyboard stays down,
 * and the field's own check mark confirms. The characters are a hardware
 * keyboard's either way, which types beside the numpad as it does without it;
 * the numpad's own keys are pressed in `tablet-mode-acceptance.test.ts`.
 */
export async function typesTheValue(bench: Workbench, pointer: Pointer, holds: string, value: string): Promise<void> {
  if (pointer.kind === 'mouse') {
    await eventually(async () => (await bench.textFields()).filter((field) => field.focused).map((field) => [field.value, field.selected]))
      .toEqual([[holds, 'browser']]);
    await bench.page.keyboard.press('Control+A');
    await bench.page.keyboard.type(value);
    await bench.page.keyboard.press('Enter');
    return;
  }
  await opensTheNumpad(bench, pointer, holds);
  // The tap selected the measure: the first key replaces it.
  await bench.page.keyboard.type(value);
  await bench.press(pointer, 'Confirm (Enter)');
}

/**
 * `SKETCH_WITH_LINE_AND_CIRCLE`: Dimension on the selected line, a tap to
 * place the label, and a typed value: the file gains a distance of that
 * value.
 */
export async function dimensionsALine(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
  await bench.press(pointer, 'Dimension');
  await sleep(A_BEAT);
  // Below the line, on empty plane: where the label goes.
  await pointer.tap(430, 560);
  await typesTheValue(bench, pointer, '30', '45');
  await eventually(() => bench.statements(/distance\(/).join()).toMatch(/^distance\(l1\.start\(\), l1\.end\(\), 45\)\.labelAt\(/);
}

/** `SKETCH_WITH_LINE_AND_CIRCLE`: Delete removes the selected line, and Finish Sketch closes the sketch and brings the feature tools back. */
export async function deletesALineAndFinishesTheSketch(bench: Workbench, pointer: Pointer): Promise<void> {
  await pointer.tap(SKETCH_AT.lineBody.x, SKETCH_AT.lineBody.y);
  await eventually(() => bench.enabledConstraints()).toEqual(BAR_READS.line);
  await bench.press(pointer, 'Delete');
  await eventually(() => bench.statements(/line\(|circle\(/)).toEqual(['const c1 = circle([25, -25], 20);']);
  await bench.press(pointer, 'Finish sketch');
  await eventually(() => bench.source()).toMatch(/\.close\(\)/);
  await eventually(() => bench.inSketch()).toBe(false);
  await bench.controlOnScreen('Extrude');
}

/** Puts the caret in a dialog's field with the pointer and replaces what it holds. */
async function typeInto(bench: Workbench, pointer: Pointer, field: string, text: string): Promise<void> {
  const box = await bench.page.locator(field).boundingBox();
  if (!box) {
    throw new Error(`No field ${field} on screen.`);
  }
  await pointer.tap(box.x + box.width / 2, box.y + box.height / 2);
  await eventually(() => bench.page.locator(field).evaluate((input) => document.activeElement === input)).toBe(true);
  await bench.page.keyboard.press('Control+A');
  await bench.page.keyboard.type(text);
}

/**
 * `CIRCLE_SKETCH`: Extrude picks the finished sketch up by itself; a typed
 * distance and Apply write the feature and build the solid.
 */
export async function extrudesTheSketch(bench: Workbench, pointer: Pointer): Promise<void> {
  expect(await bench.modelBounds()).toBeNull();
  await bench.press(pointer, 'Extrude');
  await bench.page.locator(EXTRUDE_PANEL).waitFor({ state: 'visible' });
  await typeInto(bench, pointer, `${EXTRUDE_PANEL} [data-role="distance"]`, '40');
  // The dialog shows the statement it is about to write.
  await eventually(() => bench.page.locator(`${EXTRUDE_PANEL} [data-role="preview"]`).innerText()).toContain('extrude(40, s)');
  await bench.press(pointer, 'Apply');
  await eventually(() => bench.statements(/extrude\(/).join()).toMatch(/extrude\(40, s\)/);
  await bench.page.locator(EXTRUDE_PANEL).waitFor({ state: 'hidden' });
  await eventually(async () => (await bench.modelBounds()) !== null).toBe(true);
}

/**
 * `CYLINDER`: Fillet, a tap on each rim, a typed radius and Apply write the
 * fillet. The dialog keeps both picks: adding needs no modifier here.
 */
export async function filletsBothRims(bench: Workbench, pointer: Pointer): Promise<void> {
  await bench.press(pointer, 'Fillet');
  await bench.page.locator(MODIFY_PANEL).waitFor({ state: 'visible' });
  await pointer.tap(CYLINDER_AT.topRim.x, CYLINDER_AT.topRim.y);
  await eventually(() => bench.picks(MODIFY_PANEL)).toHaveLength(1);
  await pointer.tap(CYLINDER_AT.bottomRim.x, CYLINDER_AT.bottomRim.y);
  await eventually(() => bench.picks(MODIFY_PANEL)).toHaveLength(2);
  for (const pick of await bench.picks(MODIFY_PANEL)) {
    expect(pick).toContain('Edge');
  }
  await typeInto(bench, pointer, `${MODIFY_PANEL} [data-role="value"]`, '3');
  await bench.press(pointer, 'Apply');
  await eventually(() => bench.statements(/fillet\(/).join()).toMatch(/fillet\(3, e\.(end|start)Edges\(\), e\.(end|start)Edges\(\)\)/);
}

/** The names of the History rows that are current: the feature the model is shown at, and what it contains. */
async function currentRows(bench: Workbench): Promise<string[]> {
  return (await bench.historyRows()).filter((row) => row.current).map((row) => row.name);
}

/** `CYLINDER`: a tap on a History row shows the model as it was at that feature. */
export async function rollsBackToATappedRow(bench: Workbench, pointer: Pointer): Promise<void> {
  expect(await currentRows(bench)).toEqual(['Extrude 1']);
  const sketch = await bench.historyRow('Sketch 1');
  await pointer.tap(sketch.x, sketch.y);
  await eventually(() => currentRows(bench)).toEqual(['Sketch 1', 'Circle']);
  // Before the extrude there is no solid.
  await eventually(() => bench.modelBounds()).toBeNull();
}

/** `CYLINDER`: two quick taps on a feature's History row open its dialog to edit it. */
export async function opensAFeatureFromItsRow(bench: Workbench, pointer: Pointer): Promise<void> {
  const extrude = await bench.historyRow('Extrude 1');
  await pointer.doubleTap(extrude.x, extrude.y);
  await bench.page.locator(EXTRUDE_PANEL).waitFor({ state: 'visible' });
  expect(await bench.page.locator(EXTRUDE_PANEL).innerText()).toContain('Edit extrude');
}

/**
 * `CYLINDER`: dragging the rollback handle under the last row up by one
 * row stops the model before the extrude, and Continue brings it back.
 */
export async function rollsBackWithTheHandle(bench: Workbench, pointer: Pointer): Promise<void> {
  const handle = await bench.page.locator('.timeline-breakpoint-handle').boundingBox();
  if (!handle) {
    throw new Error('The History panel shows no rollback handle.');
  }
  const x = handle.x + handle.width / 2;
  const y = handle.y + handle.height / 2;
  // One row is 32 px tall.
  await pointer.drag(x, y, x, y - 34, { steps: 8 });
  await eventually(() => bench.statements(/^breakpoint\(\)/)).toHaveLength(1);
  await bench.page.getByText('Breakpoint Active').waitFor({ state: 'visible' });
  await eventually(() => currentRows(bench)).toEqual(['Sketch 1', 'Circle']);

  await bench.press(pointer, 'Continue');
  await eventually(() => bench.statements(/^breakpoint\(\)/)).toHaveLength(0);
  await eventually(() => currentRows(bench)).toEqual(['Extrude 1']);
}

/**
 * Any model: opens the code pane and drags the handle on its edge `by`
 * pixels (negative is left, narrower). Returns how much wider the pane
 * became, which for a drag the page kept hold of is `by`.
 */
export async function dragsTheCodePaneEdge(bench: Workbench, pointer: Pointer, by: number): Promise<number> {
  const pane = await bench.openCodePane(pointer);
  await pointer.drag(pane.handle.x, 450, pane.handle.x + by, 450, { steps: 10 });
  // The width follows the pointer with no easing; two frames draw it.
  await bench.picture();
  return (await bench.codePane())!.width - pane.width;
}
