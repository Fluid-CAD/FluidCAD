// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESS_HIGHLIGHT_MS, ViewerGestures, type GesturePoint, type GestureRelease } from '../src/input/viewer-gestures';
import { DragSession, isPointerSpent, replayPress, type DragEnd } from '../src/input/drag-session';
import { resetInputMode, setPenMode } from '../src/input/input-mode';
import { LIFT_GRACE_MS } from '../src/input/hold-timer';
import { CameraGate } from '../src/input/camera-gate';
import { forgetPenHover } from '../src/input/pointer-hover';
import { doubleTapMs, lastPointerKind, longPressMs, onPointerKindChange, type PointerKind } from '../src/input/pointer-kind';

// The 3D view reads taps, double taps, long presses and hovers from pointer
// events: a finger and a pen send them as they happen, where the mouse
// events a browser derives from them come late, in one burst, or not at all.
// A mouse has to come out of the same recogniser exactly as it went in.

type Buttons = { button?: number; buttons?: number };

function pointer(
  type: string, kind: PointerKind, id: number, x: number, y: number, init: PointerEventInit & Buttons = {},
): PointerEvent {
  const lifting = type === 'pointerup' || type === 'pointercancel';
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType: kind,
    pointerId: id,
    isPrimary: true,
    clientX: x,
    clientY: y,
    // What a browser reports: a move names no button; a lift names the one
    // that came up and leaves none down.
    button: type === 'pointermove' ? -1 : 0,
    buttons: lifting ? 0 : 1,
    ...init,
  });
}

const made: ViewerGestures[] = [];

function rig() {
  const container = document.createElement('div');
  const canvas = document.createElement('canvas');
  container.appendChild(canvas);
  document.body.appendChild(container);
  (canvas as any).setPointerCapture = () => {};
  (canvas as any).releasePointerCapture = () => {};

  const log: string[] = [];
  const releases: GestureRelease[] = [];
  const state = { armed: true, somethingThere: true, closable: true };
  const at = (p: GesturePoint) => `${p.kind}@${p.clientX},${p.clientY}`;
  const gestures = new ViewerGestures(canvas, {
    press: () => { log.push('press'); },
    release: (r) => { releases.push(r); log.push(`${r.tap ? 'tap' : 'release'} ${at(r)}`); },
    doubleTap: (p) => { log.push(`double ${at(p)}`); },
    contextMenuArmed: () => state.armed,
    contextMenu: (p) => {
      log.push(`menu ${at(p)}`);
      return state.somethingThere && (state.closable ? () => { log.push('close menu'); } : true);
    },
    hover: (p) => { log.push(`hover ${at(p)}`); },
    hoverEnd: () => { log.push('hoverEnd'); },
    pressHighlight: (p) => { log.push(p ? `light ${at(p)}` : 'unlight'); },
  }, () => Date.now());
  made.push(gestures);

  const send = (type: string, kind: PointerKind, id: number, x: number, y: number, init: PointerEventInit & Buttons = {}) => {
    const e = pointer(type, kind, id, x, y, init);
    canvas.dispatchEvent(e);
    return e;
  };
  /** The same, heard late: the event carries the time it happened at, ms, not the time it is sent. */
  const sendLate = (at: number, type: string, kind: PointerKind, id: number, x: number, y: number) => {
    const e = pointer(type, kind, id, x, y);
    Object.defineProperty(e, 'timeStamp', { value: at });
    canvas.dispatchEvent(e);
    return e;
  };
  /** A press and a lift, `hold` ms apart, the lift `drift` px to the right. */
  const tap = (kind: PointerKind, x: number, y: number, how: { hold?: number; drift?: number; id?: number } = {}) => {
    const { hold = 40, drift = 0, id = 1 } = how;
    send('pointerdown', kind, id, x, y);
    vi.advanceTimersByTime(hold / 2);
    if (drift) {
      send('pointermove', kind, id, x + drift, y);
    }
    vi.advanceTimersByTime(hold / 2);
    send('pointerup', kind, id, x + drift, y);
  };
  return { canvas, container, log, releases, state, gestures, send, sendLate, tap };
}

/** The page frozen for `ms`: no timer runs meanwhile, and what came due runs at the end of it, before a waiting lift is heard. */
function freeze(ms: number): void {
  (setTimeout as unknown as { clock: { jump(ms: number): void } }).clock.jump(ms);
}

const taps = (log: string[]) => log.filter(line => line.startsWith('tap') || line.startsWith('release'));

beforeEach(() => {
  vi.useFakeTimers();
  resetInputMode();
  forgetPenHover();
  window.dispatchEvent(pointer('pointermove', 'mouse', 1, 0, 0, { buttons: 0 }));
});

afterEach(() => {
  for (const gestures of made.splice(0)) {
    gestures.dispose();
  }
  vi.useRealTimers();
  resetInputMode();
  forgetPenHover();
  // The suite shares one window: leave it believing in a mouse.
  window.dispatchEvent(pointer('pointermove', 'mouse', 1, 0, 0, { buttons: 0 }));
  document.body.innerHTML = '';
});

describe('tap', () => {
  for (const kind of ['mouse', 'touch', 'pen'] as const) {
    it(`a ${kind}'s press and lift on one spot is a tap, reported where it lifted`, () => {
      const r = rig();
      r.tap(kind, 100, 100);
      expect(taps(r.log)).toEqual([`tap ${kind}@100,100`]);
    });

    it(`a ${kind}'s tap that drifts 6 px is still a tap; one that drifts 9 px is not`, () => {
      const r = rig();
      r.tap(kind, 100, 100, { drift: 6 });
      r.tap(kind, 300, 100, { drift: 9 });
      expect(taps(r.log)).toEqual([`tap ${kind}@106,100`, `release ${kind}@309,100`]);
    });
  }

  it('carries the modifier keys held at the lift', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 10, 10, { ctrlKey: true });
    r.send('pointerup', 'mouse', 1, 10, 10, { ctrlKey: true, shiftKey: true });
    expect(r.releases[0]).toMatchObject({ tap: true, ctrlKey: true, shiftKey: true, metaKey: false });
  });

  it('a finger that left its slop and came back made a drag, not a tap', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointermove', 'touch', 1, 130, 100);
    r.send('pointermove', 'touch', 1, 101, 100);
    r.send('pointerup', 'touch', 1, 101, 100);
    expect(taps(r.log)).toEqual(['release touch@101,100']);
  });

  it('a mouse is judged where it lifts, as its `mouseup` was', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 100, 100);
    r.send('pointermove', 'mouse', 1, 130, 100);
    r.send('pointermove', 'mouse', 1, 101, 100);
    r.send('pointerup', 'mouse', 1, 101, 100);
    expect(taps(r.log)).toEqual(['tap mouse@101,100']);
  });

  it('reports no release for a lift that is not over the canvas', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 100, 100);
    r.container.dispatchEvent(pointer('pointerup', 'mouse', 1, 102, 100));
    expect(taps(r.log)).toEqual([]);
  });

  it('a cancelled pointer tapped nothing', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointercancel', 'touch', 1, 100, 100);
    r.send('pointerup', 'touch', 1, 100, 100);
    expect(taps(r.log)).toEqual([]);
  });

  it('answers each tap once, whatever mouse events the browser adds after it', () => {
    const r = rig();
    r.tap('touch', 100, 100);
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'click']) {
      r.canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    }
    expect(r.log).toEqual(['press', 'tap touch@100,100']);
  });
});

describe('mouse buttons', () => {
  it('reports a press for every button, a release for the first only', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 50, 50, { button: 2, buttons: 2 });
    r.send('pointerup', 'mouse', 1, 50, 50, { button: 2, buttons: 0 });
    expect(r.log).toEqual(['press']);
  });

  it('the first button going up while the second is held is a release', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 50, 50);
    // A second button down, then the first up: both arrive as moves.
    r.send('pointermove', 'mouse', 1, 50, 50, { button: 2, buttons: 3 });
    r.send('pointermove', 'mouse', 1, 50, 50, { button: 0, buttons: 2 });
    r.send('pointerup', 'mouse', 1, 50, 50, { button: 2, buttons: 0 });
    expect(r.log).toEqual(['press', 'press', 'tap mouse@50,50']);
  });

  it('the first button going down while the second is held starts a click', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 50, 50, { button: 2, buttons: 2 });
    r.send('pointermove', 'mouse', 1, 200, 50, { buttons: 2 });
    r.send('pointermove', 'mouse', 1, 200, 50, { button: 0, buttons: 3 });
    r.send('pointermove', 'mouse', 1, 201, 50, { button: 0, buttons: 2 });
    expect(taps(r.log)).toEqual(['tap mouse@201,50']);
  });

  it('a held button that keeps being reported is not pressed again', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 50, 50);
    r.send('pointermove', 'mouse', 1, 50, 50, { button: 2, buttons: 3 });
    r.send('pointermove', 'mouse', 1, 60, 50, { button: 2, buttons: 3 });
    expect(r.log).toEqual(['press', 'press']);
  });
});

describe('double tap', () => {
  for (const kind of ['touch', 'pen'] as const) {
    it(`two ${kind} taps close in time and place are a double tap, after both taps`, () => {
      const r = rig();
      r.tap(kind, 100, 100);
      vi.advanceTimersByTime(120);
      r.tap(kind, 104, 100);
      expect(r.log.filter(line => !line.includes('light') && line !== 'press')).toEqual([
        `tap ${kind}@100,100`, `tap ${kind}@104,100`, `double ${kind}@104,100`,
      ]);
    });

    it(`two ${kind} taps too far apart in time are two taps`, () => {
      const r = rig();
      r.tap(kind, 100, 100);
      vi.advanceTimersByTime(doubleTapMs(kind) + 20);
      r.tap(kind, 100, 100);
      expect(r.log.some(line => line.startsWith('double'))).toBe(false);
    });

    it(`two ${kind} taps too far apart in place are two taps`, () => {
      const r = rig();
      r.tap(kind, 100, 100);
      vi.advanceTimersByTime(120);
      r.tap(kind, 160, 100);
      expect(r.log.some(line => line.startsWith('double'))).toBe(false);
    });

    it(`the browser's own dblclick after a ${kind}'s double tap is not a second one`, () => {
      const r = rig();
      r.tap(kind, 100, 100);
      vi.advanceTimersByTime(120);
      r.tap(kind, 100, 100);
      r.canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 100, clientY: 100 }));
      expect(r.log.filter(line => line.startsWith('double'))).toHaveLength(1);
    });
  }

  it('a third tap starts over', () => {
    const r = rig();
    for (let i = 0; i < 3; i += 1) {
      r.tap('touch', 100, 100);
      vi.advanceTimersByTime(100);
    }
    expect(r.log.filter(line => line.startsWith('double'))).toHaveLength(1);
    r.tap('touch', 100, 100);
    expect(r.log.filter(line => line.startsWith('double'))).toHaveLength(2);
  });

  it('a mouse double-clicks when the browser says so, and only then', () => {
    const r = rig();
    r.tap('mouse', 100, 100);
    vi.advanceTimersByTime(50);
    r.tap('mouse', 100, 100);
    // Two quick clicks are not a double click by this recogniser's clock:
    // the system's double-click time is the browser's to apply.
    expect(r.log.some(line => line.startsWith('double'))).toBe(false);
    r.canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 100, clientY: 100 }));
    expect(r.log.at(-1)).toBe('double mouse@100,100');
  });

  it('a mouse dblclick that ends a drag is none', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 100, 100);
    r.canvas.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 140, clientY: 100 }));
    expect(r.log.some(line => line.startsWith('double'))).toBe(false);
  });
});

describe('long press', () => {
  for (const kind of ['touch', 'pen'] as const) {
    it(`a ${kind} asks for the menu at its long press time, not before`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(longPressMs(kind) - 1);
      expect(r.log).not.toContain(`menu ${kind}@200,150`);
      vi.advanceTimersByTime(1);
      expect(r.log).toContain(`menu ${kind}@200,150`);
    });

    it(`a ${kind} that tapped while the page was frozen is a tap: no menu, and nothing lit up on the way`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(10);
      freeze(700);
      // The lift is heard a moment after the page is free again.
      vi.advanceTimersByTime(30);
      r.send('pointerup', kind, 1, 200, 150);
      vi.advanceTimersByTime(2000);
      expect(r.log).toEqual(['press', `tap ${kind}@200,150`]);
    });

    it(`a ${kind} held through a freeze gets its menu, once, a little later`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      freeze(700);
      expect(r.log).toEqual(['press']);
      vi.advanceTimersByTime(LIFT_GRACE_MS);
      expect(r.log.filter(line => line.startsWith('menu'))).toEqual([`menu ${kind}@200,150`]);
      vi.advanceTimersByTime(2000);
      r.send('pointerup', kind, 1, 200, 150);
      expect(r.log.filter(line => line.startsWith('menu'))).toHaveLength(1);
      expect(taps(r.log)).toEqual([`release ${kind}@200,150`]);
    });

    it(`a ${kind} that moved away, or was taken away, while the page was frozen asks for nothing`, () => {
      const r = rig();
      for (const [type, x] of [['pointermove', 230], ['pointercancel', 200]] as const) {
        r.send('pointerdown', kind, 1, 200, 150);
        freeze(700);
        vi.advanceTimersByTime(30);
        r.send(type, kind, 1, x, 150);
        vi.advanceTimersByTime(2000);
        expect(r.log.some(line => line.startsWith('menu')), type).toBe(false);
      }
    });

    it(`a ${kind} held still asks for the menu where it pressed, with no contextmenu event`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(longPressMs(kind) - 10);
      expect(r.log.some(line => line.startsWith('menu'))).toBe(false);
      vi.advanceTimersByTime(20);
      expect(r.log.filter(line => line.startsWith('menu'))).toEqual([`menu ${kind}@200,150`]);
    });

    it(`a ${kind}'s lift after its long press is no tap`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(600);
      r.send('pointerup', kind, 1, 200, 150);
      expect(taps(r.log)).toEqual([`release ${kind}@200,150`]);
    });

    it(`a ${kind} that moves away before the time is up asks for nothing`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(200);
      r.send('pointermove', kind, 1, 220, 150);
      vi.advanceTimersByTime(600);
      expect(r.log.some(line => line.startsWith('menu'))).toBe(false);
    });

    it(`a ${kind}'s contextmenu from the browser for the same press does not open it twice`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(450);
      // Android: while the finger is still down.
      const during = r.send('contextmenu', kind, 1, 201, 150);
      r.send('pointerup', kind, 1, 201, 150);
      // Windows: at the lift.
      vi.advanceTimersByTime(30);
      const after = r.send('contextmenu', kind, 1, 201, 150);
      expect(r.log.filter(line => line.startsWith('menu'))).toHaveLength(1);
      expect(during.defaultPrevented).toBe(true);
      expect(after.defaultPrevented).toBe(true);
    });

    it(`a ${kind}'s contextmenu that comes first opens the menu, and the timer adds nothing`, () => {
      const r = rig();
      r.send('pointerdown', kind, 1, 200, 150);
      vi.advanceTimersByTime(100);
      r.send('contextmenu', kind, 1, 200, 150);
      vi.advanceTimersByTime(600);
      r.send('pointerup', kind, 1, 200, 150);
      expect(r.log.filter(line => line.startsWith('menu'))).toEqual([`menu ${kind}@200,150`]);
      expect(taps(r.log)).toEqual([`release ${kind}@200,150`]);
    });
  }

  it('answers with the pressing finger as the pointer in use, whatever moved on the page meanwhile', () => {
    const r = rig();
    const inUse: PointerKind[] = [];
    const stop = onPointerKindChange(() => {});
    r.send('pointerdown', 'touch', 1, 200, 150);
    // A mouse nudged while the finger rests.
    window.dispatchEvent(pointer('pointermove', 'mouse', 5, 0, 0, { buttons: 0 }));
    expect(lastPointerKind()).toBe('mouse');
    const menus = r.log.length;
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    inUse.push(lastPointerKind());
    window.dispatchEvent(pointer('pointermove', 'mouse', 5, 0, 0, { buttons: 0 }));
    vi.advanceTimersByTime(600);
    inUse.push(lastPointerKind());
    expect(inUse).toEqual(['touch', 'touch']);
    expect(r.log.slice(menus).some(line => line.startsWith('menu touch'))).toBe(true);
    stop();
  });

  it('a later long press on the same spot gets its own menu', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(450);
    r.send('pointerup', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(2000);
    r.send('pointerdown', 'touch', 1, 200, 150);
    r.send('contextmenu', 'touch', 1, 200, 150);
    expect(r.log.filter(line => line.startsWith('menu'))).toHaveLength(2);
  });

  it('a mouse held still asks for nothing', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 200, 150);
    vi.advanceTimersByTime(2000);
    r.send('pointerup', 'mouse', 1, 200, 150);
    expect(r.log).toEqual(['press', 'tap mouse@200,150']);
  });

  it('a long press on nothing stays a press: its lift is a tap', () => {
    const r = rig();
    r.state.somethingThere = false;
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(600);
    expect(isPointerSpent(1)).toBe(false);
    r.send('pointerup', 'touch', 1, 200, 150);
    expect(taps(r.log)).toEqual(['tap touch@200,150']);
  });

  it('asks for nothing while no menu can be asked for', () => {
    const r = rig();
    r.state.armed = false;
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(600);
    const native = r.send('contextmenu', 'touch', 1, 200, 150);
    expect(r.log.some(line => line.startsWith('menu'))).toBe(false);
    expect(native.defaultPrevented).toBe(false);
  });

  it('spends the pointer for as long as it stays down, so that moving on turns nothing', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 7, 200, 150);
    vi.advanceTimersByTime(450);
    expect(isPointerSpent(7)).toBe(true);
    r.send('pointerup', 'touch', 7, 200, 150);
    expect(isPointerSpent(7)).toBe(false);
  });

  it('takes the press back from a drag that had claimed it', () => {
    const r = rig();
    const ends: DragEnd[] = [];
    r.canvas.addEventListener('pointerdown', (e) => {
      DragSession.begin(e as PointerEvent, { element: r.canvas, capture: 'press', onEnd: (end) => { ends.push(end); } });
      e.stopImmediatePropagation();
    }, true);
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(450);
    expect(r.log.filter(line => line.startsWith('menu'))).toHaveLength(1);
    expect(ends).toEqual(['cancel']);
    expect(DragSession.holding(1)).toBeNull();
  });

  it('does not fire for a press a drag has claimed and moved', () => {
    const r = rig();
    r.canvas.addEventListener('pointerdown', (e) => {
      DragSession.begin(e as PointerEvent, { element: r.canvas, capture: 'press', onEnd: () => {} });
      e.stopImmediatePropagation();
    }, true);
    r.send('pointerdown', 'touch', 1, 200, 150);
    r.send('pointermove', 'touch', 1, 240, 150);
    vi.advanceTimersByTime(600);
    expect(r.log.some(line => line.startsWith('menu'))).toBe(false);
  });

  it('keeps the click that follows a pen\'s lift from closing the menu', () => {
    const r = rig();
    const clicks = vi.fn();
    document.addEventListener('click', clicks);
    r.send('pointerdown', 'pen', 1, 200, 150);
    vi.advanceTimersByTime(450);
    r.send('pointerup', 'pen', 1, 200, 150);
    r.canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicks).not.toHaveBeenCalled();
    // Only that one: the next click is anybody's.
    vi.advanceTimersByTime(1);
    r.canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicks).toHaveBeenCalledTimes(1);
    document.removeEventListener('click', clicks);
  });
});

// The page keeps time and the browser does not: the lift of a short tap is
// heard hundreds of ms after it happened, when the menu is already open. Its
// own time tells.
describe('a lift heard after the long press opened the menu', () => {
  /** A press our timer answered with the menu. */
  function answered(kind: 'touch' | 'pen' = 'touch') {
    const r = rig();
    const downAt = Date.now();
    r.send('pointerdown', kind, 1, 200, 150);
    vi.advanceTimersByTime(longPressMs(kind) + 100);
    expect(r.log).toContain(`menu ${kind}@200,150`);
    r.log.length = 0;
    return { ...r, downAt };
  }

  it.each(['touch', 'pen'] as const)('of a %s that was down for 73 ms: the menu closes, and the press is a tap', (kind) => {
    const r = answered(kind);
    expect(isPointerSpent(1)).toBe(true);
    const clicks = vi.fn();
    r.canvas.addEventListener('click', clicks);
    r.sendLate(r.downAt + 73, 'pointerup', kind, 1, 200, 150);
    r.canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(r.log).toEqual(['close menu', `tap ${kind}@200,150`]);
    expect(isPointerSpent(1)).toBe(false);
    expect(clicks).toHaveBeenCalledTimes(1);
    // No menu was served for it, so a right click right after it gets one.
    r.send('contextmenu', kind, 1, 200, 150);
    expect(r.log.at(-1)).toBe(`menu ${kind}@200,150`);
  });

  it('two such taps are a double tap', () => {
    const r = answered();
    r.sendLate(r.downAt + 40, 'pointerup', 'touch', 1, 200, 150);
    r.tap('touch', 200, 150);
    expect(r.log.at(-1)).toBe('double touch@200,150');
  });

  it('of a press that a drag had claimed: the menu closes and it is a tap, the drag stays cancelled', () => {
    const r = rig();
    const ends: DragEnd[] = [];
    r.canvas.addEventListener('pointerdown', (e) => {
      DragSession.begin(e as PointerEvent, { element: r.canvas, capture: 'press', onEnd: (end) => { ends.push(end); } });
      e.stopImmediatePropagation();
    }, true);
    const downAt = Date.now();
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(500);
    r.sendLate(downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(r.log.slice(-2)).toEqual(['close menu', 'tap touch@200,150']);
    expect(ends).toEqual(['cancel']);
  });

  it('a press that slid away before the time was up is a drag: the menu closes and the camera gets the pointer', () => {
    const r = answered();
    r.sendLate(r.downAt + 90, 'pointermove', 'touch', 1, 230, 150);
    expect(r.log).toEqual(['close menu']);
    expect(isPointerSpent(1)).toBe(false);
    r.send('pointerup', 'touch', 1, 260, 150);
    expect(r.log).toEqual(['close menu', 'release touch@260,150']);
  });

  it('a press the browser took away before the time was up closes the menu and taps nothing', () => {
    const r = answered();
    r.sendLate(r.downAt + 90, 'pointercancel', 'touch', 1, 200, 150);
    expect(r.log).toEqual(['close menu']);
  });

  it('of a real hold: the menu stays, however late the lift is heard, and wherever the finger moved on to', () => {
    const r = answered();
    vi.advanceTimersByTime(600);
    r.sendLate(r.downAt + longPressMs('touch') + 50, 'pointermove', 'touch', 1, 260, 150);
    expect(isPointerSpent(1)).toBe(true);
    r.sendLate(r.downAt + longPressMs('touch') + 90, 'pointerup', 'touch', 1, 260, 150);
    expect(r.log).toEqual(['release touch@260,150']);

    const edge = answered();
    edge.sendLate(edge.downAt + longPressMs('touch'), 'pointerup', 'touch', 1, 200, 150);
    expect(edge.log).toEqual(['release touch@200,150']);
  });

  it('that carries no usable time keeps the menu: none, or one before the press', () => {
    for (const at of [0, 1]) {
      const r = answered();
      r.sendLate(at, 'pointerup', 'touch', 1, 200, 150);
      expect(r.log, `at ${at}`).toEqual(['release touch@200,150']);
    }
  });

  it('keeps a menu the browser\'s contextmenu opened, or came for as well', () => {
    const first = rig();
    const downAt = Date.now();
    first.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(longPressMs('touch') - 50);
    first.send('contextmenu', 'touch', 1, 200, 150);
    first.sendLate(downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(first.log).not.toContain('close menu');
    expect(taps(first.log)).toEqual(['release touch@200,150']);

    const both = answered();
    both.send('contextmenu', 'touch', 1, 200, 150);
    both.sendLate(both.downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(both.log).toEqual(['release touch@200,150']);
  });

  it('keeps a menu the user has done something in: a key, another finger on it', () => {
    const typed = answered();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    typed.sendLate(typed.downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(typed.log).toEqual(['release touch@200,150']);

    const pressed = answered();
    document.body.dispatchEvent(pointer('pointerdown', 'touch', 2, 400, 300, { isPrimary: false }));
    pressed.sendLate(pressed.downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(pressed.log).toEqual(['release touch@200,150']);
  });

  it('keeps a menu nobody can close', () => {
    const r = rig();
    r.state.closable = false;
    const downAt = Date.now();
    r.send('pointerdown', 'touch', 1, 200, 150);
    vi.advanceTimersByTime(500);
    r.sendLate(downAt + 73, 'pointerup', 'touch', 1, 200, 150);
    expect(taps(r.log)).toEqual(['release touch@200,150']);
  });
});

describe('the browser\'s context menu', () => {
  it('opens on a mouse right click, at the click', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 200, 150, { button: 2, buttons: 2 });
    const menu = r.send('contextmenu', 'mouse', 1, 200, 150, { button: 2 });
    expect(r.log).toEqual(['press', 'menu mouse@200,150']);
    expect(menu.defaultPrevented).toBe(true);
  });

  it('stays shut after a right-button drag, which slid the view', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 200, 150, { button: 2, buttons: 2 });
    const menu = r.send('contextmenu', 'mouse', 1, 260, 150, { button: 2 });
    expect(r.log).toEqual(['press']);
    // Left to the camera library, which suppresses the browser's own menu.
    expect(menu.defaultPrevented).toBe(false);
  });

  it('opens on a pen\'s barrel button, and not after a barrel-button drag', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 1, 300, 200, { button: 2, buttons: 2 });
    r.send('contextmenu', 'pen', 1, 300, 200);
    r.send('pointerup', 'pen', 1, 300, 200, { button: 2 });
    r.send('pointerdown', 'pen', 1, 300, 200, { button: 2, buttons: 2 });
    r.send('contextmenu', 'pen', 1, 340, 200);
    expect(r.log.filter(line => line.startsWith('menu'))).toEqual(['menu pen@300,200']);
  });

  it('measures a second button pressed mid-drag from where it went down', () => {
    const r = rig();
    r.send('pointerdown', 'mouse', 1, 100, 100);
    r.send('pointermove', 'mouse', 1, 300, 100);
    r.send('pointermove', 'mouse', 1, 300, 100, { button: 2, buttons: 3 });
    r.send('contextmenu', 'mouse', 1, 300, 100, { button: 2 });
    expect(r.log.filter(line => line.startsWith('menu'))).toEqual(['menu mouse@300,100']);
  });

  it('opens on a long press over a part the drag has claimed', () => {
    // The part drag claims its presses on this canvas, in the capture phase,
    // with stopImmediatePropagation — registered after the recogniser.
    const r = rig();
    r.canvas.addEventListener('pointerdown', e => e.stopImmediatePropagation(), true);
    r.tap('touch', 100, 100);
    r.send('pointerdown', 'touch', 1, 400, 300);
    r.send('contextmenu', 'touch', 1, 400, 300);
    expect(r.log.filter(line => line.startsWith('menu'))).toEqual(['menu touch@400,300']);
  });
});

describe('hover', () => {
  it('a mouse moving with nothing pressed hovers; with a button down it does not', () => {
    const r = rig();
    r.send('pointermove', 'mouse', 1, 10, 20, { buttons: 0 });
    r.send('pointerdown', 'mouse', 1, 10, 20);
    r.send('pointermove', 'mouse', 1, 30, 20);
    r.send('pointerup', 'mouse', 1, 30, 20);
    r.send('pointermove', 'mouse', 1, 40, 20, { buttons: 0 });
    expect(r.log.filter(line => line.startsWith('hover'))).toEqual(['hover mouse@10,20', 'hover mouse@40,20']);
  });

  it('a pen above the glass hovers; a pen in contact does not', () => {
    const r = rig();
    r.send('pointermove', 'pen', 1, 10, 20, { buttons: 0 });
    r.send('pointerdown', 'pen', 1, 10, 20);
    r.send('pointermove', 'pen', 1, 12, 20);
    expect(r.log.filter(line => line.startsWith('hover'))).toEqual(['hover pen@10,20']);
  });

  it('a finger never hovers', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 10, 20);
    r.send('pointermove', 'touch', 1, 12, 20);
    r.send('pointerup', 'touch', 1, 12, 20);
    r.send('pointermove', 'touch', 1, 12, 20, { buttons: 0 });
    expect(r.log.some(line => line.startsWith('hover '))).toBe(false);
  });

  it('ends when the pointer leaves the canvas', () => {
    const r = rig();
    r.canvas.dispatchEvent(pointer('pointerleave', 'mouse', 1, 0, 0, { buttons: 0 }));
    expect(r.log).toEqual(['hoverEnd']);
  });

  it('ignores the mousemove a browser sends after a tap', () => {
    const r = rig();
    r.canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(r.log).toEqual([]);
  });
});

describe('highlight on press', () => {
  it('lights what a resting finger is on, and takes it off at the lift', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    expect(r.log).toEqual(['press']);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    expect(r.log).toEqual(['press', 'light touch@100,100']);
    r.send('pointerup', 'touch', 1, 100, 100);
    expect(r.log).toEqual(['press', 'light touch@100,100', 'unlight', 'tap touch@100,100']);
  });

  it('takes it off when the finger slides away, and when the browser cancels it', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    r.send('pointermove', 'touch', 1, 140, 100);
    expect(r.log.at(-1)).toBe('unlight');
    r.send('pointerup', 'touch', 1, 140, 100);

    r.send('pointerdown', 'touch', 1, 100, 100);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    r.send('pointercancel', 'touch', 1, 100, 100);
    expect(r.log.at(-1)).toBe('unlight');
  });

  it('lights nothing for a drag that is under way before the wait is over', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    vi.advanceTimersByTime(30);
    r.send('pointermove', 'touch', 1, 140, 100);
    vi.advanceTimersByTime(500);
    expect(r.log.some(line => line.startsWith('light'))).toBe(false);
  });

  it('takes it off when the long press opens the menu', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    vi.advanceTimersByTime(longPressMs('touch'));
    expect(r.log).toEqual(['press', 'light touch@100,100', 'menu touch@100,100', 'unlight']);
  });

  it('lights for a pen that has never hovered, not for one that has, and never for a mouse', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 1, 100, 100);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    r.send('pointerup', 'pen', 1, 100, 100);
    expect(r.log.filter(line => line.startsWith('light'))).toHaveLength(1);

    // Seen above the glass: from here on its hover shows the target.
    window.dispatchEvent(pointer('pointermove', 'pen', 1, 100, 100, { buttons: 0 }));
    r.send('pointerdown', 'pen', 1, 100, 100);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    r.send('pointerup', 'pen', 1, 100, 100);
    r.send('pointerdown', 'mouse', 2, 100, 100);
    vi.advanceTimersByTime(PRESS_HIGHLIGHT_MS);
    expect(r.log.filter(line => line.startsWith('light'))).toHaveLength(1);
  });
});

describe('presses that are someone else\'s', () => {
  it('a press sent again for the camera is no press', () => {
    const r = rig();
    replayPress(r.canvas, { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
    r.send('pointerup', 'touch', 1, 100, 100);
    expect(r.log).toEqual([]);
  });

  it('the menu a browser asks for after a tap with two fingers is not opened, and one asked for after that is', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 300, 100, { isPrimary: false });
    r.send('pointerup', 'touch', 1, 100, 100);
    r.send('pointerup', 'touch', 2, 300, 100, { isPrimary: false });
    // Chromium's, where the platform has it: at the place of the first finger.
    const native = r.send('contextmenu', 'touch', 1, 100, 100);
    expect(r.log.filter(line => line.startsWith('menu'))).toEqual([]);
    expect(native.defaultPrevented).toBe(true);

    r.send('pointerdown', 'touch', 3, 100, 100);
    r.send('contextmenu', 'touch', 3, 100, 100);
    expect(r.log.filter(line => line.startsWith('menu'))).toEqual(['menu touch@100,100']);
  });

  it('a second finger makes the gesture the camera\'s: neither lift is a tap', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 1, 100, 100);
    r.send('pointerdown', 'touch', 2, 200, 100, { isPrimary: false });
    vi.advanceTimersByTime(600);
    r.send('pointerup', 'touch', 2, 200, 100, { isPrimary: false });
    r.send('pointerup', 'touch', 1, 100, 100);
    expect(r.log).toEqual(['press']);
  });

  it('a finger landing beside one that is down elsewhere starts nothing', () => {
    const r = rig();
    r.send('pointerdown', 'touch', 2, 200, 100, { isPrimary: false });
    r.send('pointerup', 'touch', 2, 200, 100, { isPrimary: false });
    expect(r.log).toEqual([]);
  });

  it('reports the release of a press a drag claimed after the drag has settled it', () => {
    const r = rig();
    r.canvas.addEventListener('pointerdown', (e) => {
      DragSession.begin(e as PointerEvent, {
        element: r.canvas,
        capture: 'press',
        onEnd: () => { r.log.push('drag settled'); },
      });
      e.stopImmediatePropagation();
    }, true);
    r.send('pointerdown', 'mouse', 1, 100, 100);
    r.send('pointerup', 'mouse', 1, 100, 100);
    expect(r.log).toEqual(['press', 'drag settled', 'tap mouse@100,100']);
  });

  it('while fingers only navigate, a finger\'s tap, long press and contextmenu are none of the viewer\'s', () => {
    const r = rig();
    // The gate is what keeps a finger's press for the camera.
    const gate = new CameraGate({ element: r.canvas, toCamera: () => {} });
    window.dispatchEvent(pointer('pointerdown', 'pen', 9, 0, 0));
    window.dispatchEvent(pointer('pointerup', 'pen', 9, 0, 0));
    r.send('pointerdown', 'touch', 1, 100, 100);
    vi.advanceTimersByTime(600);
    const native = r.send('contextmenu', 'touch', 1, 100, 100);
    r.send('pointerup', 'touch', 1, 100, 100);
    expect(r.log).toEqual([]);
    expect(native.defaultPrevented).toBe(true);

    // The pen itself still taps, and with pen mode switched off so does the finger.
    r.tap('pen', 100, 100);
    setPenMode(false);
    r.tap('touch', 300, 100);
    expect(taps(r.log)).toEqual(['tap pen@100,100', 'tap touch@300,100']);
    gate.dispose();
  });

  it('a finger landing while a pen is in contact is the hand that holds it', () => {
    const r = rig();
    r.send('pointerdown', 'pen', 5, 100, 100);
    // Whatever the mode: here fingers may select, and this one still does not.
    setPenMode(false);
    r.send('pointerdown', 'touch', 1, 300, 300);
    r.send('pointerup', 'touch', 1, 300, 300);
    r.send('pointerup', 'pen', 5, 100, 100);
    expect(taps(r.log)).toEqual(['tap pen@100,100']);
  });
});
