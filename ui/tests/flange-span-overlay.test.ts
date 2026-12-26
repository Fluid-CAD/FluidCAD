// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A partial flange's distances on the model: the three dimensions along the
// edge, the ones the placement edits open for typing on a click, and the
// arrow at each end of the flange drags that end along the edge in steps of
// the grid.

import { PerspectiveCamera, Raycaster, Scene, Vector2, Vector3 } from 'three';
import {
  FlangeSpanOverlay, type FlangeSpanDimension, type FlangeSpanFrame, type FlangeSpanHost,
} from '../src/interactive/create-feature/flange-span-overlay';
import { runFrameHooks } from '../src/meshes/frame-hooks';
import type { Viewer } from '../src/viewer';

const W = 800;
const H = 600;

function makeRect(el: HTMLElement): void {
  el.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0,
    toJSON: () => ({}),
  }) as DOMRect;
}

function pointer(type: string, clientX: number, clientY: number, pointerType?: string): PointerEvent {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: 1 });
  (e as any).pointerId = 1;
  if (pointerType) {
    (e as any).pointerType = pointerType;
  }
  return e as unknown as PointerEvent;
}

type Placement = 'full' | 'centred' | 'start' | 'end' | 'both';

const EDITABLE: Record<Placement, Record<FlangeSpanDimension, boolean>> = {
  full: { start: false, width: false, end: false },
  centred: { start: false, width: true, end: false },
  start: { start: true, width: true, end: false },
  end: { start: false, width: true, end: true },
  both: { start: true, width: false, end: true },
};

/** A 100 long edge along +x from (-50, 0, 0), its wall on the +y side, the flange 25 from its start and 15 from its end. */
function mount(placement: Placement = 'both') {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  makeRect(container);
  makeRect(canvas);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  const camera = new PerspectiveCamera(50, W / H, 0.1, 2000);
  camera.position.set(0, -120, 120);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const world = new Scene();
  const interceptors: (() => boolean)[] = [];
  const viewer = {
    sceneContext: {
      scene: world,
      renderer: { domElement: canvas, getSize: (target: Vector2) => target.set(W, H) },
      camera,
      cameraControls: { getTarget: (target: Vector3) => target.set(0, 0, 0) },
      createPickingRaycaster: (ndcX: number, ndcY: number) => {
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
        return raycaster;
      },
      requestRender: () => {},
    },
    addClickInterceptor: (fn: () => boolean) => {
      interceptors.push(fn);
      return () => { interceptors.splice(interceptors.indexOf(fn), 1); };
    },
    addHoverSuppressor: () => () => {},
  };

  const state: { frame: FlangeSpanFrame | null; placement: Placement } = {
    placement,
    frame: {
      origin: [-50, 0, 0], along: [1, 0, 0], outward: [0, -1, 0], up: [0, 0, 1],
      edgeLength: 100, spanStart: 25, spanLength: 60,
    },
  };
  const calls: string[] = [];
  let overlay: FlangeSpanOverlay;
  const host: FlangeSpanHost = {
    getEdgeFrame: () => state.frame,
    getPlacementKind: () => state.placement,
    editableDimensions: () => EDITABLE[state.placement],
    setSpanEnd: (which, distance) => {
      calls.push(`${which}=${distance}`);
      const frame = state.frame!;
      const end = frame.edgeLength - frame.spanStart - frame.spanLength;
      state.frame = which === 'start'
        ? { ...frame, spanStart: distance, spanLength: frame.edgeLength - distance - end }
        : { ...frame, spanLength: frame.edgeLength - frame.spanStart - distance };
      overlay.refresh();
    },
    setSpanWidth: (width) => {
      calls.push(`width=${width}`);
      state.frame = { ...state.frame!, spanLength: width };
      overlay.refresh();
    },
  };
  overlay = new FlangeSpanOverlay(viewer as unknown as Viewer, container, host);

  const toClient = (point: Vector3) => {
    const p = point.clone().project(camera);
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
  };
  /** Park the values where a frame would: the layout runs from the render loop. */
  const frame = () => {
    world.updateMatrixWorld(true);
    runFrameHooks(viewer.sceneContext.renderer as never, camera);
  };
  return {
    container, world, overlay, state, calls, frame,
    /** A click on the viewport at a world point, as the viewer reports it to its interceptors. */
    clickAt: (point: Vector3, pointerType?: string) => {
      const p = toClient(point);
      container.dispatchEvent(pointer('pointerdown', p.x, p.y, pointerType));
      return interceptors.some(fn => fn());
    },
    drag: (from: Vector3, to: Vector3) => {
      world.updateMatrixWorld(true);
      const a = toClient(from);
      const b = toClient(to);
      canvas.dispatchEvent(pointer('pointerdown', a.x, a.y));
      canvas.dispatchEvent(pointer('pointermove', (a.x + b.x) / 2, (a.y + b.y) / 2));
      canvas.dispatchEvent(pointer('pointermove', b.x, b.y));
      canvas.dispatchEvent(pointer('pointerup', b.x, b.y));
    },
    input: () => container.querySelector<HTMLInputElement>('.expression-input'),
    typed: (text: string) => {
      const input = container.querySelector<HTMLInputElement>('.expression-input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    },
  };
}

/** The middle of each dimension's line: 14 off the edge, away from the wall. */
const LABEL_AT: Record<FlangeSpanDimension, Vector3> = {
  start: new Vector3(-37.5, -14, 0),
  width: new Vector3(5, -14, 0),
  end: new Vector3(42.5, -14, 0),
};

// jsdom has no 2D canvas to rasterise a label on; the files of a run share
// their modules, so the canvas is stood in for rather than the texture module.
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (text: string) => ({ width: text.length * 10 }),
    fillText: () => {},
  } as unknown as CanvasRenderingContext2D);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('FlangeSpanOverlay — dimensions', () => {
  it('draws the distance from the start, the width and the distance from the end', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    expect(rig.overlay.drawnDimensions()).toEqual([
      { which: 'start', value: 25, editable: true },
      { which: 'width', value: 60, editable: false },
      { which: 'end', value: 15, editable: true },
    ]);
  });

  it('marks as editable only what the placement edits', () => {
    for (const placement of ['centred', 'start', 'end', 'both'] as const) {
      const rig = mount(placement);
      rig.overlay.refresh();
      const editable = Object.fromEntries(rig.overlay.drawnDimensions().map(d => [d.which, d.editable]));
      expect(editable).toEqual(EDITABLE[placement]);
      rig.overlay.dispose();
    }
  });

  it('draws nothing for a flange over its whole edge, or with no preview', () => {
    const rig = mount('full');
    rig.overlay.refresh();
    expect(rig.overlay.drawnDimensions()).toEqual([]);
    rig.state.placement = 'both';
    rig.state.frame = null;
    rig.overlay.refresh();
    expect(rig.overlay.drawnDimensions()).toEqual([]);
  });

  it('leaves out a distance of nothing', () => {
    const rig = mount('start');
    rig.state.frame = { ...rig.state.frame!, spanStart: 0, spanLength: 60 };
    rig.overlay.refresh();
    expect(rig.overlay.drawnDimensions().map(d => d.which)).toEqual(['width', 'end']);
  });

  it('takes its meshes off the scene when cleared', () => {
    const rig = mount('both');
    const before = rig.world.children.length;
    rig.overlay.refresh();
    expect(rig.world.children.length).toBeGreaterThan(before);
    rig.overlay.clear();
    expect(rig.overlay.drawnDimensions()).toEqual([]);
    expect(rig.world.children.length).toBe(before);
  });
});

describe('FlangeSpanOverlay — typing a value on the model', () => {
  it('a click on an editable value opens it, and Enter writes the distance', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(LABEL_AT.start)).toBe(true);
    expect(rig.input()!.value).toBe('25');
    rig.typed('40');
    expect(rig.calls).toEqual(['start=40']);
    // The dimensions follow the new span.
    expect(rig.overlay.drawnDimensions().map(d => d.value)).toEqual([40, 45, 15]);
  });

  it.each(['mouse', 'touch', 'pen'] as const)('a value a %s taps opens focused: it was asked for', (kind) => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(LABEL_AT.start, kind)).toBe(true);
    expect(document.activeElement).toBe(rig.input());
    // The suite shares one window: leave it believing in a mouse.
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
  });

  it('writes the other end from its own dimension, and arithmetic as its value', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(LABEL_AT.end)).toBe(true);
    rig.typed('10 + 2.5');
    expect(rig.calls).toEqual(['end=12.5']);
  });

  it('writes the width from the width dimension', () => {
    const rig = mount('centred');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(LABEL_AT.width)).toBe(true);
    expect(rig.input()!.value).toBe('60');
    rig.typed('50');
    expect(rig.calls).toEqual(['width=50']);
  });

  it('a click on a value the placement does not edit is an ordinary click', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(LABEL_AT.width)).toBe(false);
    expect(rig.calls).toEqual([]);
  });

  it('a click anywhere else is an ordinary click', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    expect(rig.clickAt(new Vector3(0, 40, 0))).toBe(false);
  });

  it('refuses a negative distance', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.frame();
    rig.clickAt(LABEL_AT.start);
    rig.typed('-5');
    expect(rig.calls).toEqual([]);
  });
});

describe('FlangeSpanOverlay — dragging an end', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('the end arrow dragged outward shortens the distance from the edge\'s end, in whole grid steps', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    // The flange ends at x = 35; its arrow points along +x.
    rig.drag(new Vector3(38, 0, 0), new Vector3(45.3, 0, 0));
    expect(rig.calls.length).toBeGreaterThan(0);
    const last = rig.calls[rig.calls.length - 1];
    expect(last.startsWith('end=')).toBe(true);
    // 15 less the 7.3 dragged is 7.7; the grid's step at this zoom is 10.
    expect(last).toBe('end=10');
    expect(rig.state.frame!.spanStart).toBe(25);
  });

  it('the start arrow dragged outward shortens the distance from the edge\'s start', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    // The flange starts at x = -25; its arrow points along -x.
    rig.drag(new Vector3(-28, 0, 0), new Vector3(-40, 0, 0));
    // 25 less the 12 dragged is 13: the nearest grid step is 10.
    expect(rig.calls[rig.calls.length - 1]).toBe('start=10');
    // The other end stayed where it was.
    const frame = rig.state.frame!;
    expect(frame.edgeLength - frame.spanStart - frame.spanLength).toBe(15);
  });

  it('an end cannot be dragged past the edge\'s end', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.drag(new Vector3(38, 0, 0), new Vector3(80, 0, 0));
    expect(rig.calls[rig.calls.length - 1]).toBe('end=0');
  });

  it('an end cannot be dragged through the other end', () => {
    const rig = mount('both');
    rig.overlay.refresh();
    rig.drag(new Vector3(38, 0, 0), new Vector3(-45, 0, 0));
    // The other end stands 25 from the start: the flange keeps a grid step (10) of width.
    expect(rig.calls[rig.calls.length - 1]).toBe('end=65');
  });
});
