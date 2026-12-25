// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Raycaster, Scene, Vector2, Vector3 } from 'three';
import { LineTool } from '../src/interactive/tools/line-tool';
import { RectTool } from '../src/interactive/tools/rect-tool';
import { CircleTool } from '../src/interactive/tools/circle-tool';
import { ThreePointArcTool } from '../src/interactive/tools/three-point-arc-tool';
import { PolylineTool } from '../src/interactive/tools/polyline';
import { SplineTool } from '../src/interactive/tools/spline-tool';
import type { SketchTool } from '../src/interactive/sketch-tool';
import { forgetPenHover } from '../src/input/pointer-hover';
import type { PointerKind } from '../src/input/pointer-kind';

vi.mock('../src/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/api')>(),
  insertPoint: vi.fn(),
}));

// The drawing tools on pointer events, end to end: a real tool, the base
// class's listeners on a real canvas, real PointerEvents. One tool of each
// family — two points (line), a shape of two sizes (rectangle), a centre
// and a size (circle), three points (3-point arc), a chain (polyline) and a
// curve that writes every point as it is placed (spline).
//
// The canvas is 400 px square and looks straight down at the sketch plane:
// client (x, y) is sketch (x - 200, 200 - y), one unit a pixel.

Element.prototype.scrollIntoView = () => {};

const PLANE = {
  origin: { x: 0, y: 0, z: 0 },
  center: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 },
};

type Emitted = {
  geometry: { kind: string; text: string }[];
  constraints: { kind: string; valueExpr?: string; inferred?: boolean }[];
};

type ToolClass = new (...args: any[]) => SketchTool;

const benches: { dispose(): void }[] = [];

function bench(Tool: ToolClass, ...extra: unknown[]) {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, x: 0, y: 0, toJSON: () => ({}) });
  container.appendChild(canvas);
  document.body.appendChild(container);
  const camera = new OrthographicCamera(-200, 200, 200, -200, 0.1, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ctx = {
    scene: new Scene(),
    camera,
    renderer: { domElement: canvas, getSize: (size: Vector2) => size.set(400, 400) },
    requestRender: () => {},
    createPickingRaycaster: (ndcX: number, ndcY: number) => {
      const raycaster = new Raycaster();
      raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
      return raycaster;
    },
  };
  // Nothing to snap to: a point is where the pointer is.
  const free = (raw: [number, number]) => ({ point2d: raw, worldPoint: new Vector3(raw[0], raw[1], 0), snapType: 'none' as const });
  const snapController = { snap: free, snapVerticesOnly: free, updateSnapManager: () => {} };
  const emitted: Emitted[] = [];
  const inserted: string[] = [];
  const tool = new Tool(
    ctx, PLANE, snapController, (statement: string) => inserted.push(statement), container,
    async () => [], ...extra,
  );
  tool.setSolvedContext({
    emit: async (request: Emitted) => {
      emitted.push(request);
      return { success: true, geometryLines: [emitted.length + 10] };
    },
    autoConstraints: () => true,
  } as any);
  tool.activate();
  // The camera's gate: a press that reaches the bubble phase is the camera's.
  const camera_: string[] = [];
  canvas.addEventListener('pointerdown', (e) => camera_.push(`${e.pointerId}@${e.clientX},${e.clientY}`));
  const send = (type: string, kind: PointerKind, x: number, y: number, init: PointerEventInit = {}): void => {
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: kind, pointerId: kind === 'mouse' ? 1 : 7, isPrimary: true,
      clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, ...init,
    }));
  };
  const self = {
    tool: tool as any,
    container,
    canvas,
    emitted,
    inserted,
    camera: camera_,
    send,
    /** The statements written so far, in order. */
    texts: () => emitted.flatMap((e) => e.geometry.map((g) => g.text)),
    /** A mouse's click: it arrives, presses and releases. */
    click(x: number, y: number, init: PointerEventInit = {}) {
      send('pointermove', 'mouse', x, y, init);
      send('pointerdown', 'mouse', x, y, { buttons: 1, ...init });
      send('pointerup', 'mouse', x, y, init);
    },
    /** A finger's (or a hoverless pen's) tap. */
    tap(kind: PointerKind, x: number, y: number) {
      send('pointerdown', kind, x, y, { buttons: 1 });
      send('pointerup', kind, x, y);
    },
    /** Press, slide in a few moves, and lift unless told to stay down. */
    stroke(kind: PointerKind, from: [number, number], to: [number, number], release = true) {
      send('pointerdown', kind, from[0], from[1], { buttons: 1 });
      for (const t of [0.25, 0.5, 0.75, 1]) {
        send('pointermove', kind, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, { buttons: 1 });
      }
      if (release) {
        send('pointerup', kind, to[0], to[1]);
      }
    },
    chip: (id: string) => container.querySelector<HTMLButtonElement>(`[data-ref="touch-chips"] [data-chip="${id}"]`),
    chipsShown: () => !container.querySelector('[data-ref="touch-chips"]')!.classList.contains('hidden'),
    readout: () => container.querySelector<HTMLInputElement>('.expression-input')!,
    readoutShown: () => !container.querySelector('.expression-input')!.closest('.absolute')!.classList.contains('hidden'),
    dispose() {
      tool.deactivate();
      container.remove();
    },
  };
  benches.push(self);
  return self;
}

async function settled(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
  // A pen is one that was never seen above the glass, until a test shows it there.
  forgetPenHover();
});

afterEach(() => {
  for (const b of benches.splice(0)) {
    b.dispose();
  }
  forgetPenHover();
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
});

describe('the line tool, a tool of two points', () => {
  it('a mouse: click, move, click, as ever', async () => {
    const b = bench(LineTool);
    b.click(100, 100);
    expect(b.tool.startPoint).toEqual([-100, 100]);
    // The rubber band follows the move.
    b.send('pointermove', 'mouse', 250, 60);
    expect(b.tool.mousePoint).toEqual([50, 140]);
    b.click(260, 50);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [60, 150])']);
    // Armed still, and waiting for a new start.
    expect(b.tool.startPoint).toBeNull();
  });

  it('a mouse\'s press that travels 9 px places nothing', async () => {
    const b = bench(LineTool);
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointermove', 'mouse', 109, 100, { buttons: 1 });
    b.send('pointerup', 'mouse', 109, 100);
    expect(b.tool.startPoint).toBeNull();
  });

  it('a near-level line is made horizontal for a mouse; Ctrl draws it as the cursor has it', async () => {
    const b = bench(LineTool);
    b.click(100, 100);
    b.click(260, 103);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [60, 100])']);
    expect(b.emitted[0].constraints.map((c) => c.kind)).toEqual(['horizontal']);

    b.click(100, 200, { ctrlKey: true });
    b.click(260, 203, { ctrlKey: true });
    await settled();
    expect(b.texts()[1]).toBe('line([-100, 0], [60, -3])');
    expect(b.emitted[1].constraints).toEqual([]);
  });

  for (const kind of ['touch', 'pen'] as const) {
    const who = kind === 'touch' ? 'a finger' : 'a pen that does not hover';

    it(`${who}: two taps draw the same line`, async () => {
      const b = bench(LineTool);
      b.tap(kind, 100, 100);
      expect(b.tool.startPoint).toEqual([-100, 100]);
      b.tap(kind, 260, 50);
      await settled();
      expect(b.texts()).toEqual(['line([-100, 100], [60, 150])']);
    });

    it(`${who}: press, drag, release draws it from the press to the lift, with the band live in between`, async () => {
      const b = bench(LineTool);
      b.stroke(kind, [100, 100], [260, 50], false);
      // Down and moving: the start is where the press landed, the band ends under the pointer.
      expect(b.tool.startPoint).toEqual([-100, 100]);
      expect(b.tool.mousePoint[0]).toBeCloseTo(60);
      expect(b.tool.mousePoint[1]).toBeCloseTo(150);
      expect(b.emitted).toEqual([]);
      // The camera never heard of the press.
      expect(b.camera).toEqual([]);
      b.send('pointerup', kind, 260, 50);
      await settled();
      expect(b.texts()).toEqual(['line([-100, 100], [60, 150])']);
    });

    it(`${who}: after a tapped start, press, slide and lift places the end where it lifts`, async () => {
      const b = bench(LineTool);
      b.tap(kind, 100, 100);
      b.stroke(kind, [300, 300], [260, 50]);
      await settled();
      expect(b.texts()).toEqual(['line([-100, 100], [60, 150])']);
    });

    it(`${who}: the size rides along as a readout while it is down, and takes no focus`, () => {
      const b = bench(LineTool);
      b.stroke(kind, [100, 100], [260, 102], false);
      expect(b.readoutShown()).toBe(true);
      expect(b.readout().value).toBe('160');
      expect(document.activeElement).not.toBe(b.readout());
    });
  }

  it('a pen that hovers keeps the mouse\'s model: its taps draw, its drag does not', async () => {
    const b = bench(LineTool);
    // Seen above the glass.
    b.send('pointermove', 'pen', 100, 100, { buttons: 0 });
    b.stroke('pen', [100, 100], [260, 50]);
    expect(b.tool.startPoint).toBeNull();
    // The drag was the camera's to have.
    expect(b.camera).toEqual(['7@100,100']);
    b.tap('pen', 100, 100);
    b.send('pointermove', 'pen', 200, 80, { buttons: 0 });
    expect(b.tool.mousePoint).toEqual([0, 120]);
    b.tap('pen', 260, 50);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [60, 150])']);
  });

  it('a second finger gives the stroke up: no point stays, and both fingers reach the camera', async () => {
    const b = bench(LineTool);
    b.stroke('touch', [100, 100], [200, 80], false);
    expect(b.tool.startPoint).toEqual([-100, 100]);
    b.send('pointerdown', 'touch', 320, 100, { pointerId: 8, isPrimary: false, buttons: 1 });
    // The start the stroke had placed is gone with it.
    expect(b.tool.startPoint).toBeNull();
    expect(b.camera).toEqual(['7@200,80', '8@320,100']);
    b.send('pointerup', 'touch', 200, 80);
    b.send('pointerup', 'touch', 320, 100, { pointerId: 8, isPrimary: false });
    await settled();
    expect(b.emitted).toEqual([]);
  });

  it('a second finger under a slide that refines a tapped start leaves that start where it was', () => {
    const b = bench(LineTool);
    b.tap('touch', 100, 100);
    b.stroke('touch', [300, 300], [260, 50], false);
    b.send('pointerdown', 'touch', 320, 100, { pointerId: 8, isPrimary: false, buttons: 1 });
    expect(b.tool.startPoint).toEqual([-100, 100]);
  });
});

describe('the keys of a drawing tool, as chips', () => {
  it('are not shown to a mouse, and are to a finger', () => {
    const b = bench(LineTool);
    expect(b.chipsShown()).toBe(false);
    b.tap('touch', 100, 100);
    expect(b.chipsShown()).toBe(true);
    expect([...b.container.querySelectorAll('[data-chip]')].map((chip) => chip.textContent)).toEqual(['Type size', 'Free', 'Cancel']);
  });

  it('Cancel sends the Escape the key sends', () => {
    const b = bench(LineTool);
    const keys: string[] = [];
    const heard = (e: KeyboardEvent): void => {
      keys.push(e.key);
    };
    window.addEventListener('keydown', heard);
    try {
      b.tap('touch', 100, 100);
      b.chip('escape')!.click();
    } finally {
      window.removeEventListener('keydown', heard);
    }
    expect(keys).toEqual(['Escape']);
    // The line tool's own Escape dropped the started line.
    expect(b.tool.startPoint).toBeNull();
  });

  it('Free latches what holding Ctrl does: no automatic horizontal, the line as drawn', async () => {
    const b = bench(LineTool);
    b.tap('touch', 100, 100);
    b.chip('ctrl')!.click();
    expect(b.chip('ctrl')!.getAttribute('aria-pressed')).toBe('true');
    b.tap('touch', 260, 103);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [60, 97])']);
    expect(b.emitted[0].constraints).toEqual([]);
    // Latched until it is tapped again, not for one click.
    b.chip('ctrl')!.click();
    b.tap('touch', 100, 200);
    b.tap('touch', 260, 203);
    await settled();
    expect(b.texts()[1]).toBe('line([-100, 0], [60, 0])');
  });

  it('Free straightens and frees the band at once, as the key going down does', () => {
    const b = bench(LineTool);
    b.tap('touch', 100, 100);
    b.stroke('touch', [200, 150], [260, 103], false);
    expect(b.readoutShown()).toBe(true);
    b.chip('ctrl')!.click();
    // A free line has no H or V to read out.
    expect(b.readoutShown()).toBe(false);
  });

  it('Type size keeps the size open at the lift; typed and confirmed, it is the dimension a mouse gets for typing it', async () => {
    const b = bench(LineTool);
    b.tap('touch', 100, 100);
    b.chip('size')!.click();
    b.stroke('touch', [200, 150], [260, 102]);
    await settled();
    // The lift placed nothing: the readout waits.
    expect(b.emitted).toEqual([]);
    expect(b.readoutShown()).toBe(true);
    expect(b.readout().value).toBe('160');

    // A tap on the canvas only points somewhere else while it waits.
    b.tap('touch', 300, 101);
    await settled();
    expect(b.emitted).toEqual([]);
    expect(b.readout().value).toBe('200');

    const field = b.readout();
    field.focus();
    field.value = '45';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    b.container.querySelector<HTMLButtonElement>('.expression-wrapper [data-entry-action="confirm"]')!.click();
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [-55, 100])']);
    expect(b.emitted[0].constraints.map((c) => c.kind)).toEqual(['horizontal', 'distance']);
    expect(b.emitted[0].constraints[1].valueExpr).toBe('45');
  });

  it('a value typed by a finger is not committed by a tap elsewhere: the tap only points', async () => {
    const b = bench(LineTool);
    b.tap('touch', 100, 100);
    b.stroke('touch', [200, 150], [260, 102], false);
    const field = b.readout();
    field.focus();
    field.value = '45';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    b.send('pointerup', 'touch', 260, 102);
    await settled();
    expect(b.emitted).toEqual([]);
    expect(b.tool.startPoint).toEqual([-100, 100]);
    expect(b.readoutShown()).toBe(true);
  });

  it('a mouse\'s click commits a typed value, as it always has', async () => {
    const b = bench(LineTool);
    b.click(100, 100);
    b.send('pointermove', 'mouse', 260, 102);
    const field = b.readout();
    field.value = '45';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    b.send('pointerdown', 'mouse', 260, 102, { buttons: 1 });
    b.send('pointerup', 'mouse', 260, 102);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [-55, 100])']);
    expect(b.emitted[0].constraints.map((c) => c.kind)).toEqual(['horizontal', 'distance']);
  });
});

describe('the rectangle tool, a shape of two sizes', () => {
  const FOUR = [
    'line([-100, 100], [0, 100])',
    'line([0, 100], [0, 40])',
    'line([0, 40], [-100, 40])',
    'line([-100, 40], [-100, 100])',
  ];

  it('a mouse: a corner, the width, the height', async () => {
    const b = bench(RectTool, false);
    b.click(100, 100);
    b.click(200, 160);
    await settled();
    expect(b.emitted).toEqual([]);
    b.click(200, 160);
    await settled();
    expect(b.texts()).toEqual(FOUR);
  });

  it('a finger: three taps, as the three clicks', async () => {
    const b = bench(RectTool, false);
    b.tap('touch', 100, 100);
    b.tap('touch', 200, 160);
    await settled();
    expect(b.emitted).toEqual([]);
    // The height waits in its readout, which a finger could type into.
    expect(b.readoutShown()).toBe(true);
    expect(b.readout().value).toBe('60');
    b.tap('touch', 200, 160);
    await settled();
    expect(b.texts()).toEqual(FOUR);
  });

  it('a finger: one stroke from corner to corner is the whole rectangle', async () => {
    const b = bench(RectTool, false);
    b.stroke('touch', [100, 100], [200, 160]);
    await settled();
    expect(b.texts()).toEqual(FOUR);
    expect(b.tool.startPoint).toBeNull();
  });

  it('a stroke along one axis has no rectangle in it yet: it sets the width, as a click does', async () => {
    const b = bench(RectTool, false);
    b.stroke('touch', [100, 100], [200, 100]);
    await settled();
    expect(b.emitted).toEqual([]);
    expect(b.tool.expressionPhase).toBe('height');
    b.tap('touch', 200, 160);
    await settled();
    expect(b.texts()).toEqual(FOUR);
  });
});

describe('the circle tool, a centre and a size', () => {
  it('a mouse: centre, rim', async () => {
    const b = bench(CircleTool);
    b.click(200, 200);
    b.click(230, 240);
    await settled();
    expect(b.texts()).toEqual(['circle([0, 0], 100)']);
  });

  it('a finger: one stroke from the centre out', async () => {
    const b = bench(CircleTool);
    b.stroke('touch', [200, 200], [230, 240]);
    await settled();
    expect(b.texts()).toEqual(['circle([0, 0], 100)']);
  });

  it('a finger: two taps', async () => {
    const b = bench(CircleTool);
    b.tap('touch', 200, 200);
    b.tap('touch', 230, 240);
    await settled();
    expect(b.texts()).toEqual(['circle([0, 0], 100)']);
  });
});

describe('the 3-point arc tool, three points', () => {
  it('a finger: one stroke lays the chord, a second pulls the arc', async () => {
    const b = bench(ThreePointArcTool);
    b.stroke('touch', [100, 200], [300, 200]);
    await settled();
    // Start and end are down; the bulge is still to come.
    expect(b.emitted).toEqual([]);
    expect(b.tool.startPoint).toEqual([-100, 0]);
    expect(b.tool.endPoint).toEqual([100, 0]);
    b.stroke('touch', [220, 180], [200, 100]);
    await settled();
    expect(b.emitted).toHaveLength(1);
    expect(b.emitted[0].geometry[0].kind).toBe('arc');
  });

  it('a mouse and a finger tapping write the same arc', async () => {
    const mouse = bench(ThreePointArcTool);
    mouse.click(100, 200);
    mouse.click(300, 200);
    mouse.click(200, 100);
    await settled();
    const finger = bench(ThreePointArcTool);
    finger.tap('touch', 100, 200);
    finger.tap('touch', 300, 200);
    finger.tap('touch', 200, 100);
    await settled();
    expect(mouse.texts()).toHaveLength(1);
    expect(finger.texts()).toEqual(mouse.texts());
  });

  it('has a chip for Shift as well as for Ctrl', () => {
    const b = bench(ThreePointArcTool);
    b.tap('touch', 100, 200);
    expect(b.chip('shift')).not.toBeNull();
    b.chip('shift')!.click();
    expect(b.tool.shiftHeld).toBe(true);
    b.chip('shift')!.click();
    expect(b.tool.shiftHeld).toBe(false);
  });
});

describe('the polyline tool, a chain', () => {
  it('a finger: the first stroke opens the chain and draws a segment, each later one adds a vertex where it lifts', async () => {
    const b = bench(PolylineTool);
    b.stroke('touch', [100, 100], [200, 160]);
    await settled();
    expect(b.texts()).toEqual(['line([-100, 100], [0, 40])']);
    b.stroke('touch', [320, 320], [300, 60]);
    await settled();
    expect(b.texts()).toHaveLength(2);
    expect(b.texts()[1]).toContain('[100, 140]');
  });

  it('Escape\'s chip reads Done while a chain is open, and ends it', async () => {
    const b = bench(PolylineTool);
    b.tap('touch', 100, 100);
    expect(b.chip('escape')!.textContent).toBe('Done');
    // The toolbar is what offers Escape to the tool first; stand in for it.
    const toolbar = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        b.tool.handleEscape();
      }
    };
    window.addEventListener('keydown', toolbar);
    try {
      b.chip('escape')!.click();
    } finally {
      window.removeEventListener('keydown', toolbar);
    }
    expect(b.tool.startPoint).toBeNull();
    expect(b.chip('escape')!.textContent).toBe('Cancel');
  });

  it('a second finger under the stroke that opened the chain closes it again, with nothing written', async () => {
    const b = bench(PolylineTool);
    b.stroke('touch', [100, 100], [200, 160], false);
    b.send('pointerdown', 'touch', 320, 100, { pointerId: 8, isPrimary: false, buttons: 1 });
    await settled();
    expect(b.tool.startPoint).toBeNull();
    expect(b.emitted).toEqual([]);
  });

  it('the mode badge is a label beside a mouse\'s cursor, and a button for a finger: a tap is the Space', () => {
    const b = bench(PolylineTool);
    const badge = b.container.querySelector<HTMLElement>('[data-ref="polyline-mode"]')!;
    const pressable = badge.firstElementChild as HTMLElement;
    expect(badge.classList.contains('pointer-events-none')).toBe(true);
    pressable.click();
    expect(badge.textContent).toContain('Line');
    expect(badge.textContent).toContain('Space');

    b.tap('touch', 100, 100);
    expect(badge.classList.contains('pointer-events-none')).toBe(false);
    expect(pressable.getAttribute('role')).toBe('button');
    pressable.click();
    expect(badge.textContent).toContain('A-Line');

    // The mouse is back: a label again.
    b.send('pointermove', 'mouse', 150, 150);
    expect(badge.classList.contains('pointer-events-none')).toBe(true);
  });
});

describe('the spline tool, a curve that writes every point as it is placed', () => {
  it('a finger\'s stroke places one point, where it lifts: nothing is written at the press', () => {
    const b = bench(SplineTool);
    b.stroke('touch', [100, 100], [200, 160], false);
    expect(b.inserted).toEqual([]);
    b.send('pointerup', 'touch', 200, 160);
    expect(b.inserted).toEqual(['spline([0, 40])']);
  });

  it('a stroke taken away by a second finger writes nothing', () => {
    const b = bench(SplineTool);
    b.stroke('touch', [100, 100], [200, 160], false);
    b.send('pointerdown', 'touch', 320, 100, { pointerId: 8, isPrimary: false, buttons: 1 });
    b.send('pointerup', 'touch', 200, 160);
    expect(b.inserted).toEqual([]);
  });

  it('Escape\'s chip reads Done once the curve has a point', () => {
    const b = bench(SplineTool);
    b.tap('touch', 100, 100);
    expect(b.chip('escape')!.textContent).toBe('Done');
  });
});

describe('the coordinate pill, for a pointer that cannot hover', () => {
  it('is up as soon as the tool is, without a first touch on the canvas', () => {
    // A finger armed the tool: it tapped the toolbar.
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
    const b = bench(LineTool);
    expect(b.tool.pointInput.isVisible).toBe(true);
  });

  it('waits for the cursor under a mouse, as it always has', () => {
    const b = bench(LineTool);
    expect(b.tool.pointInput.isVisible).toBe(false);
    b.send('pointermove', 'mouse', 100, 100);
    expect(b.tool.pointInput.isVisible).toBe(true);
  });
});
