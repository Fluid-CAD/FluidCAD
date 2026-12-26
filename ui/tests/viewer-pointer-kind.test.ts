// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrthographicCamera, Scene } from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { clickIsAdditive, fatLineThresholdFor, Viewer, type SelectionModifiers } from '../src/viewer';
import { SceneContext } from '../src/scene/scene-context';
import { MeasureController } from '../src/ui/measure/measure-controller';
import { edgePickRadiusPx, longPressMs, type PointerKind } from '../src/input/pointer-kind';
import { PRESS_HIGHLIGHT_MS } from '../src/input/viewer-gestures';
import { CameraGate } from '../src/input/camera-gate';
import { resetInputMode, setPenMode } from '../src/input/input-mode';
import { viewerSettings } from '../src/scene/viewer-settings';
import type { SubSelection } from '../src/types';

// The 3D view picks from pointer events: a mouse's, a finger's and a pen's
// alike, as they happen. A finger's and a pen's taps add to the selection (a
// tablet has no Ctrl), a tap on empty space clears it, a press held still
// opens the menu where it was made, and a line is picked from as far as that
// pointer needs. A mouse does exactly what it did. The mouse events a
// browser adds after a tap are not listened to any more: every tap below
// sends them, and is still answered once.

const proto = Viewer.prototype as unknown as Record<string, (...args: any[]) => any>;

type Pick = { shapeId: string; sub: SubSelection; instanceId?: string } | null;

const FACE: Pick = { shapeId: 'box', sub: { type: 'face', index: 2 } };
const EDGE: Pick = { shapeId: 'box', sub: { type: 'edge', index: 5 } };

function pointer(type: string, kind: PointerKind, x: number, y: number, init: PointerEventInit = {}): PointerEvent {
  const lifting = type === 'pointerup' || type === 'pointercancel';
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType: kind,
    pointerId: 1,
    isPrimary: true,
    clientX: x,
    clientY: y,
    // As a browser reports them: a move names no button, a lift leaves none down.
    button: type === 'pointermove' ? -1 : 0,
    buttons: lifting ? 0 : 1,
    ...init,
  });
}

function mouse(type: string, x: number, y: number, init: MouseEventInit = {}): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, ...init });
}

const disposers: (() => void)[] = [];

/**
 * A canvas with the viewer's gestures on it, feeding a measure selection the
 * way main.ts does in neutral mode. `under` is what the next pick finds.
 */
function rig() {
  const canvas = document.createElement('canvas');
  document.body.appendChild(canvas);
  const state = { under: null as Pick };
  const seen: SelectionModifiers[] = [];

  const measure = {
    entities: [] as { shapeId: string; sub: SubSelection }[],
    panelOpen: false,
    setSelection(next: { shapeId: string; sub: SubSelection }[]) {
      this.entities = next;
    },
  };
  const handleClick = MeasureController.prototype.handleClick as (...args: unknown[]) => unknown;

  const menu = vi.fn();
  const doubleClick = vi.fn();
  const hovers: string[] = [];
  // The viewer's own handlers, on an object with just the state they read.
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    ctx: { renderer: { domElement: canvas } },
    modeManager: { isSketchMode: false },
    sketchCameraHeld: false,
    assemblyController: null,
    pickOverlay: null,
    hoverRafId: null,
    hoverSuppressForInstance: null,
    isPointerDown: false,
    clickIntercepted: () => false,
    clearHover: () => { hovers.push('clear'); },
    updateHover: (x: number, y: number, whilePressed = false) => { hovers.push(`${whilePressed ? 'press' : 'hover'}@${x},${y}`); },
    pickAt: () => state.under,
    pickOverlayHolds: () => false,
    doubleClickHandler: doubleClick,
    contextMenuHandler: menu,
    selectionHandler: (shapeId: string | null, sub: SubSelection, _instanceId: string | null, modifiers: SelectionModifiers) => {
      seen.push(modifiers);
      handleClick.call(measure, shapeId, sub, modifiers.additive);
    },
  });
  proto.initGestures.call(viewer);
  disposers.push(() => viewer.gestures.dispose());

  return {
    canvas,
    menu,
    doubleClick,
    hovers,
    seen,
    state,
    selection: () => measure.entities.map(e => `${e.sub.type}:${e.sub.index}`),
    /** A mouse click: the pointer events, and the mouse events a browser derives from them. */
    click(under: Pick, init: MouseEventInit = {}, x = 100, y = 100) {
      state.under = under;
      canvas.dispatchEvent(pointer('pointerdown', 'mouse', x, y, init));
      canvas.dispatchEvent(mouse('mousedown', x, y, init));
      canvas.dispatchEvent(pointer('pointerup', 'mouse', x, y, init));
      canvas.dispatchEvent(mouse('mouseup', x, y, init));
      canvas.dispatchEvent(mouse('click', x, y, init));
    },
    /**
     * A finger's or a pen's tap as Chromium delivers it: the pointer events
     * as they happen, the mouse events in one burst after the lift, all at
     * the lift point.
     */
    tap(kind: 'touch' | 'pen', under: Pick, x = 100, y = 100, liftX = x, liftY = y) {
      state.under = under;
      canvas.dispatchEvent(pointer('pointerdown', kind, x, y));
      if (liftX !== x || liftY !== y) {
        canvas.dispatchEvent(pointer('pointermove', kind, liftX, liftY));
      }
      canvas.dispatchEvent(pointer('pointerup', kind, liftX, liftY));
      canvas.dispatchEvent(mouse('mousemove', liftX, liftY));
      canvas.dispatchEvent(mouse('mousedown', liftX, liftY));
      canvas.dispatchEvent(mouse('mouseup', liftX, liftY));
      canvas.dispatchEvent(mouse('click', liftX, liftY));
    },
  };
}

beforeEach(() => {
  resetInputMode();
  window.dispatchEvent(pointer('pointerdown', 'mouse', 0, 0));
});

afterEach(() => {
  for (const dispose of disposers.splice(0)) {
    dispose();
  }
  vi.useRealTimers();
  resetInputMode();
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(pointer('pointerdown', 'mouse', 0, 0));
  document.body.innerHTML = '';
});

describe('3D selection by pointer kind', () => {
  it('a mouse click replaces, a Ctrl, Cmd or Shift click adds, as ever', () => {
    const r = rig();
    r.click(FACE);
    r.click(EDGE);
    expect(r.selection()).toEqual(['edge:5']);
    r.click(FACE, { ctrlKey: true });
    expect(r.selection()).toEqual(['edge:5', 'face:2']);
    r.click(FACE, { shiftKey: true });
    expect(r.selection()).toEqual(['edge:5']);
    r.click(FACE, { metaKey: true });
    expect(r.selection()).toEqual(['edge:5', 'face:2']);
    expect(r.seen.map(m => m.additive)).toEqual([false, false, true, true, true]);
    expect(r.seen.every(m => m.pointerKind === 'mouse')).toBe(true);
  });

  it('a mouse click on empty space clears, a Ctrl-click that missed does not', () => {
    const r = rig();
    r.click(FACE);
    r.click(EDGE, { ctrlKey: true });
    r.click(null, { ctrlKey: true });
    expect(r.selection()).toEqual(['face:2', 'edge:5']);
    r.click(null);
    expect(r.selection()).toEqual([]);
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind} tap adds to the selection, and takes a selected entity back out`, () => {
      const r = rig();
      r.tap(kind, FACE);
      r.tap(kind, EDGE);
      expect(r.selection()).toEqual(['face:2', 'edge:5']);
      r.tap(kind, FACE);
      expect(r.selection()).toEqual(['edge:5']);
      // Once each, for all the mouse events that came after them.
      expect(r.seen.map(m => m.additive)).toEqual([true, true, true]);
      expect(r.seen.every(m => m.pointerKind === kind)).toBe(true);
    });

    it(`a ${kind} tap on empty space clears the selection`, () => {
      const r = rig();
      r.tap(kind, FACE);
      r.tap(kind, EDGE);
      r.tap(kind, null);
      expect(r.selection()).toEqual([]);
      expect(r.seen.at(-1)).toMatchObject({ additive: false, pointerKind: kind });
    });

    it(`a ${kind} tap that drifts 6 px selects, where it lifted`, () => {
      const r = rig();
      r.tap(kind, FACE, 100, 100, 105, 103);
      expect(r.selection()).toEqual(['face:2']);
      expect(r.seen[0]).toMatchObject({ clientX: 105, clientY: 103 });
    });

    it(`a ${kind} press that travels 12 px is a drag of the view, not a tap, whatever the browser makes of it`, () => {
      // The slop is the app's own now, the same one that decides when the
      // camera starts to turn: a press cannot both turn the view and select.
      const r = rig();
      r.tap(kind, FACE, 100, 100, 112, 100);
      expect(r.selection()).toEqual([]);
      expect(r.seen).toEqual([]);
    });
  }

  it('goes back to replacing as soon as the mouse clicks again', () => {
    const r = rig();
    r.tap('touch', FACE);
    r.tap('touch', EDGE);
    r.click(FACE);
    expect(r.selection()).toEqual(['face:2']);
  });

  it('a mouse drag is no click', () => {
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 100, 100));
    r.canvas.dispatchEvent(pointer('pointerup', 'mouse', 109, 100));
    expect(r.seen).toEqual([]);
  });

  it('a mouse click still counts 8 px from its press, and not 9', () => {
    const r = rig();
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 100, 100));
    r.canvas.dispatchEvent(pointer('pointerup', 'mouse', 108, 100));
    expect(r.selection()).toEqual(['face:2']);
  });

  it('a right click selects nothing', () => {
    const r = rig();
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 100, 100, { button: 2, buttons: 2 }));
    r.canvas.dispatchEvent(pointer('pointerup', 'mouse', 100, 100, { button: 2, buttons: 0 }));
    expect(r.seen).toEqual([]);
  });

  it('while fingers only navigate, a finger\'s tap selects nothing and the pen\'s still does', () => {
    const r = rig();
    // What the camera gate does for every canvas: keep a finger's press for the camera.
    const gate = new CameraGate({ element: r.canvas, toCamera: () => {} });
    r.tap('pen', FACE);
    r.tap('touch', EDGE);
    expect(r.selection()).toEqual(['face:2']);
    setPenMode(false);
    r.tap('touch', EDGE);
    expect(r.selection()).toEqual(['face:2', 'edge:5']);
    gate.dispose();
  });

  it('states the rule in one place', () => {
    const plain = { ctrlKey: false, metaKey: false, shiftKey: false };
    expect(clickIsAdditive(plain, 'mouse', true)).toBe(false);
    expect(clickIsAdditive(plain, 'touch', true)).toBe(true);
    expect(clickIsAdditive(plain, 'pen', true)).toBe(true);
    // Empty space: only a held key keeps the selection.
    expect(clickIsAdditive(plain, 'touch', false)).toBe(false);
    expect(clickIsAdditive(plain, 'pen', false)).toBe(false);
    expect(clickIsAdditive({ ...plain, ctrlKey: true }, 'mouse', false)).toBe(true);
    expect(clickIsAdditive({ ...plain, shiftKey: true }, 'touch', false)).toBe(true);
  });
});

describe('double click and double tap', () => {
  it('a mouse double click is the browser\'s dblclick, after both clicks selected', () => {
    const r = rig();
    r.click(EDGE);
    r.click(EDGE);
    expect(r.doubleClick).not.toHaveBeenCalled();
    r.canvas.dispatchEvent(mouse('dblclick', 100, 100));
    expect(r.doubleClick).toHaveBeenCalledTimes(1);
    expect(r.doubleClick).toHaveBeenCalledWith('box', EDGE!.sub);
    expect(r.seen).toHaveLength(2);
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind} double tap needs no dblclick, and is not doubled by one`, () => {
      const r = rig();
      r.tap(kind, EDGE);
      r.tap(kind, EDGE);
      expect(r.doubleClick).toHaveBeenCalledTimes(1);
      r.canvas.dispatchEvent(mouse('dblclick', 100, 100));
      expect(r.doubleClick).toHaveBeenCalledTimes(1);
      // Both taps selected first: on, and off again.
      expect(r.seen).toHaveLength(2);
    });
  }
});

describe('canvas context menu', () => {
  it('opens on a mouse right click', () => {
    const r = rig();
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 200, 150, { button: 2, buttons: 2 }));
    r.canvas.dispatchEvent(pointer('contextmenu', 'mouse', 200, 150, { button: 2 }));
    expect(r.menu).toHaveBeenCalledTimes(1);
    expect(r.menu.mock.calls[0]).toEqual(['box', FACE!.sub, 200, 150, null]);
  });

  it('stays shut after a right-button drag, which panned the camera', () => {
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 200, 150, { button: 2, buttons: 2 }));
    r.canvas.dispatchEvent(pointer('contextmenu', 'mouse', 260, 150, { button: 2 }));
    expect(r.menu).not.toHaveBeenCalled();
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`opens for a ${kind} held still on a face, with no contextmenu event, and the lift selects nothing`, () => {
      vi.useFakeTimers();
      const r = rig();
      r.state.under = FACE;
      r.canvas.dispatchEvent(pointer('pointerdown', kind, 400, 300));
      vi.advanceTimersByTime(longPressMs(kind) + 50);
      expect(r.menu).toHaveBeenCalledTimes(1);
      expect(r.menu.mock.calls[0]).toEqual(['box', FACE!.sub, 400, 300, null]);
      r.canvas.dispatchEvent(pointer('pointerup', kind, 400, 300));
      expect(r.seen).toEqual([]);
    });
  }

  it('a finger held still on empty space closes a menu left open, and its lift still clears the selection', () => {
    vi.useFakeTimers();
    const r = rig();
    r.tap('touch', FACE);
    vi.advanceTimersByTime(1000);
    r.state.under = null;
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    vi.advanceTimersByTime(600);
    // The handler hears of it, as it does of a right click on nothing.
    expect(r.menu.mock.calls).toEqual([[null, null, 400, 300, null]]);
    r.canvas.dispatchEvent(pointer('pointerup', 'touch', 400, 300));
    expect(r.selection()).toEqual([]);
  });

  it('a handler that says it opened nothing leaves the press a tap', () => {
    vi.useFakeTimers();
    const r = rig();
    r.menu.mockReturnValue(false);
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    vi.advanceTimersByTime(600);
    expect(r.menu).toHaveBeenCalledTimes(1);
    r.canvas.dispatchEvent(pointer('pointerup', 'touch', 400, 300));
    expect(r.selection()).toEqual(['face:2']);
  });

  it('opens on a finger\'s long press reported by the browser, wherever the last tap was', () => {
    const r = rig();
    r.tap('touch', FACE, 100, 100);
    // Android: `pointerdown`, then `contextmenu`.
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    r.canvas.dispatchEvent(pointer('contextmenu', 'touch', 400, 300));
    expect(r.menu).toHaveBeenCalledTimes(1);
    expect(r.menu.mock.calls[0].slice(2, 4)).toEqual([400, 300]);
  });

  it('opens once when the browser reports the long press the timer has already answered', () => {
    vi.useFakeTimers();
    const r = rig();
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    vi.advanceTimersByTime(450);
    r.canvas.dispatchEvent(pointer('contextmenu', 'touch', 400, 300));
    r.canvas.dispatchEvent(pointer('pointerup', 'touch', 400, 300));
    r.canvas.dispatchEvent(pointer('contextmenu', 'touch', 400, 300));
    expect(r.menu).toHaveBeenCalledTimes(1);
  });

  it('opens on a long press over a part the drag has claimed', () => {
    // The part drag claims its presses on this canvas, in the capture phase,
    // with stopImmediatePropagation — registered after the viewer's own.
    const r = rig();
    r.canvas.addEventListener('pointerdown', e => e.stopImmediatePropagation(), true);
    r.tap('touch', FACE, 100, 100);
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 400, 300));
    r.canvas.dispatchEvent(pointer('contextmenu', 'touch', 400, 300));
    expect(r.menu).toHaveBeenCalledTimes(1);
  });

  it('opens on a pen\'s barrel button, and not after a barrel-button drag', () => {
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointerdown', 'pen', 300, 200, { button: 2, buttons: 2 }));
    r.canvas.dispatchEvent(pointer('contextmenu', 'pen', 300, 200));
    expect(r.menu).toHaveBeenCalledTimes(1);
    r.canvas.dispatchEvent(pointer('pointerup', 'pen', 300, 200, { button: 2, buttons: 0 }));
    r.canvas.dispatchEvent(pointer('pointerdown', 'pen', 300, 200, { button: 2, buttons: 2 }));
    r.canvas.dispatchEvent(pointer('contextmenu', 'pen', 340, 200));
    expect(r.menu).toHaveBeenCalledTimes(1);
  });
});

describe('hover and the highlight of a press', () => {
  it('a mouse hovers as it moves, and a press clears what it hovered', () => {
    vi.useFakeTimers();
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointermove', 'mouse', 50, 60, { buttons: 0 }));
    vi.advanceTimersToNextFrame();
    expect(r.hovers).toEqual(['hover@50,60']);
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 50, 60));
    expect(r.hovers.at(-1)).toBe('clear');
  });

  it('a hover frame scheduled before a press does not paint under it', () => {
    vi.useFakeTimers();
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointermove', 'mouse', 50, 60, { buttons: 0 }));
    r.canvas.dispatchEvent(pointer('pointerdown', 'mouse', 50, 60));
    vi.advanceTimersToNextFrame();
    expect(r.hovers).toEqual(['clear']);
  });

  it('the mousemove a browser sends after a finger\'s tap paints no hover: nothing is left lit', () => {
    vi.useFakeTimers();
    const r = rig();
    r.tap('touch', FACE);
    vi.advanceTimersToNextFrame();
    expect(r.hovers.filter(line => line !== 'clear')).toEqual([]);
  });

  it('a resting finger lights what its lift would pick, and the lift takes the light off before it selects', () => {
    vi.useFakeTimers();
    const r = rig();
    r.state.under = FACE;
    r.canvas.dispatchEvent(pointer('pointerdown', 'touch', 100, 100));
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    expect(r.hovers.at(-1)).toBe('press@100,100');
    r.canvas.dispatchEvent(pointer('pointerup', 'touch', 100, 100));
    expect(r.hovers.at(-1)).toBe('clear');
    expect(r.selection()).toEqual(['face:2']);
  });
});

// A real fat line under the viewer's own raycast: one vertical 1 px model
// edge through the middle of an 800 × 600 canvas, one world unit a pixel.
const W = 800;
const H = 600;

function edgeRig() {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  const camera = new OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 0.1, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const geometry = new LineSegmentsGeometry();
  geometry.setPositions([0, -200, 0, 0, 200, 0]);
  const material = new LineMaterial({ linewidth: 1 });
  material.resolution.set(W, H);
  const edge = new LineSegments2(geometry, material);
  edge.userData.isEdgeLine = true;
  edge.userData.edgeIndex = 0;
  const scene = new Scene();
  scene.add(edge);
  scene.updateMatrixWorld(true);

  const ctx = {
    scene,
    camera,
    renderer: { domElement: canvas },
    createPickingRaycaster: (x: number, y: number) => SceneContext.prototype.createPickingRaycaster.call({ camera }, x, y),
  };
  const viewer = {
    ctx,
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    standardPlanes: { pickTargets: [] },
    standardAxes: { pickTargets: [] },
    computeEdgePickThreshold: proto.computeEdgePickThreshold,
  };
  /** Whether a pick `offPx` to the right of the edge still finds it. */
  return (offPx: number): boolean => proto.castPick.call(viewer, W / 2 + offPx, H / 2).edgeHits.length > 0;
}

describe('3D edge pick band by pointer kind', () => {
  it('keeps the mouse on a Line2 threshold of exactly 8', () => {
    expect(fatLineThresholdFor(edgePickRadiusPx('mouse'))).toBe(8);
  });

  it('reaches 4 px with a mouse, 8 with a pen, 12 with a finger', () => {
    const reach: Record<PointerKind, [hit: number, miss: number]> = {
      mouse: [4, 5],
      pen: [8, 9],
      touch: [12, 13],
    };
    for (const kind of ['mouse', 'pen', 'touch'] as const) {
      window.dispatchEvent(pointer('pointerdown', kind, 0, 0));
      const hits = edgeRig();
      const [hit, miss] = reach[kind];
      expect(hits(0), `${kind} on the edge`).toBe(true);
      expect(hits(hit), `${kind} ${hit} px off`).toBe(true);
      expect(hits(-hit), `${kind} ${hit} px off, the other side`).toBe(true);
      expect(hits(miss), `${kind} ${miss} px off`).toBe(false);
    }
  });

  it('follows a hovering pen and a returning mouse without a press', () => {
    const hits = edgeRig();
    window.dispatchEvent(pointer('pointerdown', 'touch', 0, 0));
    expect(hits(8)).toBe(true);
    window.dispatchEvent(pointer('pointermove', 'mouse', 0, 0));
    expect(hits(8)).toBe(false);
    window.dispatchEvent(pointer('pointermove', 'pen', 0, 0));
    expect(hits(8)).toBe(true);
  });
});

// Two vertical model edges 10 px apart on screen, as across a narrow
// chamfer: `far` at x = 400 px, `near` at x = 410 px and nearer the camera.
function twoEdgeRig() {
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  const camera = new OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, 0.1, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const scene = new Scene();
  const edgeAt = (x: number, z: number, edgeIndex: number): void => {
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions([x, -200, z, x, 200, z]);
    const material = new LineMaterial({ linewidth: 1 });
    material.resolution.set(W, H);
    const edge = new LineSegments2(geometry, material);
    edge.userData.isEdgeLine = true;
    edge.userData.edgeIndex = edgeIndex;
    edge.userData.shapeId = 'chamfered';
    scene.add(edge);
  };
  edgeAt(0, 0, 0);
  edgeAt(10, 50, 1);
  scene.updateMatrixWorld(true);

  // The viewer's own pick, on an object with just the state the pick reads.
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    ctx: {
      scene,
      camera,
      renderer: { domElement: canvas },
      createPickingRaycaster: (x: number, y: number) => SceneContext.prototype.createPickingRaycaster.call({ camera }, x, y),
    },
    pickConnectors: false,
    _pickFilter: 'all',
    _pickVertices: false,
    pickSketchWires: false,
    pickAxes: false,
    pickPlanes: false,
    standardPlanes: { pickTargets: [] },
    standardAxes: { pickTargets: [] },
  });
  /** The index of the edge a pick at `clientX` takes, or null. */
  return (clientX: number): number | null => {
    const result = proto.pickAt.call(viewer, clientX, H / 2);
    return result?.sub?.type === 'edge' ? result.sub.index : null;
  };
}

describe('3D edge choice inside a wide pick band', () => {
  const FAR = 0;
  const NEAR = 1;

  it('a mouse takes the edge under it: only one is ever in its band here', () => {
    const picked = twoEdgeRig();
    expect(picked(W / 2)).toBe(FAR);
    expect(picked(W / 2 + 10)).toBe(NEAR);
    expect(picked(W / 2 + 5)).toBeNull();
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind} tap takes the edge it is on, not the one nearest the eye`, () => {
      window.dispatchEvent(pointer('pointerdown', kind, 0, 0));
      const picked = twoEdgeRig();
      // Both edges are in reach of every one of these taps.
      expect(picked(W / 2 + 2)).toBe(FAR);
      expect(picked(W / 2 + 8)).toBe(NEAR);
    });

    it(`a ${kind} tap equally near two edges takes the one nearer the eye`, () => {
      window.dispatchEvent(pointer('pointerdown', kind, 0, 0));
      const picked = twoEdgeRig();
      expect(picked(W / 2 + 5)).toBe(NEAR);
    });
  }
});

describe('3D vertex pick radius by pointer kind', () => {
  it('asks the vertex dots with the pick radius of the pointer in use', () => {
    const pick = vi.fn(() => null);
    const viewer = { pickConnectors: false, pickFilter: 'vertex', vertexPicking: { pick } };
    const stored = viewerSettings.current.pickRadiusPx;
    try {
      viewerSettings.update({ pickRadiusPx: 12 });
      for (const kind of ['mouse', 'pen', 'touch'] as const) {
        window.dispatchEvent(pointer('pointerdown', kind, 0, 0));
        proto.pickAt.call(viewer, 10, 20);
      }
    } finally {
      viewerSettings.update({ pickRadiusPx: stored });
    }
    expect(pick.mock.calls).toEqual([[10, 20, 12], [10, 20, 15], [10, 20, 18]]);
  });
});
