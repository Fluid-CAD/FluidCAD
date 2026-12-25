// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BufferGeometry, Group, Line, LineBasicMaterial, OrthographicCamera, Raycaster, Scene, Vector2 } from 'three';
import { SketchHoverSelectHandler, sketchClickPolicy } from '../src/interactive/sketch-hover-select-handler';
import { ClaimedPress } from '../src/interactive/drag-move-handler/claimed-press';
import { reservePressForCamera } from '../src/input/drag-session';
import { forgetPenHover } from '../src/input/pointer-hover';
import type { PointerKind } from '../src/input/pointer-kind';
import { themeColors } from '../src/scene/theme-colors';

// Picking in a sketch, read from pointer events. A pick used to be whatever
// the last `mousemove` had hovered, which a finger has none of before its
// tap: it is now hit-tested where a finger PRESSES, lit there, and taken at
// the lift. A mouse and a pen that hovers pick as they always did. The
// policy of a click (replace, toggle, clear) is in sketch-click-policy.test.

const PLANE = {
  origin: { x: 0, y: 0, z: 0 },
  center: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 0, z: 1 },
  xDirection: { x: 1, y: 0, z: 0 },
  yDirection: { x: 0, y: 1, z: 0 },
};

const BASE = 0x123456;
const HIGHLIGHT = themeColors.highlightColor.getHex();

/** The canvas is 400 px square and looks straight down: client (x, y) is sketch (x - 200, 200 - y). */
const E1 = { x: 200, y: 150 };
const E2 = { x: 200, y: 250 };
const EMPTY = { x: 200, y: 350 };
/** A constraint badge drawn at the middle of the canvas, 40 x 20 px. */
const BADGE = { x: 200, y: 200 };

function fakeBadge() {
  return {
    objId: 'c9',
    sourceLocation: { filePath: '/x.fluid.js', line: 3 },
    materials: [],
    baseColor: { r: 0, g: 0, b: 0 },
    refEntityIds: [],
    onGeometry: false,
    anchorWorld: { clone: () => ({ project: () => ({ x: 0, y: 0, z: 0 }) }) },
    placement: { visible: true, dx: 0, dy: 0 },
    halfWidthPx: 20,
    halfHeightPx: 10,
    roll: 0,
  };
}

const benches: { dispose(): void }[] = [];

function bench(options: { resizing?: () => boolean; badge?: boolean } = {}) {
  const scene = new Scene();
  const materials: Record<string, LineBasicMaterial> = {};
  for (const shapeId of ['e1', 'e2']) {
    const group = new Group();
    group.userData.shapeId = shapeId;
    materials[shapeId] = new LineBasicMaterial({ color: BASE });
    group.add(new Line(new BufferGeometry(), materials[shapeId]));
    scene.add(group);
  }
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 400, bottom: 400, width: 400, height: 400, x: 0, y: 0, toJSON: () => ({}) });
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
  const handler = new SketchHoverSelectHandler(
    ctx, PLANE as any, options.resizing ?? (() => false), (kind) => sketchClickPolicy(null, false, kind),
  );
  const h = handler as any;
  h.edges = [
    { shapeId: 'e1', segments: [{ ax: -100, ay: 50, bx: 100, by: 50 }], endpoints: [] },
    { shapeId: 'e2', segments: [{ ax: -100, ay: -50, bx: 100, by: -50 }], endpoints: [] },
  ];
  if (options.badge) {
    h.badgeTargets = [fakeBadge()];
  }
  // A clock the test moves.
  let clock = 1000;
  h.now = () => clock;
  handler.activate();
  const heard: string[] = [];
  handler.onConstraintPick = (pick) => heard.push(`pick:${pick.objId}@${pick.clientX},${pick.clientY}`);
  handler.onConstraintDoubleClick = (pick) => heard.push(`double:${pick.objId}@${pick.clientX},${pick.clientY}`);
  const send = (type: string, kind: PointerKind, at: { x: number; y: number }, init: PointerEventInit = {}): void => {
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: kind, pointerId: kind === 'mouse' ? 1 : 7, isPrimary: true,
      clientX: at.x, clientY: at.y, button: type === 'pointermove' ? -1 : 0, ...init,
    }));
  };
  const self = {
    handler, h, canvas, heard, send,
    lit: (shapeId: string) => materials[shapeId].color.getHex() === HIGHLIGHT,
    selected: () => [...handler.selectedIds],
    tap(kind: PointerKind, at: { x: number; y: number }) {
      send('pointerdown', kind, at, { buttons: 1 });
      send('pointerup', kind, at);
    },
    wait(ms: number) {
      clock += ms;
    },
    dispose() {
      handler.deactivate();
      canvas.remove();
    },
  };
  benches.push(self);
  return self;
}

/** Let the timers of the releases just sent run. */
function afterTheEvent(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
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

describe('a mouse picks what it hovers, as ever', () => {
  it('lights the edge under the cursor, and its click takes it', () => {
    const b = bench();
    b.send('pointermove', 'mouse', E1);
    expect(b.lit('e1')).toBe(true);
    b.send('pointerdown', 'mouse', E1, { buttons: 1 });
    b.send('pointerup', 'mouse', E1);
    expect(b.selected()).toEqual(['e1']);
  });

  it('is not hit-tested at its press: the pick is the hover\'s', () => {
    const b = bench();
    b.send('pointermove', 'mouse', E1);
    // The cursor has not moved on, as far as the handler has heard.
    b.send('pointerdown', 'mouse', E2, { buttons: 1 });
    b.send('pointerup', 'mouse', E2);
    expect(b.selected()).toEqual(['e1']);
  });

  it('a release 9 px from the press is no click', () => {
    const b = bench();
    b.send('pointermove', 'mouse', E1);
    b.send('pointerdown', 'mouse', E1, { buttons: 1 });
    b.send('pointerup', 'mouse', { x: E1.x + 9, y: E1.y });
    expect(b.selected()).toEqual([]);
  });

  it('double clicks by the browser\'s own dblclick', () => {
    const b = bench({ badge: true });
    b.send('pointermove', 'mouse', BADGE);
    b.tap('mouse', BADGE);
    b.tap('mouse', BADGE);
    // Two clicks are two picks, and no double click of the handler's making.
    expect(b.heard).toEqual(['pick:c9@200,200', 'pick:c9@200,200']);
    b.canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: BADGE.x, clientY: BADGE.y }));
    expect(b.heard.at(-1)).toBe('double:c9@200,200');
  });
});

for (const kind of ['touch', 'pen'] as const) {
  const who = kind === 'touch' ? 'a finger' : 'a pen that does not hover';

  describe(`${who} is hit-tested where it presses`, () => {
    it('lights what it lands on before it lifts, and the lift takes it', () => {
      const b = bench();
      b.send('pointerdown', kind, E1, { buttons: 1 });
      expect(b.lit('e1')).toBe(true);
      expect(b.selected()).toEqual([]);
      b.send('pointerup', kind, E1);
      expect(b.selected()).toEqual(['e1']);
    });

    it('reaches further than a mouse: the pick radius is its own', () => {
      const b = bench();
      // 14 px off the line: past the mouse's 12, inside a pen's 15 and a finger's 18.
      b.tap(kind, { x: E1.x, y: E1.y - 14 });
      expect(b.selected()).toEqual(['e1']);
    });

    it('leaves nothing lit on an edge its tap has taken back out of the selection', () => {
      const b = bench();
      b.tap(kind, E1);
      b.wait(1000);
      b.tap(kind, E1);
      expect(b.selected()).toEqual([]);
      expect(b.lit('e1')).toBe(false);
    });

    it('clears the selection with a tap on empty space, and lights nothing there', () => {
      const b = bench();
      b.tap(kind, E1);
      b.tap(kind, E2);
      expect(b.selected()).toEqual(['e1', 'e2']);
      b.tap(kind, EMPTY);
      expect(b.selected()).toEqual([]);
    });

    it('a press that slides away is no tap: nothing is taken, and the light goes off', () => {
      const b = bench();
      b.send('pointerdown', kind, E1, { buttons: 1 });
      b.send('pointermove', kind, { x: E1.x + 40, y: E1.y }, { buttons: 1 });
      expect(b.lit('e1')).toBe(false);
      b.send('pointerup', kind, { x: E1.x + 40, y: E1.y });
      expect(b.selected()).toEqual([]);
    });

    it('takes nothing when the browser cancels the pointer', () => {
      const b = bench();
      b.send('pointerdown', kind, E1, { buttons: 1 });
      b.send('pointercancel', kind, E1);
      expect(b.lit('e1')).toBe(false);
      b.send('pointerup', kind, E1);
      expect(b.selected()).toEqual([]);
    });

    it('double taps by its two taps, with no dblclick from the browser', () => {
      const b = bench({ badge: true });
      b.tap(kind, BADGE);
      b.wait(150);
      b.tap(kind, BADGE);
      expect(b.heard).toEqual(['pick:c9@200,200', 'pick:c9@200,200', 'double:c9@200,200']);
      // Where the browser reports the double tap as well, it is not answered twice.
      b.canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: BADGE.x, clientY: BADGE.y }));
      expect(b.heard).toHaveLength(3);
    });

    it('two taps too far apart in time are two taps', () => {
      const b = bench({ badge: true });
      b.tap(kind, BADGE);
      b.wait(600);
      b.tap(kind, BADGE);
      expect(b.heard).toEqual(['pick:c9@200,200', 'pick:c9@200,200']);
    });
  });
}

describe('a pen that hovers picks as the mouse does, and double taps as a pen', () => {
  it('takes its hover at the click, and opens a dimension with two taps', () => {
    const b = bench({ badge: true });
    b.send('pointermove', 'pen', BADGE, { buttons: 0 });
    b.tap('pen', BADGE);
    b.wait(150);
    b.tap('pen', BADGE);
    expect(b.heard).toEqual(['pick:c9@200,200', 'pick:c9@200,200', 'double:c9@200,200']);
  });
});

describe('a constraint badge\'s reach', () => {
  it('is 3 px past its box for a mouse, and wider for a finger', () => {
    const mouse = bench({ badge: true });
    // 4 px to the right of the badge's 20 px half width.
    const beside = { x: BADGE.x + 24, y: BADGE.y };
    mouse.send('pointermove', 'mouse', beside);
    mouse.tap('mouse', beside);
    expect(mouse.heard).toEqual([]);

    const finger = bench({ badge: true });
    finger.tap('touch', beside);
    expect(finger.heard).toEqual(['pick:c9@224,200']);
  });
});

describe('whose press it is', () => {
  it('a second finger means the first one\'s tap is no tap', () => {
    const b = bench();
    b.send('pointerdown', 'touch', E1, { pointerId: 7, buttons: 1 });
    expect(b.lit('e1')).toBe(true);
    b.send('pointerdown', 'touch', E2, { pointerId: 8, isPrimary: false, buttons: 1 });
    expect(b.lit('e1')).toBe(false);
    b.send('pointerup', 'touch', E1, { pointerId: 7 });
    b.send('pointerup', 'touch', E2, { pointerId: 8, isPrimary: false });
    expect(b.selected()).toEqual([]);
  });

  it('a finger\'s press kept for the camera (pen mode) picks nothing and lights nothing', () => {
    const b = bench();
    const reserve = (e: Event): void => reservePressForCamera(e);
    window.addEventListener('pointerdown', reserve, true);
    try {
      b.send('pointerdown', 'touch', E1, { buttons: 1 });
      expect(b.lit('e1')).toBe(false);
      b.send('pointerup', 'touch', E1);
    } finally {
      window.removeEventListener('pointerdown', reserve, true);
    }
    expect(b.selected()).toEqual([]);
  });

  it('hears the press before a sketch drag claims it, and takes the click from that press\'s release', () => {
    const b = bench();
    // A drag handler, activated after the hover handler as the toolbar service does.
    let released = 0;
    b.canvas.addEventListener('pointerdown', (e) => {
      ClaimedPress.claim(e, b.canvas, { mouseDragPx: 4, onMove: () => {}, onRelease: () => { released += 1; }, onTakenAway: () => {} });
    }, { capture: true });
    b.tap('touch', E1);
    expect(released).toBe(1);
    expect(b.selected()).toEqual(['e1']);
  });

  it('a release stopped at the window (a dimension dropped by that tap) is no click, and the light still goes off', async () => {
    const b = bench();
    const stop = (e: Event): void => e.stopPropagation();
    window.addEventListener('pointerup', stop, true);
    try {
      b.send('pointerdown', 'touch', E1, { buttons: 1 });
      expect(b.lit('e1')).toBe(true);
      // Whoever stops it can still read what the press is on.
      expect(b.h.hoveredShapeId).toBe('e1');
      b.send('pointerup', 'touch', E1);
    } finally {
      window.removeEventListener('pointerup', stop, true);
    }
    expect(b.selected()).toEqual([]);
    await afterTheEvent();
    expect(b.lit('e1')).toBe(false);
  });

  it('a contact a click tool answers: the hover follows the held finger, and its lift selects nothing', async () => {
    const b = bench();
    b.handler.contactAnsweredElsewhere = () => true;
    // The click tool's own listener, added after the handler's: it holds the press.
    let hoverAtLift: string | null = null;
    b.canvas.addEventListener('pointerdown', (e) => {
      ClaimedPress.claim(e, b.canvas, {
        mouseDragPx: 4,
        onMove: () => {},
        onRelease: () => {
          hoverAtLift = b.h.hoveredShapeId;
        },
        onTakenAway: () => {},
      });
    }, { capture: true });
    b.send('pointerdown', 'touch', E1, { buttons: 1 });
    expect(b.lit('e1')).toBe(true);
    // Slid from one edge to the other, far past a tap's slop.
    b.send('pointermove', 'touch', E2, { buttons: 1 });
    expect(b.lit('e2')).toBe(true);
    expect(b.lit('e1')).toBe(false);
    b.send('pointerup', 'touch', E2);
    // The tool read the pick under the finger at the lift…
    expect(hoverAtLift).toBe('e2');
    // …and the handler made no click of its own from it.
    expect(b.selected()).toEqual([]);
    expect(b.lit('e2')).toBe(false);

    // A tap of that tool's is answered by the tool as well.
    b.tap('touch', E1);
    expect(b.selected()).toEqual([]);
  });
});

describe('a drag owns the cursor', () => {
  it('re-anchors the selected vertices and drops the hover on every move of the dragging pointer, a finger\'s included', () => {
    let resizing = false;
    const b = bench({ resizing: () => resizing });
    let reanchored = 0;
    b.h.reanchorVertexPicks = () => {
      reanchored += 1;
    };
    b.send('pointerdown', 'touch', E1, { buttons: 1 });
    expect(b.lit('e1')).toBe(true);
    resizing = true;
    b.send('pointermove', 'touch', { x: E1.x + 30, y: E1.y + 30 }, { buttons: 1 });
    b.send('pointermove', 'touch', { x: E1.x + 60, y: E1.y + 60 }, { buttons: 1 });
    expect(reanchored).toBe(2);
    expect(b.lit('e1')).toBe(false);
    resizing = false;
    // The drop is no click, wherever it lands.
    b.send('pointerup', 'touch', E2);
    expect(b.selected()).toEqual([]);
  });
});
