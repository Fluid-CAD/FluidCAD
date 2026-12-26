// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import { ReferenceImageTool } from '../src/interactive/tools/reference-image-tool';
import { ReferenceImagePanel } from '../src/interactive/tools/reference-image-panel';
import { ReferenceImageHandles } from '../src/interactive/tools/reference-image-handles';
import { DimensionInput } from '../src/ui/dimension-input';
import type { LoadedImage } from '../src/scene/reference-image-loader';
import type { PlaneData } from '../src/types';
import { isReplayedPress, reservePressForCamera } from '../src/input/drag-session';

// The Image tool's flows, driven against its panel and a stubbed scene:
// direct manipulation in the viewport (move, corner resize, rotate), the
// two-click calibration, a chosen file uploaded beside the model and a new
// image() statement written into the sketch with the relative path, a
// re-opened statement rewritten, Cancel dropping the
// preview, a refused commit staying open with the reason.

const XY: PlaneData = {
  origin: { x: 0, y: 0, z: 0 }, center: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 }, xDirection: { x: 1, y: 0, z: 0 }, yDirection: { x: 0, y: 1, z: 0 },
};
const SKETCH = { filePath: '/ws/parts/bracket.part.js', line: 7, column: 1 };
const TARGET = { filePath: '/ws/parts/bracket.part.js', line: 8, column: 3 };
const TARGET_KEY = '/ws/parts/bracket.part.js:8:3';
const SEED = { src: 'images/a.png', width: 80, at: [0, 0] as [number, number], angle: 0, opacity: 0.5 };
const PIXEL = { width: 400, height: 200 };
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const image = (w: number, h: number): LoadedImage => ({ source: {} as any, width: w, height: h, close: vi.fn() });

/** One sketch unit per client pixel, the sketch origin at client (500, 500), y up. */
const toSketch = (clientX: number, clientY: number): [number, number] => [clientX - 500, 500 - clientY];
const toClient = (p: [number, number]) => ({ clientX: p[0] + 500, clientY: 500 - p[1] });

/** With `current`, the tool re-opens the image() statement at TARGET seeded from it; without, it places a new picture. */
function makeTool(opts: { current?: { spec: any; pixel: any } | null; commitResult?: { success: boolean; reason?: string } } = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const scene = new Scene();
  const host = {
    current: vi.fn((key: string) => (key === TARGET_KEY ? opts.current ?? null : null)),
    preview: vi.fn(),
    clearPreview: vi.fn(),
  };
  const upload = vi.fn(async (path: string, _data: string) => ({ path: 'parts/images/pic.png', absPath: path.replace(/\/images\/.*$/, '/images/pic.png'), size: 3 }));
  const commit = vi.fn(async () => opts.commitResult ?? { success: true });
  const decode = vi.fn(async () => image(PIXEL.width, PIXEL.height));
  const onRequestExit = vi.fn();
  // The camera is never switched off for a drag any more: the claimed press
  // is kept from it instead. Every write to `enabled` is on record.
  const cameraWrites: boolean[] = [];
  const cameraControls = {
    get enabled() { return true; },
    set enabled(value: boolean) { cameraWrites.push(value); },
  };
  const tool: any = Object.create(ReferenceImageTool.prototype);
  tool.plane = XY;
  tool.canvas = document.createElement('canvas');
  document.body.appendChild(tool.canvas);
  const captures: string[] = [];
  tool.canvas.setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  tool.canvas.releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };
  // What camera-controls is to the real canvas: a bubble-phase listener the
  // claim keeps its presses from.
  const camPresses: { id: number; replayed: boolean }[] = [];
  tool.canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    camPresses.push({ id: e.pointerId, replayed: isReplayedPress(e) });
  });
  tool.canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 1000, right: 1000, bottom: 1000, x: 0, y: 0, toJSON() {} });
  tool.ctx = { scene, cameraControls, requestRender: vi.fn(), subscribeCameraChange: vi.fn(() => () => {}) };
  tool.host = host;
  tool.sketchLocation = SKETCH;
  tool.target = opts.current !== undefined ? TARGET : null;
  tool.onRequestExit = onRequestExit;
  tool.upload = upload;
  tool.commit = commit;
  tool.decode = decode;
  tool.spec = null;
  tool.pixel = null;
  tool.chosen = null;
  tool.pending = null;
  tool.drag = null;
  tool.press = null;
  tool.beforeDrag = null;
  tool.hover = null;
  tool.calibrate = { state: 'idle', points: [] };
  tool.busy = false;
  tool.unsubscribeCamera = null;
  tool.boundPointerDown = tool.handlePointerDown.bind(tool);
  tool.boundPointerMove = tool.handlePointerMove.bind(tool);
  tool.boundPointerUp = tool.handlePointerUp.bind(tool);
  tool.panel = new ReferenceImagePanel(container);
  tool.panel.onOpacity = (opacity: number) => tool.setSpec(tool.spec ? { ...tool.spec, opacity } : null);
  tool.panel.onCalibrate = () => tool.toggleCalibrate();
  tool.panel.onApply = () => void tool.apply();
  tool.panel.onExit = () => tool.cancel();
  tool.panel.onFile = (file: File) => void tool.chooseFile(file);
  tool.handles = new ReferenceImageHandles(XY);
  tool.distanceInput = new DimensionInput(container);
  // The scene stubs: screen → sketch is 1:1 about (500, 500); snapping is identity.
  tool.snapAt = vi.fn((x: number, y: number) => toSketch(x, y));
  tool.tolerances = () => ({ corner: 8, rotate: 12, stem: 28 });
  tool.stem = () => 28;
  tool.midpointClient = (mid: [number, number]) => toClient(mid);
  const root = container.querySelector<HTMLElement>('#fluidcad-reference-image-panel')!;
  const field = (role: string) => root.querySelector<HTMLInputElement>(`[data-role="${role}"]`)!;
  const message = () => root.querySelector<HTMLElement>('[data-role="message"]')!;
  const press = (p: [number, number], init: PointerEventInit = {}) => {
    tool.canvas.dispatchEvent(new PointerEvent('pointerdown', { ...toClient(p), button: 0, bubbles: true, ...init }));
  };
  const moveTo = (p: [number, number], init: PointerEventInit = {}) => {
    window.dispatchEvent(new PointerEvent('pointermove', { ...toClient(p), bubbles: true, ...init }));
  };
  const release = (p: [number, number], init: PointerEventInit = {}) => {
    window.dispatchEvent(new PointerEvent('pointerup', { ...toClient(p), button: 0, bubbles: true, ...init }));
  };
  /** Any other pointer event, sent to the canvas as the browser sends a captured pointer's. */
  const send = (type: string, p: [number, number], init: PointerEventInit = {}) => {
    tool.canvas.dispatchEvent(new PointerEvent(type, { ...toClient(p), button: 0, bubbles: true, ...init }));
  };
  const lastPreview = () => (host.preview.mock.calls[host.preview.mock.calls.length - 1] as any)[0].spec;
  return {
    tool, host, scene, upload, commit, decode, onRequestExit, cameraControls, cameraWrites, camPresses, captures,
    field, message, press, moveTo, release, send, lastPreview,
  };
}

/** One pointer of a kind: pointer 1 is the first contact, any other id a finger that landed beside it. */
const as = (pointerType: 'mouse' | 'touch' | 'pen', pointerId = 1): PointerEventInit => ({
  pointerType, pointerId, isPrimary: pointerId === 1,
});

vi.mock('../src/interactive/sketch-plane-utils', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/interactive/sketch-plane-utils')>();
  return {
    ...original,
    projectToSketch: (_ctx: unknown, _plane: unknown, clientX: number, clientY: number) => [clientX - 500, 500 - clientY],
    pixelToSketchThreshold: (_ctx: unknown, px: number) => px,
    sketchToClient: (_ctx: unknown, _plane: unknown, p: [number, number]) => ({ clientX: p[0] + 500, clientY: 500 - p[1] }),
  };
});

afterEach(() => {
  document.body.innerHTML = '';
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
});

describe('ReferenceImageTool path helpers', () => {
  it('makes a file name path-safe', () => {
    expect(ReferenceImageTool.safeName('My Side View (1).PNG')).toBe('My-Side-View-1-.PNG');
    expect(ReferenceImageTool.safeName('../../etc/passwd')).toBe('passwd');
    expect(ReferenceImageTool.safeName('C:\\pics\\side.png')).toBe('side.png');
    expect(ReferenceImageTool.safeName('***')).toBe('image');
  });

  it('writes the uploaded path relative to the model file folder', () => {
    expect(ReferenceImageTool.relativeSrc('/ws/parts/bracket.part.js', '/ws/parts/images/side-2.png')).toBe('images/side-2.png');
    expect(ReferenceImageTool.relativeSrc('/ws/parts/bracket.part.js', '/ws/other/side.png')).toBe('/ws/other/side.png');
    expect(ReferenceImageTool.relativeSrc('C:\\ws\\bracket.part.js', 'C:\\ws\\images\\a.png')).toBe('images/a.png');
  });

  it('rounds the written record to three decimals', () => {
    expect(ReferenceImageTool.editOf({ src: 'a.png', width: 80.12345, at: [1.00004, -2.5], angle: 10.0004, opacity: 0.33333 }))
      .toEqual({ src: 'a.png', width: 80.123, at: [1, -2.5], angle: 10, opacity: 0.333 });
  });
});

describe('ReferenceImageTool', () => {
  it('re-opens seeded from the statement\'s record: preview in its place, handles and read-out', () => {
    const { tool, host, scene, field } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    expect(host.preview).toHaveBeenLastCalledWith({ key: TARGET_KEY, plane: XY, spec: SEED, modelFile: SKETCH.filePath, image: null });
    expect(field('readout').textContent).toBe('80.00 × 40.00 mm at 0.00, 0.00');
    expect(scene.children).toContain(tool.handles.group);
    expect(tool.handles.group.children.length).toBeGreaterThan(0);
  });

  it('re-opened before its record arrived, seeds from the render that brings it', () => {
    const { tool, host } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    host.current.mockReturnValueOnce(null as any);
    tool.onActivate();
    expect(host.preview).not.toHaveBeenCalled();
    tool.onSceneUpdate([], 'sk');
    expect(host.preview).toHaveBeenLastCalledWith(expect.objectContaining({ key: TARGET_KEY, spec: SEED }));
  });

  it('opens empty for a new picture and draws no handles until a file is chosen', async () => {
    const { tool, host, decode, field } = makeTool();
    tool.onActivate();
    expect(host.preview).not.toHaveBeenCalled();
    expect(tool.handles.group.children.length).toBe(0);
    await tool.chooseFile(new File([new Uint8Array([1, 2, 3])], 'Side View.png', { type: 'image/png' }));
    expect(decode).toHaveBeenCalled();
    // Half the visible width (1000 px = 1000 units), centred on the view.
    expect(host.preview).toHaveBeenLastCalledWith({
      key: null, plane: XY, modelFile: SKETCH.filePath,
      spec: { src: '', width: 500, at: [0, 0], angle: 0, opacity: 0.5 },
      image: expect.objectContaining({ width: 400 }),
    });
    expect(tool.handles.group.children.length).toBeGreaterThan(0);
  });

  it('drags the body to move it, the press kept from the camera while it lasts', () => {
    const { tool, cameraWrites, camPresses, captures, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([10, 5]);
    // The camera never hears of the press, and is not switched off for it.
    expect(camPresses).toEqual([]);
    expect(captures).toEqual(['set:0']);
    moveTo([11, 5]);                      // under the drag threshold: still a click
    expect(lastPreview().at).toEqual([0, 0]);
    moveTo([12, 5]);                      // 2 px: still under the mouse's 3
    expect(lastPreview().at).toEqual([0, 0]);
    moveTo([13, 5]);                      // 3 px: a drag, as ever
    expect(lastPreview().at).toEqual([3, 0]);
    moveTo([30, -5]);
    expect(lastPreview().at).toEqual([20, -10]);
    expect(tool.canvas.style.cursor).toBe('move');
    release([30, -5]);
    expect(tool.drag).toBeNull();
    expect(tool.press).toBeNull();
    expect(captures).toEqual(['set:0', 'release:0']);
    expect(cameraWrites).toEqual([]);
  });

  it('drags a corner to resize about the opposite corner, Shift stretching', () => {
    const { tool, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([40, 20]);                      // the top-right corner
    moveTo([60, 30]);                     // out along the diagonal
    expect(lastPreview().width).toBeCloseTo(100);
    expect(lastPreview().height).toBeUndefined();
    expect(lastPreview().at[0]).toBeCloseTo(10);
    moveTo([60, 0], { shiftKey: true });
    expect(lastPreview().width).toBeCloseTo(100);
    expect(lastPreview().height).toBeCloseTo(20);
    release([60, 0]);
  });

  it('drags the knob to rotate, Shift snapping to 15°', () => {
    const { tool, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([0, 48]);                       // the knob: 28 above the top edge at 20
    moveTo([-10, 0]);
    expect(lastPreview().angle).toBe(90);
    moveTo([10, 9], { shiftKey: true });
    expect(lastPreview().angle).toBe(-45);
    release([10, 9]);
    expect(tool.canvas.style.cursor).not.toBe('grabbing');
  });

  it('a press off the picture is the camera\'s, and hover sets the cursor', () => {
    const { tool, cameraControls, press, moveTo } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([200, 200]);
    expect(cameraControls.enabled).toBe(true);
    expect(tool.pending).toBeNull();
    moveTo([0, 0]);
    expect(tool.canvas.style.cursor).toBe('move');
    moveTo([40, -20]);
    expect(tool.canvas.style.cursor).toBe('nwse-resize');
    moveTo([200, 200]);
    expect(tool.canvas.style.cursor).toBe('default');
  });

  it('calibrates from two clicks and a typed distance, scaling about the centre', () => {
    const { tool, field, press, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    expect(tool.calibrate.state).toBe('first');
    expect(tool.canvas.style.cursor).toBe('crosshair');
    press([-10, 0]);
    expect(tool.calibrate.state).toBe('second');
    press([10, 0]);
    expect(tool.calibrate.state).toBe('distance');
    expect(tool.distanceInput.isVisible).toBe(true);
    const input = document.querySelector<HTMLInputElement>('.dimension-input')!;
    expect(input.value).toBe('20');
    input.value = '50';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(lastPreview().width).toBeCloseTo(200);
    expect(lastPreview().at).toEqual([0, 0]);
    expect(tool.calibrate.state).toBe('idle');
    expect(tool.distanceInput.isVisible).toBe(false);
    expect(field('readout').textContent).toBe('200.00 × 100.00 mm at 0.00, 0.00');
  });

  it('Escape folds a calibration or a drag before it would leave the tool', () => {
    const { tool, field, press } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    expect(tool.handleEscape()).toBe(false);
    field('calibrate').click();
    press([-10, 0]);
    expect(tool.handleEscape()).toBe(true);
    expect(tool.calibrate).toEqual({ state: 'idle', points: [] });
    press([0, 0]);
    expect(tool.handleEscape()).toBe(true);
    expect(tool.pending).toBeNull();
    expect(tool.handleEscape()).toBe(false);
  });

  it('Escape mid-drag leaves the picture where it is, and lets go of the pointer', () => {
    const { tool, cameraWrites, captures, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([10, 5]);
    moveTo([30, 5]);
    expect(tool.handleEscape()).toBe(true);
    expect(lastPreview().at).toEqual([20, 0]);
    expect(captures).toEqual(['set:0', 'release:0']);
    // The pointer is still down: nothing of the folded drag follows it.
    moveTo([60, 5]);
    release([60, 5]);
    expect(lastPreview().at).toEqual([20, 0]);
    expect(cameraWrites).toEqual([]);
  });

  it('uploads a chosen file beside the model and writes a new statement into the sketch with the relative path', async () => {
    const { tool, host, upload, commit, onRequestExit, field } = makeTool();
    tool.onActivate();
    await tool.chooseFile(new File([new Uint8Array([1, 2, 3])], 'Side View.png', { type: 'image/png' }));
    expect(field('file-label').textContent).toBe('Side View.png · 400×200 px');
    field('opacity').value = '30';
    field('opacity').dispatchEvent(new Event('input', { bubbles: true }));
    field('apply').click();
    // Reading the file takes jsdom three immediates in a row: two 1 ms
    // timers only outlast them while the machine is idle.
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
    await flush();
    expect(upload.mock.calls[0][0]).toBe('/ws/parts/images/Side-View.png');
    expect(upload.mock.calls[0][1]).toBe('AQID');
    expect(commit).toHaveBeenCalledWith({ kind: 'create', sketch: SKETCH, image: { src: 'images/pic.png', width: 500, at: [0, 0], angle: 0, opacity: 0.3 } });
    expect(host.clearPreview).toHaveBeenCalled();
    expect(onRequestExit).toHaveBeenCalledTimes(1);
  });

  it('refuses a non-image or oversized file with a message and keeps the dialog', async () => {
    const { tool, decode, message } = makeTool();
    tool.onActivate();
    await tool.chooseFile(new File(['x'], 'notes.txt', { type: 'text/plain' }));
    expect(message().textContent).toBe('Choose a PNG, JPEG, WebP, GIF or BMP image.');
    const big = new File([new Uint8Array(8)], 'big.png', { type: 'image/png' });
    Object.defineProperty(big, 'size', { value: 21 * 1024 * 1024 });
    await tool.chooseFile(big);
    expect(message().textContent).toMatch(/21\.0 MB; the limit is 20 MB/);
    expect(decode).not.toHaveBeenCalled();
  });

  it('Apply on a re-opened statement without a new file rewrites it as the gestures left it', async () => {
    const { tool, upload, commit, field, press, moveTo, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([0, 0]);
    moveTo([5, 2]);
    release([5, 2]);
    field('apply').click();
    await flush();
    expect(upload).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledWith({ kind: 'update', target: TARGET, image: { src: 'images/a.png', width: 80, at: [5, 2], angle: 0, opacity: 0.5 } });
  });

  it('a refused commit keeps the dialog open with the reason', async () => {
    const { tool, onRequestExit, host, field, message } = makeTool({
      current: { spec: SEED, pixel: null },
      commitResult: { success: false, reason: 'No live code buffer' },
    });
    tool.onActivate();
    field('apply').click();
    await flush();
    expect(message().textContent).toBe('No live code buffer');
    expect(onRequestExit).not.toHaveBeenCalled();
    expect(host.clearPreview).not.toHaveBeenCalled();
    expect(field('apply').disabled).toBe(false);
  });

  it('Cancel drops the preview and exits through the toolbar, writing nothing', () => {
    const { tool, commit, host, onRequestExit, field } = makeTool({ current: { spec: SEED, pixel: null } });
    tool.onActivate();
    field('exit').click();
    expect(commit).not.toHaveBeenCalled();
    expect(host.clearPreview).toHaveBeenCalledTimes(1);
    expect(onRequestExit).toHaveBeenCalledTimes(1);
  });

  it('deactivating frees the chosen picture, the handles and the preview', async () => {
    const { tool, host, scene } = makeTool();
    tool.onActivate();
    await tool.chooseFile(new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }));
    const chosen = tool.chosen.image;
    tool.onDeactivate();
    expect(chosen.close).toHaveBeenCalled();
    expect(host.clearPreview).toHaveBeenCalled();
    expect(scene.children).not.toContain(tool.handles.group);
    expect(document.querySelector('#fluidcad-reference-image-panel')).toBeNull();
  });
});

// The drag belongs to the pointer that pressed the picture. It used to take
// every pointer's moves and releases for its own, never heard a cancel, and
// started after 3 px whatever pressed: a finger's tap nudged the picture.
describe('ReferenceImageTool: fingers and pens', () => {
  it('takes a finger\'s or a pen\'s wobble for a tap, and drags past the tap slop', () => {
    for (const kind of ['touch', 'pen'] as const) {
      const { tool, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
      tool.onActivate();
      press([10, 5], as(kind));
      moveTo([16, 5], as(kind));          // 6 px: a mouse's drag twice over, a tap's wobble
      release([16, 5], as(kind));
      expect(lastPreview().at).toEqual([0, 0]);
      expect(tool.press).toBeNull();

      press([10, 5], as(kind));
      moveTo([18, 5], as(kind));          // the slop itself: reached, not left
      expect(lastPreview().at).toEqual([0, 0]);
      moveTo([19, 5], as(kind));
      expect(lastPreview().at).toEqual([9, 0]);
      release([19, 5], as(kind));
      document.body.innerHTML = '';
    }
  });

  it('follows the pointer that pressed and no other', () => {
    const { tool, cameraWrites, camPresses, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([10, 5], as('pen'));
    moveTo([30, 5], as('pen'));
    expect(lastPreview().at).toEqual([20, 0]);
    // The palm of the hand that holds the pen: its moves are not the drag's,
    // its lift is not a drop, and its press is neither a grab nor the camera's.
    moveTo([-200, 90], as('touch', 7));
    expect(lastPreview().at).toEqual([20, 0]);
    release([-200, 90], as('touch', 7));
    expect(tool.drag).not.toBeNull();
    press([0, 0], { pointerType: 'touch', pointerId: 5, isPrimary: true });
    expect(camPresses).toEqual([]);
    expect(tool.drag).not.toBeNull();
    moveTo([40, 5], as('pen'));
    expect(lastPreview().at).toEqual([30, 0]);
    release([40, 5], as('pen'));
    expect(tool.drag).toBeNull();
    expect(lastPreview().at).toEqual([30, 0]);
    expect(cameraWrites).toEqual([]);
  });

  it('puts the picture back when the browser cancels the pointer or the capture is lost', () => {
    for (const end of ['pointercancel', 'lostpointercapture']) {
      const { tool, cameraWrites, press, moveTo, release, send, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
      tool.onActivate();
      press([40, 20], as('touch'));       // the top-right corner
      moveTo([60, 30], as('touch'));
      expect(lastPreview().width).toBeCloseTo(100);
      send(end, [60, 30], as('touch'));
      expect(lastPreview()).toEqual(SEED);
      expect(tool.drag).toBeNull();
      expect(tool.press).toBeNull();
      // The pointer's later lift drops nothing.
      release([90, 45], as('touch'));
      expect(lastPreview()).toEqual(SEED);
      expect(cameraWrites).toEqual([]);
      document.body.innerHTML = '';
    }
  });

  it('gives a second finger, and the first with it, to the camera — the picture back where it was', () => {
    const { tool, cameraWrites, camPresses, press, moveTo, release, lastPreview } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([10, 5], as('touch'));
    moveTo([30, 5], as('touch'));
    expect(lastPreview().at).toEqual([20, 0]);
    press([-10, -5], as('touch', 2));     // on the picture, as it happens
    expect(lastPreview()).toEqual(SEED);
    expect(tool.drag).toBeNull();
    expect(tool.pending).toBeNull();
    expect(camPresses).toEqual([{ id: 1, replayed: true }, { id: 2, replayed: false }]);
    // The pinch that follows moves no picture.
    moveTo([50, 5], as('touch'));
    moveTo([-50, -5], as('touch', 2));
    release([50, 5], as('touch'));
    release([-50, -5], as('touch', 2));
    expect(lastPreview()).toEqual(SEED);
    expect(cameraWrites).toEqual([]);
  });

  it('a finger gives a calibration point by a tap, taken where it lifts, and its press is left to the camera', () => {
    const { tool, field, press, release, camPresses } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('touch'));
    // Nothing yet: the press may be the first finger of a pinch.
    expect(tool.calibrate.points).toHaveLength(0);
    expect(tool.calibrate.state).toBe('first');
    // Not stopped: the camera's gate holds a finger back while it is a tap.
    expect(camPresses).toEqual([{ id: 1, replayed: false }]);
    release([-8, 1], as('touch'));
    expect(tool.calibrate.points).toEqual([[-8, 1]]);
    expect(tool.calibrate.state).toBe('second');

    press([10, 0], as('touch'));
    expect(tool.calibrate.state).toBe('second');
    release([10, 0], as('touch'));
    expect(tool.calibrate.state).toBe('distance');
    expect(document.querySelector<HTMLInputElement>('.dimension-input')!.value).toBe('18.03');
  });

  it('takes no calibration point from either finger of a pinch', () => {
    const { tool, field, press, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('touch'));
    press([10, 0], as('touch', 2));
    expect(tool.calibrate.points).toHaveLength(0);
    // The fingers lift where they landed: still no tap of either.
    release([10, 0], as('touch', 2));
    release([-10, 0], as('touch'));
    expect(tool.calibrate.points).toHaveLength(0);
    expect(tool.calibrate.state).toBe('first');
  });

  it('takes no calibration point from a finger that slid: that moved the view', () => {
    const { tool, field, press, moveTo, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('touch'));
    moveTo([20, 0], as('touch'));
    release([20, 0], as('touch'));
    expect(tool.calibrate.points).toHaveLength(0);
    expect(tool.calibrate.state).toBe('first');
  });

  it('takes no calibration point from another pointer\'s lift, nor from a press kept for the camera', () => {
    const { tool, field, press, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('touch'));
    release([-10, 0], as('touch', 3));
    expect(tool.calibrate.points).toHaveLength(0);
    release([-10, 0], as('touch'));
    expect(tool.calibrate.points).toHaveLength(1);

    // Fingers only navigate: the gate keeps the press for the camera.
    const reserved = new PointerEvent('pointerdown', { clientX: 510, clientY: 500, button: 0, bubbles: true, ...as('touch') });
    reservePressForCamera(reserved);
    tool.canvas.dispatchEvent(reserved);
    release([10, 0], as('touch'));
    expect(tool.calibrate.points).toHaveLength(1);
    expect(tool.calibrate.state).toBe('second');
  });

  it('a pen gives a calibration point by a tap too, a mouse by its press as before', () => {
    const { tool, field, press, release, camPresses } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('pen'));
    expect(tool.calibrate.points).toHaveLength(0);
    release([-10, 0], as('pen'));
    expect(tool.calibrate.points).toEqual([[-10, 0]]);
    camPresses.length = 0;

    // The mouse: the point at the press, and the press kept from the camera.
    press([10, 0], as('mouse'));
    expect(tool.calibrate.state).toBe('distance');
    expect(camPresses).toEqual([]);
  });

  it('Escape forgets a calibration tap in progress', () => {
    const { tool, field, press, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    field('calibrate').click();
    press([-10, 0], as('touch'));
    expect(tool.handleEscape()).toBe(true);
    field('calibrate').click();
    release([-10, 0], as('touch'));
    expect(tool.calibrate.points).toHaveLength(0);
  });

  it('reaches further for a handle under a pen, and further still under a finger', () => {
    // 11 px right of the top-right corner (40, 20): off the picture, past the mouse's 9 px.
    const beside: [number, number] = [51, 20];
    const hitWith = (kind: 'mouse' | 'pen' | 'touch') => {
      const { tool, press, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
      delete tool.tolerances;             // the tool's own reaches, not the rig's
      tool.onActivate();
      press(beside, as(kind));
      const hit = tool.pending?.hit ?? null;
      release(beside, as(kind));
      document.body.innerHTML = '';
      return hit;
    };
    expect(hitWith('mouse')).toBeNull();
    expect(hitWith('pen')).toEqual({ part: 'corner', corner: 'tr' });      // 9 × 1.25 = 11.25
    expect(hitWith('touch')).toEqual({ part: 'corner', corner: 'tr' });    // 9 × 1.5 = 13.5
  });

  it('lights no handle under a finger, which is nowhere once it lifts', () => {
    const { tool, press, moveTo, release } = makeTool({ current: { spec: SEED, pixel: PIXEL } });
    tool.onActivate();
    press([40, 20], as('touch'));
    moveTo([60, 30], as('touch'));
    release([60, 30], as('touch'));
    expect(tool.hover).toBeNull();
  });
});
