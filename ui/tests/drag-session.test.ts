// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  afterDragOf, DragSession, exceedsGrabSlop, isPointerSpent, isPressSentAgain, isReplayedPress, isSecondaryTouch,
  replayPress, reservePressForCamera, spendPointer, type DragEnd, type DragSessionOptions,
} from '../src/input/drag-session';
import type { PointerKind } from '../src/input/pointer-kind';

// A drag belongs to the pointer that started it. Under a mouse that never
// had to be said; with a second finger or a resting palm on the same canvas
// it is the whole difference between a drag and a part that jumps between
// two contacts and drops when the wrong one lifts.

function pointer(type: string, kind: PointerKind, pointerId: number, x: number, y: number): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, clientX: x, clientY: y,
    button: 0, buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
  });
}

type Log = { starts: number; moves: [number, number][]; ends: DragEnd[] };

function makeRig() {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const captures: string[] = [];
  (el as any).setPointerCapture = (id: number) => { captures.push(`set:${id}`); };
  (el as any).releasePointerCapture = (id: number) => { captures.push(`release:${id}`); };
  const log: Log = { starts: 0, moves: [], ends: [] };
  const begin = (kind: PointerKind, id: number, x: number, y: number, options: Partial<DragSessionOptions> = {}) => {
    const press = pointer('pointerdown', kind, id, x, y);
    el.dispatchEvent(press);
    const session = DragSession.begin(press, {
      element: el,
      onDragStart: () => { log.starts += 1; },
      onMove: (e) => { log.moves.push([e.clientX, e.clientY]); },
      onEnd: (end) => { log.ends.push(end); },
      ...options,
    });
    begun.push(session);
    return session;
  };
  const send = (type: string, kind: PointerKind, id: number, x = 0, y = 0) => {
    const e = pointer(type, kind, id, x, y);
    el.dispatchEvent(e);
    return e;
  };
  return { el, captures, log, begin, send };
}

/**
 * Every session a test began. A test may leave one in mid-press; the module
 * would go on naming it as the holder of its pointer (`DragSession.holding`)
 * to the test files that run after this one in the shared worker.
 */
const begun: DragSession[] = [];
const rigs: HTMLElement[] = [];
function rig() {
  const made = makeRig();
  rigs.push(made.el);
  return made;
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const session of begun.splice(0)) session.release();
  for (const el of rigs.splice(0)) el.remove();
  document.body.dispatchEvent(pointer('pointerdown', 'mouse', 1, 0, 0));
});

describe('drag session', () => {
  it('stays a press inside the tap slop of its pointer and becomes a drag past it', () => {
    const { log, begin, send, captures } = rig();
    const session = begin('touch', 7, 100, 100);
    expect(session.kind).toBe('touch');
    expect(session.pointerId).toBe(7);

    // 8 px is still a tap (the viewer's own rule: more than 8 is a drag).
    send('pointermove', 'touch', 7, 108, 100);
    expect(session.dragged).toBe(false);
    expect(log).toEqual({ starts: 0, moves: [], ends: [] });
    // Not captured yet: a press that stays a tap is a tap for everyone.
    expect(captures).toEqual([]);

    send('pointermove', 'touch', 7, 109, 100);
    expect(session.dragged).toBe(true);
    expect(captures).toEqual(['set:7']);
    // The move that made it a drag is delivered as one.
    expect(log).toEqual({ starts: 1, moves: [[109, 100]], ends: [] });

    // Once a drag, always a drag: back inside the slop is still a move.
    send('pointermove', 'touch', 7, 101, 100);
    expect(log.moves).toEqual([[109, 100], [101, 100]]);
  });

  it('commits on up: the release ends the session, releases the capture and says so', () => {
    const { log, begin, send, captures } = rig();
    const session = begin('pen', 3, 10, 10);
    send('pointermove', 'pen', 3, 40, 10);
    send('pointerup', 'pen', 3, 40, 10);
    expect(log.ends).toEqual(['up']);
    expect(session.isActive).toBe(false);
    // Still a drag once it has ended: what tells the drop from a tap.
    expect(session.dragged).toBe(true);
    expect(captures).toEqual(['set:3', 'release:3']);

    // Nothing is heard after the end.
    send('pointermove', 'pen', 3, 80, 10);
    send('pointerup', 'pen', 3, 80, 10);
    expect(log.moves).toEqual([[40, 10]]);
    expect(log.ends).toEqual(['up']);
  });

  it('a release that never left the slop ends as an up that was not a drag', () => {
    const { log, begin, send } = rig();
    let wasDragging: boolean | null = null;
    const session = begin('mouse', 1, 10, 10, {
      onEnd: (end) => { log.ends.push(end); wasDragging = session.dragged; },
    });
    send('pointermove', 'mouse', 1, 12, 10);
    send('pointerup', 'mouse', 1, 12, 10);
    expect(log).toEqual({ starts: 0, moves: [], ends: ['up'] });
    expect(wasDragging).toBe(false);
  });

  it('ignores a second finger landing mid-drag: its moves, its release and its cancel', () => {
    const { log, begin, send } = rig();
    const session = begin('touch', 1, 100, 100);
    send('pointermove', 'touch', 1, 130, 100);
    expect(log.moves).toEqual([[130, 100]]);

    // The second finger lands, wanders, and lifts.
    send('pointerdown', 'touch', 2, 400, 300);
    send('pointermove', 'touch', 2, 420, 320);
    send('pointerup', 'touch', 2, 420, 320);
    expect(log.moves).toEqual([[130, 100]]);
    expect(log.ends).toEqual([]);
    expect(session.dragged).toBe(true);

    // A third is rejected by the browser: not this drag's cancel either.
    send('pointerdown', 'touch', 3, 500, 300);
    send('pointercancel', 'touch', 3, 500, 300);
    expect(log.ends).toEqual([]);

    // The first finger is still the drag.
    send('pointermove', 'touch', 1, 150, 100);
    send('pointerup', 'touch', 1, 150, 100);
    expect(log.moves).toEqual([[130, 100], [150, 100]]);
    expect(log.ends).toEqual(['up']);
  });

  it('ends as cancelled, not dropped, when the browser takes the pointer (a rejected palm)', () => {
    const { log, begin, send, captures } = rig();
    const session = begin('touch', 5, 100, 100);
    send('pointermove', 'touch', 5, 160, 100);
    send('pointercancel', 'touch', 5, 160, 100);
    expect(log.ends).toEqual(['cancel']);
    expect(session.isActive).toBe(false);
    expect(captures).toEqual(['set:5', 'release:5']);
  });

  it('ends as lostcapture when its capture goes elsewhere mid-drag, and not after its own release', () => {
    const { log, begin, send } = rig();
    begin('pen', 4, 100, 100);
    send('pointermove', 'pen', 4, 160, 100);
    send('lostpointercapture', 'pen', 4);
    expect(log.ends).toEqual(['lostcapture']);

    // The event also follows every ordinary release: by then it is nobody's.
    const second = rig();
    second.begin('pen', 4, 100, 100);
    second.send('pointermove', 'pen', 4, 160, 100);
    second.send('pointerup', 'pen', 4, 160, 100);
    second.send('lostpointercapture', 'pen', 4);
    expect(second.log.ends).toEqual(['up']);
  });

  it('does not take a lost capture it never held for its own', () => {
    const { log, begin, send } = rig();
    // Still inside the slop: capture comes with the drag.
    const session = begin('touch', 6, 100, 100);
    send('lostpointercapture', 'touch', 6);
    expect(log.ends).toEqual([]);
    expect(session.isActive).toBe(true);
  });

  it('captures at the press when asked to, and takes the owner\'s own drag test', () => {
    const { log, begin, send, captures } = rig();
    const session = begin('mouse', 1, 100, 100, { capture: 'press', isDrag: exceedsGrabSlop });
    expect(captures).toEqual(['set:1']);
    send('pointermove', 'mouse', 1, 103, 100);
    expect(session.dragged).toBe(false);
    // 4 px reached under a mouse: the part drag's and the gizmo's threshold.
    send('pointermove', 'mouse', 1, 104, 100);
    expect(session.dragged).toBe(true);
    expect(log.starts).toBe(1);
  });

  it('release() ends it from the owner\'s side without calling back', () => {
    const { log, begin, send, captures } = rig();
    const session = begin('touch', 9, 100, 100);
    send('pointermove', 'touch', 9, 150, 100);
    session.release();
    expect(session.isActive).toBe(false);
    expect(captures).toEqual(['set:9', 'release:9']);
    send('pointermove', 'touch', 9, 200, 100);
    send('pointerup', 'touch', 9, 200, 100);
    expect(log).toEqual({ starts: 1, moves: [[150, 100]], ends: [] });
  });

  it('lets the owner refuse the drag as it begins', () => {
    const { log, begin, send } = rig();
    const session: DragSession = begin('touch', 2, 100, 100, {
      onDragStart: () => { log.starts += 1; session.release(); },
    });
    send('pointermove', 'touch', 2, 150, 100);
    expect(log).toEqual({ starts: 1, moves: [], ends: [] });
  });

  it('hears its pointer on the window when told to listen there', () => {
    const { el, log, begin } = rig();
    begin('touch', 8, 100, 100, { listenOn: window });
    // Released over something that is not the element at all.
    document.body.dispatchEvent(pointer('pointermove', 'touch', 8, 300, 100));
    document.body.dispatchEvent(pointer('pointerup', 'touch', 8, 300, 100));
    expect(log.moves).toEqual([[300, 100]]);
    expect(log.ends).toEqual(['up']);
    expect(el.isConnected).toBe(true);
  });
});

describe('grab slop', () => {
  it('keeps the mouse at 4 px, reached', () => {
    expect(exceedsGrabSlop(3.9, 0, 'mouse')).toBe(false);
    expect(exceedsGrabSlop(4, 0, 'mouse')).toBe(true);
    expect(exceedsGrabSlop(0, -4, 'mouse')).toBe(true);
  });

  it('gives a finger and a pen their whole tap slop, exceeded', () => {
    for (const kind of ['touch', 'pen'] as const) {
      expect(exceedsGrabSlop(6, 0, kind)).toBe(false);
      expect(exceedsGrabSlop(8, 0, kind)).toBe(false);
      expect(exceedsGrabSlop(8.5, 0, kind)).toBe(true);
    }
  });
});

describe('a finger that lands while another is down', () => {
  it('is told from the first contact, and from every mouse and pen', () => {
    expect(isSecondaryTouch({ pointerType: 'touch', isPrimary: false })).toBe(true);
    expect(isSecondaryTouch({ pointerType: 'touch', isPrimary: true })).toBe(false);
    expect(isSecondaryTouch({ pointerType: 'pen', isPrimary: true })).toBe(false);
    expect(isSecondaryTouch({ pointerType: 'mouse', isPrimary: true })).toBe(false);
    // A compatibility MouseEvent carries neither field: never a second finger.
    expect(isSecondaryTouch(new MouseEvent('mousedown') as unknown as PointerEvent)).toBe(false);
  });
});

describe('replayed press', () => {
  it('sends the pointer down again, marked as nobody\'s to claim', () => {
    const { el } = rig();
    const seen: { id: number; type: string; x: number; replayed: boolean }[] = [];
    el.addEventListener('pointerdown', (e) => {
      seen.push({ id: e.pointerId, type: e.pointerType, x: e.clientX, replayed: isReplayedPress(e) });
    });
    replayPress(el, { pointerId: 11, pointerType: 'touch', clientX: 42, clientY: 7 });
    el.dispatchEvent(pointer('pointerdown', 'touch', 12, 50, 7));
    expect(seen).toEqual([
      { id: 11, type: 'touch', x: 42, replayed: true },
      { id: 12, type: 'touch', x: 50, replayed: false },
    ]);
  });
});

describe('who holds a pointer', () => {
  it('names the session that holds a pointer for as long as it lasts', () => {
    const { begin, send } = rig();
    expect(DragSession.holding(3)).toBeNull();
    const session = begin('touch', 3, 10, 10);
    expect(DragSession.holding(3)).toBe(session);
    expect(DragSession.holding(4)).toBeNull();
    send('pointerup', 'touch', 3, 10, 10);
    expect(DragSession.holding(3)).toBeNull();
  });

  it('forgets a session its owner released', () => {
    const { begin } = rig();
    const session = begin('mouse', 1, 10, 10);
    session.release();
    expect(DragSession.holding(1)).toBeNull();
  });

  it('can be taken from its owner, who is told as for a cancelled pointer', () => {
    const { begin, log, captures, send } = rig();
    const session = begin('touch', 3, 10, 10, { capture: 'press' });
    session.cancel();
    expect(log.ends).toEqual(['cancel']);
    expect(session.isActive).toBe(false);
    expect(captures).toEqual(['set:3', 'release:3']);
    // The pointer's real lift is nobody's any more.
    send('pointerup', 'touch', 3, 10, 10);
    session.cancel();
    expect(log.ends).toEqual(['cancel']);
  });

  it('runs what waits for a session after its owner has heard the end, inside the same event', () => {
    const { begin, send } = rig();
    const order: string[] = [];
    begin('mouse', 1, 10, 10, { onEnd: () => { order.push('owner'); } });
    afterDragOf(1, () => order.push('after'));
    expect(order).toEqual([]);
    send('pointerup', 'mouse', 1, 10, 10);
    expect(order).toEqual(['owner', 'after']);
  });

  it('runs it at once when no session holds the pointer, and when the owner lets go', () => {
    const { begin } = rig();
    const order: string[] = [];
    afterDragOf(9, () => order.push('nobody'));
    const session = begin('mouse', 1, 10, 10);
    afterDragOf(1, () => order.push('released'));
    session.release();
    expect(order).toEqual(['nobody', 'released']);
  });
});

describe('a press kept for the camera', () => {
  it('is nobody\'s to claim, like a replayed one, and still the press it was', () => {
    const { el } = rig();
    const press = pointer('pointerdown', 'touch', 1, 10, 10);
    expect(isReplayedPress(press)).toBe(false);
    reservePressForCamera(press);
    expect(isReplayedPress(press)).toBe(true);
    expect(isPressSentAgain(press)).toBe(false);

    let sentAgain = false;
    el.addEventListener('pointerdown', (e) => { sentAgain = isPressSentAgain(e); }, { once: true });
    replayPress(el, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    expect(sentAgain).toBe(true);
  });
});

describe('a spent pointer', () => {
  it('is spent until whoever spent it gives it back', () => {
    expect(isPointerSpent(5)).toBe(false);
    const giveBack = spendPointer(5);
    expect(isPointerSpent(5)).toBe(true);
    expect(isPointerSpent(6)).toBe(false);
    giveBack();
    expect(isPointerSpent(5)).toBe(false);
  });
});
