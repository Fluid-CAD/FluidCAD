// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BufferGeometry, Group, Line, LineBasicMaterial, OrthographicCamera, Raycaster, Scene, Vector2 } from 'three';
import { SketchHoverSelectHandler, sketchClickPolicy, type SketchClickPolicy } from '../src/interactive/sketch-hover-select-handler';
import type { PointerKind } from '../src/input/pointer-kind';
import { forgetPenHover } from '../src/input/pointer-hover';

// Ten of the sketch's constraints want two picks or more, and a plain click
// replaces the selection: a mouse adds the second pick with Ctrl/Cmd. A
// finger and a pen have no key to hold, so with nothing armed their taps
// toggle picks in and out, and their tap on empty space clears. The dialogs
// that keep their own pick list, and the single-value tools, behave for
// every pointer as they did.

const PLANE = {
  origin: { x: 0, y: 0, z: 0 },
  center: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 },
};

function press(kind: PointerKind): void {
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: kind }));
}

/** The canvas is 400 px square and looks straight down at the sketch: client (x, y) is sketch (x - 200, 200 - y). */
const AT: Record<string, { x: number; y: number }> = {
  e1: { x: 200, y: 150 },
  e2: { x: 200, y: 250 },
  empty: { x: 200, y: 350 },
};

/** A handler over two sketch edges, `e1` and `e2`, asking `policy` per click. */
function harness(policy?: (kind: PointerKind) => SketchClickPolicy) {
  const scene = new Scene();
  for (const shapeId of ['e1', 'e2']) {
    const group = new Group();
    group.userData.shapeId = shapeId;
    group.add(new Line(new BufferGeometry(), new LineBasicMaterial({ color: 0x123456 })));
    scene.add(group);
  }
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, x: 0, y: 0, toJSON: () => ({}) });
  // In the document, so its events reach the window, where the kind of the
  // pointer in use is read.
  document.body.appendChild(canvas);
  const camera = new OrthographicCamera(-200, 200, 200, -200, 0.1, 1000);
  camera.position.set(0, 0, 100);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const ctx = {
    scene,
    camera,
    renderer: { domElement: canvas },
    requestRender: () => {},
    createPickingRaycaster: (ndcX: number, ndcY: number) => {
      const raycaster = new Raycaster();
      raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
      return raycaster;
    },
  } as any;
  const handler = new SketchHoverSelectHandler(ctx, PLANE as any, () => false, policy);
  const h = handler as any;
  // Two level lines, 100 px apart: what the scene's edge index would hold.
  h.edges = [
    { shapeId: 'e1', segments: [{ ax: -100, ay: 50, bx: 100, by: 50 }], endpoints: [] },
    { shapeId: 'e2', segments: [{ ax: -100, ay: -50, bx: 100, by: -50 }], endpoints: [] },
  ];
  handler.activate();
  let changes = 0;
  handler.onSelectionChange = () => {
    changes += 1;
  };
  const send = (type: string, kind: PointerKind, at: { x: number; y: number }, init: PointerEventInit = {}): void => {
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, pointerType: kind, pointerId: kind === 'mouse' ? 1 : 7, isPrimary: true,
      clientX: at.x, clientY: at.y, button: type === 'pointermove' ? -1 : 0, ...init,
    }));
  };
  return {
    handler,
    canvas,
    selected: () => [...handler.selectedIds],
    changes: () => changes,
    /**
     * A click or a tap on `target` (`empty`: clear of both edges). A mouse
     * arrives over its target before it presses; a finger and a pen (one
     * that does not hover) are simply there, and what they pick is found
     * where they land.
     */
    click(kind: PointerKind, target: string | null, keys: { ctrlKey?: boolean; metaKey?: boolean } = {}) {
      const at = AT[target ?? 'empty'];
      if (kind === 'mouse') {
        send('pointermove', kind, at);
      }
      send('pointerdown', kind, at, { buttons: 1, ...keys });
      send('pointerup', kind, at, keys);
    },
    dispose() {
      handler.deactivate();
      canvas.remove();
    },
  };
}

const harnesses: ReturnType<typeof harness>[] = [];
function open(policy?: (kind: PointerKind) => SketchClickPolicy) {
  const h = harness(policy);
  harnesses.push(h);
  return h;
}

beforeEach(() => {
  press('mouse');
  // A pen that taps here is one that was never seen above the glass.
  forgetPenHover();
});
afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
  // The suite shares one window: leave it believing in a mouse.
  press('mouse');
});

describe('sketch click policy', () => {
  it('with nothing armed, a mouse replaces and a finger or a pen toggles', () => {
    expect(sketchClickPolicy(null, false, 'mouse')).toBe('replace');
    expect(sketchClickPolicy(null, false, 'touch')).toBe('toggle-or-clear');
    expect(sketchClickPolicy(null, false, 'pen')).toBe('toggle-or-clear');
  });

  it('the multi-pick dialogs and the armed dimension tool keep their own contract for every pointer', () => {
    for (const kind of ['mouse', 'touch', 'pen'] as const) {
      for (const tool of ['copy', 'mirror', 'fillet'] as const) {
        expect(sketchClickPolicy(tool, false, kind)).toBe('toggle');
      }
      expect(sketchClickPolicy(null, true, kind)).toBe('toggle');
    }
  });

  it('the single-value tools replace, whoever clicks', () => {
    for (const kind of ['mouse', 'touch', 'pen'] as const) {
      for (const tool of ['offset', 'split', 'trim'] as const) {
        expect(sketchClickPolicy(tool, false, kind)).toBe('replace');
      }
    }
  });
});

describe('sketch selection by pointer kind', () => {
  const idle = (kind: PointerKind) => sketchClickPolicy(null, false, kind);

  it('a mouse click replaces, Ctrl/Cmd adds, empty space clears, as ever', () => {
    const s = open(idle);
    s.click('mouse', 'e1');
    s.click('mouse', 'e2');
    expect(s.selected()).toEqual(['e2']);
    s.click('mouse', 'e1', { ctrlKey: true });
    expect(s.selected()).toEqual(['e2', 'e1']);
    s.click('mouse', 'e2', { metaKey: true });
    expect(s.selected()).toEqual(['e1']);
    // A Ctrl-click that missed keeps the selection; a plain one clears it.
    s.click('mouse', null, { ctrlKey: true });
    expect(s.selected()).toEqual(['e1']);
    s.click('mouse', null);
    expect(s.selected()).toEqual([]);
  });

  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind} tap adds a second pick and takes a selected one back out`, () => {
      const s = open(idle);
      s.click(kind, 'e1');
      s.click(kind, 'e2');
      expect(s.selected()).toEqual(['e1', 'e2']);
      s.click(kind, 'e1');
      expect(s.selected()).toEqual(['e2']);
    });

    it(`a ${kind} tap on empty space clears the selection`, () => {
      const s = open(idle);
      s.click(kind, 'e1');
      s.click(kind, 'e2');
      const before = s.changes();
      s.click(kind, null);
      expect(s.selected()).toEqual([]);
      expect(s.changes()).toBe(before + 1);
    });

    it(`a ${kind} tap on empty space keeps a multi-pick dialog's list`, () => {
      const s = open(k => sketchClickPolicy('fillet', false, k));
      s.click(kind, 'e1');
      s.click(kind, 'e2');
      s.click(kind, null);
      expect(s.selected()).toEqual(['e1', 'e2']);
    });

    it(`a ${kind} tap replaces while a single-value tool is armed`, () => {
      const s = open(k => sketchClickPolicy('offset', false, k));
      s.click(kind, 'e1');
      s.click(kind, 'e2');
      expect(s.selected()).toEqual(['e2']);
    });
  }

  it('asks the policy with the kind of the pointer that clicked', () => {
    const asked: PointerKind[] = [];
    const s = open((kind) => {
      asked.push(kind);
      return 'replace';
    });
    s.click('mouse', 'e1');
    s.click('touch', 'e1');
    s.click('pen', 'e1');
    expect(asked).toEqual(['mouse', 'touch', 'pen']);
  });

  it('replaces when no policy is given', () => {
    const s = open();
    s.click('touch', 'e1');
    s.click('touch', 'e2');
    expect(s.selected()).toEqual(['e2']);
  });
});
