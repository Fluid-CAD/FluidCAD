// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PerspectiveCamera, Raycaster, Scene, TorusGeometry, Vector2, Vector3 } from 'three';
import { TransformGizmo } from '../src/interactive/gizmo/transform-gizmo';
import { GizmoHandleFactory } from '../src/interactive/gizmo/gizmo-geometry';
import type { GizmoDelta } from '../src/interactive/gizmo/gizmo-session';
import type { PointerKind } from '../src/input/pointer-kind';
import { isReplayedPress } from '../src/input/drag-session';

// The transform gizmo under more than one pointer, and under pointers with no
// keyboard: a handle is dragged by the pointer that pressed it and by no
// other; a cancelled pointer reverts; a finger and a pen get wider hit bands,
// their own slop, and chips for the two keys the gesture takes.

const W = 800;
const H = 600;

function makeRect(el: HTMLElement): void {
  el.getBoundingClientRect = () => ({
    left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0,
    toJSON: () => ({}),
  }) as DOMRect;
}

function pointer(
  type: string, kind: PointerKind, pointerId: number, x: number, y: number, init: PointerEventInit = {},
): PointerEvent {
  // Pointer 1 is the first contact — the primary pointer; any other id is a
  // finger that landed while it was down.
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
    isPrimary: pointerId === 1, ...init,
  });
}

const containers: HTMLElement[] = [];
const gizmos: TransformGizmo[] = [];

function makeRig() {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  containers.push(container);
  makeRect(container);
  makeRect(canvas);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  // Straight down the Z axis: the X arrow runs left to right on screen.
  const camera = new PerspectiveCamera(50, W / H, 0.1, 1000);
  camera.position.set(0, 0, 30);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const scene = new Scene();
  const calls = { starts: 0, updates: [] as GizmoDelta[], commits: [] as GizmoDelta[], cancels: 0 };
  const gizmo = new TransformGizmo(
    {
      scene,
      overlayContainer: container,
      interactionRoot: container,
      canvas,
      getCamera: () => camera,
      createPickingRaycaster: (ndcX, ndcY) => {
        const raycaster = new Raycaster();
        raycaster.setFromCamera(new Vector2(ndcX, ndcY), camera);
        return raycaster;
      },
      requestRender: () => {},
    },
    {
      onDragStart: () => { calls.starts += 1; },
      onDragUpdate: (delta) => { calls.updates.push(delta); },
      onCommit: (delta) => { calls.commits.push(delta); },
      onCancel: () => { calls.cancels += 1; },
    },
  );
  gizmos.push(gizmo);
  gizmo.show(new Vector3(0, 0, 0));
  scene.updateMatrixWorld(true);
  // Gizmo units to world units: 1 here, unless an earlier test file left a
  // renderer behind for the screen-constant sizing to read.
  const unit = scene.getObjectByName('transformGizmo')!.scale.x;

  /** Where a point given in gizmo units shows on the canvas. */
  const at = (x: number, y: number) => {
    const p = new Vector3(x * unit, y * unit, 0).project(camera);
    return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
  };
  const send = (
    type: string, kind: PointerKind, id: number, p: { x: number; y: number }, init: PointerEventInit = {},
    target: EventTarget = canvas,
  ) => {
    const e = pointer(type, kind, id, p.x, p.y, init);
    target.dispatchEvent(e);
    return e;
  };
  const chips = container.querySelector<HTMLElement>('[data-ref="touch-chips"]')!;
  const chip = (id: string) => chips.querySelector<HTMLButtonElement>(`[data-chip="${id}"]`)!;
  const valueInputHidden = () => container.querySelector('.expression-input')!.closest('.hidden') !== null;
  /** How far along X the drag has moved its target, world units. */
  const lastX = () => {
    const delta = calls.updates[calls.updates.length - 1];
    return delta?.kind === 'translate' ? delta.delta.x : Number.NaN;
  };

  return { container, canvas, gizmo, calls, unit, at, send, chips, chip, valueInputHidden, lastX };
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const gizmo of gizmos.splice(0)) gizmo.dispose();
  for (const container of containers.splice(0)) container.remove();
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

describe('transform gizmo: the mouse, as before', () => {
  it('drags at 4 px, commits on release, snaps on Shift, and shows no chips', () => {
    const rig = makeRig();
    const from = rig.at(4, 0);
    rig.send('pointerdown', 'mouse', 1, from);
    expect(rig.gizmo.hasActiveGesture).toBe(true);
    rig.send('pointermove', 'mouse', 1, { x: from.x + 3, y: from.y });
    expect(rig.gizmo.isDragging()).toBe(false);
    rig.send('pointermove', 'mouse', 1, { x: from.x + 4, y: from.y });
    expect(rig.gizmo.isDragging()).toBe(true);
    expect(rig.calls.starts).toBe(1);

    rig.send('pointermove', 'mouse', 1, rig.at(6.37, 0));
    expect(rig.lastX()).toBeCloseTo(2.37 * rig.unit, 5);
    rig.send('pointermove', 'mouse', 1, rig.at(6.4, 0), { shiftKey: true });
    expect(Number.isInteger(rig.lastX())).toBe(true);

    // Not one chip while a mouse is the pointer, mid-drag included.
    expect(rig.chips.classList.contains('hidden')).toBe(true);

    rig.send('pointerup', 'mouse', 1, rig.at(6.4, 0));
    expect(rig.calls.commits).toHaveLength(1);
    expect(rig.calls.cancels).toBe(0);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
  });

  it('a latched Snap chip does not snap a mouse drag', () => {
    const rig = makeRig();
    rig.gizmo.setSnapLatched(true);
    rig.send('pointerdown', 'mouse', 1, rig.at(4, 0));
    rig.send('pointermove', 'mouse', 1, rig.at(6.37, 0));
    expect(rig.lastX()).toBeCloseTo(2.37 * rig.unit, 5);
  });

  it('misses a press beside the arrow that a finger\'s wider band takes', () => {
    const rig = makeRig();
    // 0.7 gizmo units off the X arrow: outside the mouse's 0.55 band, inside
    // a finger's (0.55 x 1.5) and clear of every other handle.
    const beside = rig.at(5, 0.7);
    rig.send('pointerdown', 'mouse', 1, beside);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    rig.send('pointerup', 'mouse', 1, beside);

    rig.send('pointerdown', 'touch', 1, beside);
    expect(rig.gizmo.hasActiveGesture).toBe(true);
    rig.send('pointercancel', 'touch', 1, beside);

    // And the mouse's band is the mouse's again afterwards.
    rig.send('pointerdown', 'mouse', 1, beside);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
  });
});

describe('transform gizmo: one pointer owns the drag', () => {
  it('ignores the hand under a pen: its press starts nothing, its moves and release are not the drag\'s', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, rig.at(4, 0));
    rig.send('pointermove', 'pen', 1, rig.at(6, 0));
    expect(rig.gizmo.isDragging()).toBe(true);
    const updates = rig.calls.updates.length;
    const dragged = rig.lastX();

    // The palm lands on the canvas: neither the part drag nor the camera
    // (listeners on the canvas itself) gets to start on it.
    let leaked = 0;
    rig.canvas.addEventListener('pointerdown', () => { leaked += 1; }, true);
    rig.send('pointerdown', 'touch', 2, rig.at(-6, -5), { isPrimary: true });
    expect(leaked).toBe(0);

    rig.send('pointermove', 'touch', 2, rig.at(-9, -5));
    expect(rig.calls.updates.length).toBe(updates);
    rig.send('pointerup', 'touch', 2, rig.at(-9, -5));
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.gizmo.isDragging()).toBe(true);

    // A third the browser rejects is not this drag's cancel.
    rig.send('pointercancel', 'touch', 3, rig.at(-9, -5));
    expect(rig.calls.cancels).toBe(0);
    expect(rig.gizmo.isDragging()).toBe(true);

    rig.send('pointermove', 'pen', 1, rig.at(7, 0));
    expect(rig.lastX()).toBeGreaterThan(dragged);
    rig.send('pointerup', 'pen', 1, rig.at(7, 0));
    expect(rig.calls.commits).toHaveLength(1);
    expect(rig.calls.cancels).toBe(0);
  });

  it('gives a pen that lands beside a dragging finger nothing either', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    rig.send('pointermove', 'touch', 1, rig.at(6, 0));
    let leaked = 0;
    rig.canvas.addEventListener('pointerdown', () => { leaked += 1; }, true);
    rig.send('pointerdown', 'pen', 2, rig.at(-6, -5), { isPrimary: true });
    expect(leaked).toBe(0);
    expect(rig.gizmo.isDragging()).toBe(true);
  });

  it('a second finger makes the gesture the camera\'s: the drag goes back and both fingers are handed on', () => {
    // What the part drag does: two fingers pinch and pan, wherever the first
    // one started.
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    const dragTo = rig.at(6, 0);
    rig.send('pointermove', 'touch', 1, dragTo);
    expect(rig.gizmo.isDragging()).toBe(true);

    const reached: { id: number; x: number; replayed: boolean }[] = [];
    rig.canvas.addEventListener('pointerdown', (e) => {
      reached.push({ id: e.pointerId, x: Math.round(e.clientX), replayed: isReplayedPress(e) });
    });
    const second = rig.at(-6, -5);
    rig.send('pointerdown', 'touch', 2, second);

    // Reverted, not committed...
    expect(rig.calls.cancels).toBe(1);
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    // ...and the camera hears of the first finger, from where it is now,
    // before the second.
    expect(reached).toEqual([
      { id: 1, x: Math.round(dragTo.x), replayed: true },
      { id: 2, x: Math.round(second.x), replayed: false },
    ]);

    // Neither finger's lift commits anything afterwards.
    rig.send('pointerup', 'touch', 1, dragTo);
    rig.send('pointerup', 'touch', 2, second);
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.calls.cancels).toBe(1);
  });

  it('a second finger beside a press that has not moved yet takes it to the camera without a cancel to report', () => {
    const rig = makeRig();
    const press = rig.at(4, 0);
    rig.send('pointerdown', 'touch', 1, press);
    const reached: number[] = [];
    rig.canvas.addEventListener('pointerdown', (e) => { reached.push(Math.round(e.clientX)); });
    rig.send('pointerdown', 'touch', 2, rig.at(-6, -5));
    expect(rig.calls.cancels).toBe(0);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    expect(reached[0]).toBe(Math.round(press.x));
    expect(rig.valueInputHidden()).toBe(true);
  });

  it('leaves a finger that lands while another is already down to the camera, handle or not', () => {
    const rig = makeRig();
    let reachedCanvas = 0;
    rig.canvas.addEventListener('pointerdown', () => { reachedCanvas += 1; });
    // The first finger is down on empty space, turning the view...
    rig.send('pointerdown', 'touch', 1, rig.at(-9, -6));
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    // ...and the second comes down on the X arrow: a pinch, not a grab.
    rig.send('pointerdown', 'touch', 2, rig.at(4, 0));
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    expect(reachedCanvas).toBe(2);
  });

  it('reverts when the holding pointer is cancelled', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'pen', 1, rig.at(4, 0));
    rig.send('pointermove', 'pen', 1, rig.at(6, 0));
    expect(rig.gizmo.isDragging()).toBe(true);
    rig.send('pointercancel', 'pen', 1, rig.at(6, 0));
    expect(rig.calls.cancels).toBe(1);
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
  });

  it('reverts when its capture is lost mid-drag', () => {
    const rig = makeRig();
    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    rig.send('pointermove', 'touch', 1, rig.at(6, 0));
    rig.send('lostpointercapture', 'touch', 1, rig.at(6, 0));
    expect(rig.calls.cancels).toBe(1);
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    // The release that follows a lost capture is nobody's.
    rig.send('pointerup', 'touch', 1, rig.at(6, 0));
    expect(rig.calls.commits).toHaveLength(0);
  });

  it('takes a finger\'s tap that drifts 6 px for a tap: the value opens, nothing moves', () => {
    const rig = makeRig();
    const from = rig.at(4, 0);
    rig.send('pointerdown', 'touch', 1, from);
    rig.send('pointermove', 'touch', 1, { x: from.x + 6, y: from.y });
    expect(rig.gizmo.isDragging()).toBe(false);
    rig.send('pointerup', 'touch', 1, { x: from.x + 6, y: from.y });
    expect(rig.calls.starts).toBe(0);
    expect(rig.calls.commits).toHaveLength(0);
    expect(rig.valueInputHidden()).toBe(false);
  });
});

describe('transform gizmo: on-screen keys', () => {
  it('shows the Snap chip with the triad once a finger is in use, and Cancel only mid-gesture', () => {
    const rig = makeRig();
    expect(rig.chips.classList.contains('hidden')).toBe(true);

    document.body.dispatchEvent(pointer('pointerdown', 'touch', 5, 0, 0));
    expect(rig.chips.classList.contains('hidden')).toBe(false);
    expect(rig.chip('snap').classList.contains('hidden')).toBe(false);
    expect(rig.chip('snap').getAttribute('aria-label')).toMatch(/Snap/);
    expect(rig.chip('cancel').classList.contains('hidden')).toBe(true);

    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    rig.send('pointermove', 'touch', 1, rig.at(6, 0));
    expect(rig.chip('cancel').classList.contains('hidden')).toBe(false);
    rig.send('pointerup', 'touch', 1, rig.at(6, 0));
    expect(rig.chip('cancel').classList.contains('hidden')).toBe(true);

    // A mouse moving again takes the chips away; hiding the triad does too.
    document.body.dispatchEvent(pointer('pointermove', 'mouse', 1, 5, 5));
    expect(rig.chips.classList.contains('hidden')).toBe(true);
    document.body.dispatchEvent(pointer('pointerdown', 'pen', 6, 0, 0));
    expect(rig.chips.classList.contains('hidden')).toBe(false);
    rig.gizmo.hide();
    expect(rig.chips.classList.contains('hidden')).toBe(true);
  });

  it('latches Snap at a tap: a drag made afterwards snaps as Shift makes a mouse\'s', () => {
    const rig = makeRig();
    document.body.dispatchEvent(pointer('pointerdown', 'touch', 5, 0, 0));
    expect(rig.chip('snap').getAttribute('aria-pressed')).toBe('false');

    rig.chip('snap').click();
    expect(rig.gizmo.isSnapLatched).toBe(true);
    expect(rig.chip('snap').getAttribute('aria-pressed')).toBe('true');

    // The chip is not held: the finger that tapped it is the one that drags.
    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    rig.send('pointermove', 'touch', 1, rig.at(6.37, 0));
    expect(Number.isInteger(rig.lastX())).toBe(true);
    rig.send('pointerup', 'touch', 1, rig.at(6.37, 0));

    rig.chip('snap').click();
    expect(rig.gizmo.isSnapLatched).toBe(false);
    expect(rig.chip('snap').getAttribute('aria-pressed')).toBe('false');
    rig.send('pointerdown', 'touch', 1, rig.at(4, 0));
    rig.send('pointermove', 'touch', 1, rig.at(6.37, 0));
    expect(rig.lastX()).toBeCloseTo(2.37 * rig.unit, 5);
  });

  it('Cancel does what Escape does to a drag in flight', () => {
    const escaped = makeRig();
    escaped.send('pointerdown', 'touch', 1, escaped.at(4, 0));
    escaped.send('pointermove', 'touch', 1, escaped.at(6, 0));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    const byKey = {
      cancels: escaped.calls.cancels,
      commits: escaped.calls.commits.length,
      gesture: escaped.gizmo.hasActiveGesture,
      interaction: escaped.gizmo.consumeRecentInteraction(),
    };
    expect(byKey).toEqual({ cancels: 1, commits: 0, gesture: false, interaction: true });

    const tapped = makeRig();
    tapped.send('pointerdown', 'touch', 1, tapped.at(4, 0));
    tapped.send('pointermove', 'touch', 1, tapped.at(6, 0));
    // The other hand taps the chip while the first finger still holds the arrow.
    tapped.send('pointerdown', 'touch', 2, { x: 10, y: 10 }, {}, tapped.chip('cancel'));
    tapped.send('pointerup', 'touch', 2, { x: 10, y: 10 }, {}, tapped.chip('cancel'));
    expect(tapped.gizmo.isDragging()).toBe(true);
    tapped.chip('cancel').click();
    expect({
      cancels: tapped.calls.cancels,
      commits: tapped.calls.commits.length,
      gesture: tapped.gizmo.hasActiveGesture,
      interaction: tapped.gizmo.consumeRecentInteraction(),
    }).toEqual(byKey);

    // The finger still down lifts: no drop comes of it.
    tapped.send('pointerup', 'touch', 1, tapped.at(6, 0));
    expect(tapped.calls.commits).toHaveLength(0);
  });

  it('Cancel closes an open value, and a tap inside the value or on Snap does not', () => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', 'touch', 1, arrow);
    rig.send('pointerup', 'touch', 1, arrow);
    expect(rig.valueInputHidden()).toBe(false);
    expect(rig.chip('cancel').classList.contains('hidden')).toBe(false);

    // A finger placing the caret in the field.
    const field = rig.container.querySelector<HTMLInputElement>('.expression-input')!;
    rig.send('pointerdown', 'touch', 2, { x: 0, y: 0 }, {}, field);
    rig.send('pointerup', 'touch', 2, { x: 0, y: 0 }, {}, field);
    expect(rig.valueInputHidden()).toBe(false);

    // Latching Snap beside it.
    rig.send('pointerdown', 'touch', 3, { x: 0, y: 0 }, {}, rig.chip('snap'));
    rig.send('pointerup', 'touch', 3, { x: 0, y: 0 }, {}, rig.chip('snap'));
    rig.chip('snap').click();
    expect(rig.valueInputHidden()).toBe(false);
    expect(rig.gizmo.isSnapLatched).toBe(true);

    rig.send('pointerdown', 'touch', 4, { x: 0, y: 0 }, {}, rig.chip('cancel'));
    rig.send('pointerup', 'touch', 4, { x: 0, y: 0 }, {}, rig.chip('cancel'));
    rig.chip('cancel').click();
    expect(rig.valueInputHidden()).toBe(true);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
    expect(rig.calls.cancels).toBe(0);
  });
});

describe('transform gizmo: the typed value', () => {
  const field = (rig: ReturnType<typeof makeRig>) => rig.container.querySelector<HTMLInputElement>('.expression-input')!;
  const typeInto = (input: HTMLInputElement, text: string) => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it.each(['mouse', 'touch', 'pen'] as const)('a handle clicked by a %s opens its value focused: it was asked for', (kind) => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', kind, 1, arrow);
    rig.send('pointerup', kind, 1, arrow);
    expect(rig.valueInputHidden()).toBe(false);
    expect(document.activeElement).toBe(field(rig));
  });

  it('a finger\'s drag shows the value as a readout: no focus, no keyboard over the model', () => {
    const rig = makeRig();
    const from = rig.at(4, 0);
    rig.send('pointerdown', 'touch', 1, from);
    rig.send('pointermove', 'touch', 1, { x: from.x + 40, y: from.y });
    expect(rig.gizmo.isDragging()).toBe(true);
    expect(rig.valueInputHidden()).toBe(false);
    expect(document.activeElement).not.toBe(field(rig));
    rig.send('pointerup', 'touch', 1, { x: from.x + 40, y: from.y });
  });

  it.each(['touch', 'pen'] as const)('keeps a value a %s typed through a tap on the canvas', (kind) => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', kind, 1, arrow);
    rig.send('pointerup', kind, 1, arrow);
    typeInto(field(rig), '12');
    // A tap on empty canvas, a palm: press and release, both outside the field.
    const away = { x: 40, y: 40 };
    rig.send('pointerdown', kind, 1, away);
    expect(rig.valueInputHidden()).toBe(false);
    rig.send('pointerup', kind, 1, away);
    expect(rig.valueInputHidden()).toBe(false);
    expect(field(rig).value).toBe('12');
    expect(rig.gizmo.hasActiveGesture).toBe(true);
    expect(rig.calls.commits).toHaveLength(0);
    // A release elsewhere in the viewport does not dismiss it either.
    rig.send('pointerup', kind, 1, away, {}, rig.container);
    expect(rig.valueInputHidden()).toBe(false);
    // The field's own Cancel does.
    rig.chip('cancel').click();
    expect(rig.valueInputHidden()).toBe(true);
  });

  it('closes an untouched value at a finger\'s tap on the canvas, as before', () => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', 'touch', 1, arrow);
    rig.send('pointerup', 'touch', 1, arrow);
    expect(rig.valueInputHidden()).toBe(false);
    rig.send('pointerdown', 'touch', 1, { x: 40, y: 40 });
    expect(rig.valueInputHidden()).toBe(true);
  });

  it('abandons a value a mouse typed at its click on the canvas, as before', () => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', 'mouse', 1, arrow);
    rig.send('pointerup', 'mouse', 1, arrow);
    typeInto(field(rig), '12');
    rig.send('pointerdown', 'mouse', 1, { x: 40, y: 40 });
    expect(rig.valueInputHidden()).toBe(true);
    expect(rig.gizmo.hasActiveGesture).toBe(false);
  });

  it('abandons a value a mouse typed at a release elsewhere in the viewport, as before', () => {
    const rig = makeRig();
    const arrow = rig.at(4, 0);
    rig.send('pointerdown', 'mouse', 1, arrow);
    rig.send('pointerup', 'mouse', 1, arrow);
    typeInto(field(rig), '12');
    rig.send('pointerup', 'mouse', 1, { x: 40, y: 40 }, {}, rig.container);
    expect(rig.valueInputHidden()).toBe(true);
  });
});

describe('gizmo hit bands by pointer kind', () => {
  it('fattens the band and never the handle, and restores the mouse\'s exactly', () => {
    const set = GizmoHandleFactory.build();
    const hit = (id: string) => set.handles.find(h => h.id === id)!.hitMesh;
    const tube = () => (hit('rx').geometry as TorusGeometry).parameters;
    const builtTube = tube().tube;
    const builtRadius = tube().radius;

    GizmoHandleFactory.setHitScale(set, 1.5);
    // An arrow's cylinder gets wider, not longer.
    expect(hit('tx').scale.toArray()).toEqual([1.5, 1, 1.5]);
    // A ring's tube thickens around the same circle.
    expect(tube().tube).toBeCloseTo(builtTube * 1.5, 10);
    expect(tube().radius).toBe(builtRadius);
    expect(hit('pxy').scale.toArray()).toEqual([1.5, 1.5, 1]);
    expect(hit('center').scale.toArray()).toEqual([1.5, 1.5, 1.5]);

    GizmoHandleFactory.setHitScale(set, 1);
    expect(hit('tx').scale.toArray()).toEqual([1, 1, 1]);
    expect(tube().tube).toBe(builtTube);
    expect(hit('pxy').scale.toArray()).toEqual([1, 1, 1]);
    expect(hit('center').scale.toArray()).toEqual([1, 1, 1]);
  });
});
