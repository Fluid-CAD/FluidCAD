// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ToolPointerInput, drawsByContact, toolPointerOptions, type ToolClick, type ToolPointer, type ToolPointerSink,
} from '../src/interactive/tools/tool-pointer-input';
import { isReplayedPress, reservePressForCamera } from '../src/input/drag-session';
import { forgetPenHover } from '../src/input/pointer-hover';
import type { PointerKind } from '../src/input/pointer-kind';

// What a pointer on the canvas means to an armed drawing tool. The tools
// read two things, a hover and a click; this is where the pointer stream
// becomes them. A mouse and a pen that hovers must come out exactly as the
// mouse events did (click, move, click). A finger, and a pen that has never
// been seen above the glass, hover while they are down and click where they
// lift; their press that slides is press-drag-release.

type Seen =
  | { hover: [number, number] }
  | { press: [number, number] }
  | { click: [number, number]; dragged: boolean; ctrl?: boolean }
  | { abandoned: boolean };

const benches: { dispose(): void }[] = [];

function bench(options: { takesStrokes?: boolean } = {}) {
  const canvas = document.createElement('canvas');
  // In the document: its events reach the window, where the kind of the
  // pointer in use is read and a claimed press is followed.
  document.body.appendChild(canvas);
  const seen: Seen[] = [];
  /** Whether the tool waits for the first point of a shape. */
  const state = { awaitingFirst: true, liftOnlyPoints: false };
  const sink: ToolPointerSink = {
    takesStrokes: options.takesStrokes ?? true,
    press: (at: ToolPointer) => seen.push({ press: [at.clientX, at.clientY] }),
    hover: (at: ToolPointer) => seen.push({ hover: [at.clientX, at.clientY] }),
    click: (click: ToolClick) => {
      seen.push({ click: [click.clientX, click.clientY], dragged: click.dragged, ...(click.ctrlKey ? { ctrl: true } : {}) });
      // A first point placed: the next one is not the first.
      state.awaitingFirst = false;
    },
    dragStartsShape: () => state.awaitingFirst,
    liftOnlyPoints: () => state.liftOnlyPoints,
    strokeAbandoned: (beganShape: boolean) => seen.push({ abandoned: beganShape }),
  };
  const input = new ToolPointerInput(canvas, sink);
  input.attach();
  // The camera's gate stands in the bubble phase: it hears a press nobody claimed.
  const camera: string[] = [];
  canvas.addEventListener('pointerdown', (e) => {
    camera.push(`${e.pointerId}@${e.clientX},${e.clientY}${isReplayedPress(e) ? ' handed on' : ''}`);
  });
  const send = (type: string, kind: PointerKind, x: number, y: number, init: PointerEventInit = {}): PointerEvent => {
    const event = new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerType: kind, pointerId: 1, isPrimary: true,
      clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0, ...init,
    });
    canvas.dispatchEvent(event);
    return event;
  };
  const self = {
    canvas, seen, state, camera, send, input,
    clicks: () => seen.filter((s): s is Extract<Seen, { click: unknown }> => 'click' in s),
    dispose: () => {
      input.detach();
      canvas.remove();
    },
  };
  benches.push(self);
  return self;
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

describe('a mouse draws by click, move, click', () => {
  it('hovers on every move, with or without a button down', () => {
    const b = bench();
    b.send('pointermove', 'mouse', 10, 10);
    b.send('pointermove', 'mouse', 20, 12, { buttons: 1 });
    expect(b.seen).toEqual([{ hover: [10, 10] }, { hover: [20, 12] }]);
  });

  it('clicks where it releases, when that is within 8 px of its press', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointerup', 'mouse', 105, 106);
    expect(b.seen).toEqual([{ press: [100, 100] }, { click: [105, 106], dragged: false }]);
  });

  it('does not click after a drag, and the camera has the press', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointermove', 'mouse', 140, 100, { buttons: 1 });
    b.send('pointerup', 'mouse', 140, 100);
    expect(b.clicks()).toEqual([]);
    // Never claimed: the gate heard it, as it always has.
    expect(b.camera).toEqual(['1@100,100']);
  });

  it('counts exactly the tools\' own test: 8 px is a click, a hair more is not', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointerup', 'mouse', 108, 100);
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointerup', 'mouse', 108, 101);
    expect(b.clicks()).toEqual([{ click: [108, 100], dragged: false }]);
  });

  it('carries the modifiers held at the click', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1, ctrlKey: true });
    b.send('pointerup', 'mouse', 100, 100, { ctrlKey: true });
    expect(b.clicks()).toEqual([{ click: [100, 100], dragged: false, ctrl: true }]);
  });

  it('clicks with any button, as the mouse events did', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { button: 2, buttons: 2 });
    b.send('pointerup', 'mouse', 100, 100, { button: 2 });
    expect(b.clicks()).toHaveLength(1);
  });

  it('reads a second button pressed and released under the first from the moves that name it', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { button: 0, buttons: 1 });
    // The right button goes down and comes up while the left is held.
    b.send('pointermove', 'mouse', 300, 300, { button: 2, buttons: 3 });
    b.send('pointermove', 'mouse', 300, 300, { button: 2, buttons: 1 });
    expect(b.seen).toEqual([{ press: [100, 100] }, { press: [300, 300] }, { click: [300, 300], dragged: false }]);
  });

  it('never has a stroke: nothing is claimed and nothing abandoned', () => {
    const b = bench();
    b.send('pointerdown', 'mouse', 100, 100, { buttons: 1 });
    b.send('pointermove', 'mouse', 200, 200, { buttons: 1 });
    b.send('pointerup', 'mouse', 200, 200);
    expect(b.seen.some((s) => 'abandoned' in s)).toBe(false);
    expect(b.seen.filter((s) => 'click' in s)).toEqual([]);
  });
});

describe('a pen that hovers draws as the mouse does', () => {
  function hoveringPen() {
    const b = bench();
    // Seen above the glass: a move with nothing pressed.
    b.send('pointermove', 'pen', 50, 50, { buttons: 0 });
    b.seen.length = 0;
    return b;
  }

  it('hovers above the glass, and taps are clicks', () => {
    const b = hoveringPen();
    b.send('pointermove', 'pen', 100, 100);
    b.send('pointerdown', 'pen', 100, 100, { buttons: 1 });
    b.send('pointerup', 'pen', 102, 101);
    expect(b.seen).toEqual([{ hover: [100, 100] }, { press: [100, 100] }, { click: [102, 101], dragged: false }]);
  });

  it('places nothing with a drag, which stays the camera\'s', () => {
    const b = hoveringPen();
    b.send('pointerdown', 'pen', 100, 100, { buttons: 1 });
    b.send('pointermove', 'pen', 160, 100, { buttons: 1 });
    b.send('pointerup', 'pen', 160, 100);
    expect(b.clicks()).toEqual([]);
    expect(b.camera).toEqual(['1@100,100']);
  });
});

// The owner's switch: a pen that hovers may draw by contact as well. Off as
// shipped (the tests above); these hold when it is flipped.
describe('a pen that hovers, with drawing by contact switched on', () => {
  beforeEach(() => {
    toolPointerOptions.hoveringPenDrawsByContact = true;
  });

  afterEach(() => {
    toolPointerOptions.hoveringPenDrawsByContact = false;
  });

  function hoveringPen() {
    const b = bench();
    b.send('pointermove', 'pen', 50, 50, { buttons: 0 });
    b.seen.length = 0;
    return b;
  }

  it('is off as shipped, and read from that one place', () => {
    toolPointerOptions.hoveringPenDrawsByContact = false;
    hoveringPen();
    expect(drawsByContact('pen')).toBe(false);
    toolPointerOptions.hoveringPenDrawsByContact = true;
    expect(drawsByContact('pen')).toBe(true);
    expect(drawsByContact('mouse')).toBe(false);
    expect(drawsByContact('touch')).toBe(true);
  });

  it('still hovers above the glass, and a tap still places one point: tap, move, tap', () => {
    const b = hoveringPen();
    b.send('pointermove', 'pen', 100, 100, { buttons: 0 });
    b.send('pointerdown', 'pen', 100, 100, { buttons: 1 });
    b.send('pointerup', 'pen', 101, 100);
    b.send('pointermove', 'pen', 180, 120, { buttons: 0 });
    expect(b.seen).toEqual([
      { hover: [100, 100] },
      { hover: [100, 100] },
      { hover: [101, 100] },
      { click: [101, 100], dragged: false },
      { hover: [180, 120] },
    ]);
  });

  it('draws press-drag-release, and its drag is no longer the camera\'s', () => {
    const b = hoveringPen();
    b.send('pointerdown', 'pen', 100, 100, { buttons: 1 });
    b.send('pointermove', 'pen', 130, 100, { buttons: 1 });
    b.send('pointerup', 'pen', 220, 130);
    expect(b.clicks()).toEqual([
      { click: [100, 100], dragged: false },
      { click: [220, 130], dragged: true },
    ]);
    expect(b.camera).toEqual([]);
  });

  it('its barrel button draws nothing and stays the camera\'s; a mouse is as it was', () => {
    const b = hoveringPen();
    b.send('pointerdown', 'pen', 100, 100, { button: 2, buttons: 2 });
    b.send('pointermove', 'pen', 160, 100, { buttons: 2 });
    b.send('pointerup', 'pen', 160, 100, { button: 2 });
    expect(b.clicks()).toEqual([]);
    expect(b.camera).toEqual(['1@100,100']);

    b.seen.length = 0;
    b.send('pointermove', 'mouse', 300, 300, { buttons: 0 });
    b.send('pointerdown', 'mouse', 300, 300, { buttons: 1 });
    b.send('pointerup', 'mouse', 300, 300);
    expect(b.seen).toEqual([{ hover: [300, 300] }, { press: [300, 300] }, { click: [300, 300], dragged: false }]);
  });
});

for (const kind of ['touch', 'pen'] as const) {
  const who = kind === 'touch' ? 'a finger' : 'a pen that does not hover';

  describe(`${who} draws by contact`, () => {
    it('a tap is a hover and a click on the spot: one point, as a click places one', () => {
      const b = bench();
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.send('pointerup', kind, 101, 100);
      expect(b.seen).toEqual([
        { hover: [100, 100] },
        { hover: [101, 100] },
        { click: [101, 100], dragged: false },
      ]);
    });

    it('takes the press from the camera', () => {
      const b = bench();
      const press = b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.send('pointermove', kind, 180, 100, { buttons: 1 });
      b.send('pointerup', kind, 180, 100);
      expect(b.camera).toEqual([]);
      // The compatibility mouse events are left alone: nothing was prevented.
      expect(press.defaultPrevented).toBe(false);
    });

    it('press-drag-release: the first point where it pressed, live hovers while it slides, the second where it lifts', () => {
      const b = bench();
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      // Inside the slop: still a tap in the making.
      b.send('pointermove', kind, 104, 100, { buttons: 1 });
      expect(b.clicks()).toEqual([]);
      b.send('pointermove', kind, 130, 100, { buttons: 1 });
      // Past it: the first point, at the PRESS, then the hover of where the finger is.
      expect(b.seen).toEqual([
        { hover: [100, 100] },
        { click: [100, 100], dragged: false },
        { hover: [130, 100] },
      ]);
      b.send('pointermove', kind, 200, 120, { buttons: 1 });
      b.send('pointerup', kind, 220, 130);
      expect(b.seen.slice(3)).toEqual([
        { hover: [200, 120] },
        { hover: [220, 130] },
        { click: [220, 130], dragged: true },
      ]);
    });

    it('press, slide to refine, lift to place: a later point goes where the pointer lifts, and only there', () => {
      const b = bench();
      b.state.awaitingFirst = false;
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.send('pointermove', kind, 150, 150, { buttons: 1 });
      b.send('pointerup', kind, 160, 160);
      expect(b.clicks()).toEqual([{ click: [160, 160], dragged: false }]);
      expect(b.seen[0]).toEqual({ hover: [100, 100] });
    });

    it('places nothing when the browser takes the pointer away, and says a begun shape goes too', () => {
      const b = bench();
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.send('pointermove', kind, 160, 100, { buttons: 1 });
      b.send('pointercancel', kind, 160, 100);
      expect(b.clicks()).toEqual([{ click: [100, 100], dragged: false }]);
      expect(b.seen.at(-1)).toEqual({ abandoned: true });
      // The pointer is nobody's now: its late lift places nothing.
      b.send('pointerup', kind, 160, 100);
      expect(b.clicks()).toHaveLength(1);
    });

    it('with the size kept open, the lift only points: the hover, and no click', () => {
      const b = bench();
      b.state.awaitingFirst = false;
      b.state.liftOnlyPoints = true;
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.send('pointermove', kind, 150, 100, { buttons: 1 });
      b.send('pointerup', kind, 150, 100);
      expect(b.clicks()).toEqual([]);
      expect(b.seen.at(-1)).toEqual({ hover: [150, 100] });
    });

    it('a tool put away under the pointer gets nothing from its lift', () => {
      const b = bench();
      b.send('pointerdown', kind, 100, 100, { buttons: 1 });
      b.input.detach();
      b.send('pointerup', kind, 100, 100);
      expect(b.clicks()).toEqual([]);
    });
  });
}

describe('two fingers are the camera\'s', () => {
  it('a second finger takes the stroke away with nothing placed, and both presses reach the camera in the order they landed', () => {
    const b = bench();
    b.state.awaitingFirst = false;
    b.send('pointerdown', 'touch', 100, 100, { pointerId: 1, buttons: 1 });
    b.send('pointermove', 'touch', 140, 110, { pointerId: 1, buttons: 1 });
    b.send('pointerdown', 'touch', 300, 100, { pointerId: 2, isPrimary: false, buttons: 1 });
    expect(b.seen.at(-1)).toEqual({ abandoned: false });
    // The first from where it is now, sent again; then the second, as it came.
    expect(b.camera).toEqual(['1@140,110 handed on', '2@300,100']);
    b.send('pointermove', 'touch', 120, 110, { pointerId: 1, buttons: 1 });
    b.send('pointerup', 'touch', 120, 110, { pointerId: 1 });
    b.send('pointerup', 'touch', 320, 100, { pointerId: 2, isPrimary: false });
    expect(b.clicks()).toEqual([]);
  });

  it('a stroke that had begun a shape says so when it is taken away', () => {
    const b = bench();
    b.send('pointerdown', 'touch', 100, 100, { pointerId: 1, buttons: 1 });
    b.send('pointermove', 'touch', 150, 100, { pointerId: 1, buttons: 1 });
    expect(b.clicks()).toHaveLength(1);
    b.send('pointerdown', 'touch', 300, 100, { pointerId: 2, isPrimary: false, buttons: 1 });
    expect(b.seen.at(-1)).toEqual({ abandoned: true });
  });

  it('the palm under a drawing pen gets nothing, and the pen keeps its stroke', () => {
    const b = bench();
    b.state.awaitingFirst = false;
    b.send('pointerdown', 'pen', 100, 100, { pointerId: 5, buttons: 1 });
    b.send('pointermove', 'pen', 150, 100, { pointerId: 5, buttons: 1 });
    b.send('pointerdown', 'touch', 300, 300, { pointerId: 1, buttons: 1 });
    expect(b.camera).toEqual([]);
    b.send('pointerup', 'pen', 160, 100, { pointerId: 5 });
    expect(b.clicks()).toEqual([{ click: [160, 100], dragged: false }]);
  });
});

describe('pen mode: fingers only navigate', () => {
  it('a finger\'s press kept for the camera draws nothing and reaches the camera', () => {
    const b = bench();
    // What the camera's gate does on the window before the canvas hears the press.
    const reserve = (e: Event): void => reservePressForCamera(e);
    window.addEventListener('pointerdown', reserve, true);
    try {
      b.send('pointerdown', 'touch', 100, 100, { buttons: 1 });
      b.send('pointermove', 'touch', 160, 100, { buttons: 1 });
      b.send('pointerup', 'touch', 160, 100);
    } finally {
      window.removeEventListener('pointerdown', reserve, true);
    }
    expect(b.seen).toEqual([]);
    expect(b.camera).toEqual(['1@100,100 handed on']);
  });
});

describe('a tool that only takes taps', () => {
  it('leaves a finger\'s drag to the camera and takes its tap', () => {
    const b = bench({ takesStrokes: false });
    b.send('pointerdown', 'touch', 100, 100, { buttons: 1 });
    b.send('pointermove', 'touch', 180, 100, { buttons: 1 });
    b.send('pointerup', 'touch', 180, 100);
    expect(b.clicks()).toEqual([]);
    expect(b.camera).toEqual(['1@100,100']);

    b.send('pointerdown', 'touch', 200, 200, { buttons: 1 });
    b.send('pointerup', 'touch', 201, 200);
    expect(b.clicks()).toEqual([{ click: [201, 200], dragged: false }]);
  });

  it('takes no tap from two fingers landing together', () => {
    const b = bench({ takesStrokes: false });
    b.send('pointerdown', 'touch', 100, 100, { pointerId: 1, buttons: 1 });
    b.send('pointerdown', 'touch', 300, 100, { pointerId: 2, isPrimary: false, buttons: 1 });
    b.send('pointerup', 'touch', 100, 100, { pointerId: 1 });
    expect(b.clicks()).toEqual([]);
  });
});
