import type { CDPSession, Page } from 'playwright';

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** A place on the page, in CSS pixels of the viewport. */
export interface Point {
  x: number;
  y: number;
}

/** How a drag is paced: a hand takes time, and the browser decides what a gesture is from it. */
export interface DragPace {
  /** Moves between the two ends. */
  steps?: number;
  /** Milliseconds between two moves. */
  stepMs?: number;
  /** Milliseconds the pointer rests after it lands, before it moves. */
  hold?: number;
  /** False leaves the pointer down at the end, to look at the page mid-drag; `up()` ends it. */
  release?: boolean;
}

/**
 * What a finger, a pen and a mouse can all do, so one test body can be run
 * with each: `for (const kind of ['mouse', 'finger', 'pen'])`.
 */
export interface Pointer {
  readonly kind: 'mouse' | 'finger' | 'pen';
  /** A press and a release on one spot. */
  tap(x: number, y: number): Promise<void>;
  /** Two taps on one spot, close enough in time for the browser to call them a double click. */
  doubleTap(x: number, y: number): Promise<void>;
  /** A press, a move in steps, a release. */
  drag(x0: number, y0: number, x1: number, y1: number, pace?: DragPace): Promise<void>;
}

/** The points of a straight path after its start, the end included. */
function* along(x0: number, y0: number, x1: number, y1: number, steps: number): Generator<Point> {
  for (let i = 1; i <= steps; i++) {
    yield { x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps };
  }
}

/** An input, and how long the hand takes before its next one, ms. */
type Paced = [send: () => Promise<void>, rest?: number];

/**
 * Sends inputs at a hand's pace: every pause is counted from the moment its
 * input was sent. The page's answers are waited for once, at the end. To wait
 * for each in turn is to press for as long as the page is busy: a 60 ms tap
 * on a loaded machine lasted up to 1800 ms by the events' own times, and
 * really was a long press. CDP hands inputs on in the order they are sent and
 * stamps them as they arrive, so neither suffers from not waiting.
 */
async function atAHandsPace(inputs: Paced[]): Promise<void> {
  const answers: Promise<void>[] = [];
  for (const [send, rest = 0] of inputs) {
    const answer = send();
    // Reported below; a page that closes meanwhile is not a second, unhandled failure.
    answer.catch(() => {});
    answers.push(answer);
    await sleep(rest);
  }
  await Promise.all(answers);
}

/** One contact of a touch: `id` tells the fingers apart. */
export interface Contact extends Point {
  id?: number;
}

/**
 * Fingers, through CDP `Input.dispatchTouchEvent`: the page gets
 * `pointerType: 'touch'` pointer events, touch events, and the compatibility
 * mouse events Chromium adds after a clean tap, as it would on Android or on
 * a Windows touch screen. It is not iPadOS Safari, sends no `contextmenu` on
 * a long press and starts no HTML5 drag.
 */
export class Finger implements Pointer {
  readonly kind = 'finger';

  constructor(private readonly cdp: CDPSession) {}

  /** The contacts as they are now: an empty list lifts every finger. */
  async touch(type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', contacts: Contact[]): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: contacts.map((contact, index) => ({
        x: contact.x,
        y: contact.y,
        id: contact.id ?? index,
        radiusX: 8,
        radiusY: 8,
        force: 0.5,
      })),
    });
  }

  /** One finger lands and stays. */
  async down(x: number, y: number): Promise<void> {
    await this.touch('touchStart', [{ x, y }]);
  }

  /** The one finger that is down moves. */
  async move(x: number, y: number): Promise<void> {
    await this.touch('touchMove', [{ x, y }]);
  }

  /** Every finger lifts. */
  async up(): Promise<void> {
    await this.touch('touchEnd', []);
  }

  /** The system takes the touch away (a palm, a notification): no click follows. */
  async cancel(): Promise<void> {
    await this.touch('touchCancel', []);
  }

  async tap(x: number, y: number, hold = 60): Promise<void> {
    await atAHandsPace([[() => this.down(x, y), hold], [() => this.up()]]);
  }

  /**
   * A tap whose finger slides before it lifts, as a real one does: `drift`
   * pixels along x and two thirds of that along y, in `moves` moves.
   */
  async driftingTap(x: number, y: number, drift: number, moves = 2): Promise<void> {
    const slide = [...along(x, y, x + drift, y + (drift * 2) / 3, moves)];
    await atAHandsPace([
      [() => this.down(x, y), 30],
      ...slide.map((point): Paced => [() => this.move(point.x, point.y), 30]),
      [() => this.up()],
    ]);
  }

  async doubleTap(x: number, y: number, gap = 120): Promise<void> {
    await atAHandsPace([
      [() => this.down(x, y), 40], [() => this.up(), gap],
      [() => this.down(x, y), 40], [() => this.up()],
    ]);
  }

  /** A finger that rests. The emulation sends no `contextmenu` for it, and a late click on release. */
  async longPress(x: number, y: number, ms = 900): Promise<void> {
    await this.down(x, y);
    await sleep(ms);
    await this.up();
  }

  async drag(x0: number, y0: number, x1: number, y1: number, pace: DragPace = {}): Promise<void> {
    const { steps = 12, stepMs = 20, hold = 60, release = true } = pace;
    await this.down(x0, y0);
    await sleep(hold);
    for (const point of along(x0, y0, x1, y1, steps)) {
      await this.move(point.x, point.y);
      await sleep(stepMs);
    }
    // A finger that lifts while still moving is a fling; this one stops first.
    await sleep(60);
    if (release) {
      await this.up();
    }
  }

  /** Two fingers, each along its own straight path, landing one after the other. */
  async twoFingers(a0: Point, a1: Point, b0: Point, b1: Point, pace: Pick<DragPace, 'steps' | 'stepMs'> = {}): Promise<void> {
    const { steps = 14, stepMs = 20 } = pace;
    await this.touch('touchStart', [{ ...a0, id: 0 }]);
    await sleep(30);
    await this.touch('touchStart', [{ ...a0, id: 0 }, { ...b0, id: 1 }]);
    await sleep(50);
    const a = along(a0.x, a0.y, a1.x, a1.y, steps);
    const b = along(b0.x, b0.y, b1.x, b1.y, steps);
    for (let i = 0; i < steps; i++) {
      await this.touch('touchMove', [{ ...a.next().value, id: 0 }, { ...b.next().value, id: 1 }]);
      await sleep(stepMs);
    }
    await sleep(60);
    await this.touch('touchEnd', [{ ...a1, id: 0 }]);
    await sleep(30);
    await this.touch('touchEnd', []);
  }

  /**
   * A quick tap with two fingers on one row about a centre, `gap` pixels
   * apart: the right one lands `late` ms after the left, both rest `hold` ms
   * and lift together. `drift` slides them that many pixels down meanwhile,
   * as fingertips do.
   */
  async twoFingerTap(cx: number, cy: number, { gap = 90, late = 25, hold = 70, drift = 0 } = {}): Promise<void> {
    const at = (dy: number): Contact[] => [{ x: cx - gap / 2, y: cy + dy, id: 0 }, { x: cx + gap / 2, y: cy + dy, id: 1 }];
    await atAHandsPace([
      [() => this.touch('touchStart', at(0).slice(0, 1)), late],
      [() => this.touch('touchStart', at(0)), hold / 2],
      ...(drift === 0 ? [] : [[() => this.touch('touchMove', at(drift)), 0] satisfies Paced]),
      [async () => {}, hold / 2],
      [() => this.touch('touchEnd', [])],
    ]);
  }

  /** Two fingers on one row about a centre, from `spread0` pixels apart to `spread1`. */
  async pinch(cx: number, cy: number, spread0: number, spread1: number): Promise<void> {
    await this.twoFingers(
      { x: cx - spread0 / 2, y: cy },
      { x: cx - spread1 / 2, y: cy },
      { x: cx + spread0 / 2, y: cy },
      { x: cx + spread1 / 2, y: cy },
    );
  }

  /** Two fingers `gap` pixels apart about a centre, both moving by the same amount. */
  async twoFingerPan(cx: number, cy: number, dx: number, dy: number, gap = 80): Promise<void> {
    await this.twoFingers(
      { x: cx - gap / 2, y: cy },
      { x: cx - gap / 2 + dx, y: cy + dy },
      { x: cx + gap / 2, y: cy },
      { x: cx + gap / 2 + dx, y: cy + dy },
    );
  }
}

/**
 * A pen that reports hover, through CDP `Input.dispatchMouseEvent` typed
 * `pen`: the page gets `pointerType: 'pen'` pointer events with a full
 * compatibility mouse stream, hover included, as Chromium gives an S Pen or
 * a Surface Pen. A pen that does not hover (Apple Pencil on older iPads) is
 * not this: it is expected to behave like a finger, and nothing here
 * emulates it.
 */
export class Pen implements Pointer {
  readonly kind = 'pen';

  constructor(private readonly cdp: CDPSession) {}

  private async send(
    type: 'mouseMoved' | 'mousePressed' | 'mouseReleased',
    x: number,
    y: number,
    state: { button?: 'none' | 'left' | 'right'; buttons?: number; clickCount?: number } = {},
  ): Promise<void> {
    const hovering = type === 'mouseMoved' && !state.buttons;
    await this.cdp.send('Input.dispatchMouseEvent', {
      type,
      x,
      y,
      pointerType: 'pen',
      button: state.button ?? (hovering ? 'none' : 'left'),
      buttons: state.buttons ?? (type === 'mousePressed' ? 1 : 0),
      clickCount: state.clickCount ?? (type === 'mouseMoved' ? 0 : 1),
      force: hovering ? 0 : 0.5,
    });
  }

  /** The tip above the screen: `pointermove` with no buttons, which a finger never sends. */
  async hover(x: number, y: number): Promise<void> {
    await this.send('mouseMoved', x, y);
  }

  /** The tip gliding above the screen along a straight path. */
  async hoverPath(x0: number, y0: number, x1: number, y1: number, steps = 8, stepMs = 25): Promise<void> {
    await this.hover(x0, y0);
    for (const point of along(x0, y0, x1, y1, steps)) {
      await sleep(stepMs);
      await this.hover(point.x, point.y);
    }
  }

  /** The tip touches the screen and stays. */
  async down(x: number, y: number): Promise<void> {
    await this.send('mousePressed', x, y);
  }

  /** The tip moves while it touches. */
  async move(x: number, y: number): Promise<void> {
    await this.send('mouseMoved', x, y, { button: 'left', buttons: 1 });
  }

  async up(x: number, y: number): Promise<void> {
    await this.send('mouseReleased', x, y);
  }

  /** The tip approaches, then touches: a real pen is seen hovering before it lands. */
  async tap(x: number, y: number, hold = 50): Promise<void> {
    await this.hover(x, y);
    await sleep(40);
    await atAHandsPace([[() => this.down(x, y), hold], [() => this.up(x, y)]]);
  }

  async doubleTap(x: number, y: number): Promise<void> {
    await this.hover(x, y);
    await sleep(40);
    await atAHandsPace([
      [() => this.down(x, y), 50], [() => this.up(x, y), 100],
      [() => this.send('mousePressed', x, y, { clickCount: 2 }), 50],
      [() => this.send('mouseReleased', x, y, { clickCount: 2 })],
    ]);
  }

  async longPress(x: number, y: number, ms = 900): Promise<void> {
    await this.hover(x, y);
    await this.down(x, y);
    await sleep(ms);
    await this.up(x, y);
  }

  async drag(x0: number, y0: number, x1: number, y1: number, pace: DragPace = {}): Promise<void> {
    const { steps = 12, stepMs = 20, hold = 60, release = true } = pace;
    await this.hover(x0, y0);
    await sleep(40);
    await this.down(x0, y0);
    await sleep(hold);
    for (const point of along(x0, y0, x1, y1, steps)) {
      await this.move(point.x, point.y);
      await sleep(stepMs);
    }
    await sleep(60);
    if (release) {
      await this.up(x1, y1);
    }
  }

  /**
   * A click of the barrel button while the tip hovers: button 2, which
   * Chromium follows with `contextmenu`. Apple Pencil has no such button.
   */
  async barrelClick(x: number, y: number): Promise<void> {
    await this.hover(x, y);
    await sleep(100);
    await this.send('mousePressed', x, y, { button: 'right', buttons: 2 });
    await sleep(60);
    await this.send('mouseReleased', x, y, { button: 'right', buttons: 0 });
  }
}

/** Keys held while a mouse button goes down, as Playwright names them. */
export type Modifier = 'Control' | 'Shift' | 'Alt' | 'Meta';

/** The mouse, through Playwright's own: real input, as the regression baseline. */
export class Mouse implements Pointer {
  readonly kind = 'mouse';

  constructor(private readonly page: Page) {}

  /** The cursor moves with no button down: what the hover highlight and every sketch preview follow. */
  async move(x: number, y: number): Promise<void> {
    await this.page.mouse.move(x, y);
  }

  /** A click: the cursor arrives first, as it does in a hand, so that hover handlers have run. */
  async click(x: number, y: number, how: { button?: 'left' | 'right' | 'middle'; modifiers?: Modifier[] } = {}): Promise<void> {
    const { button = 'left', modifiers = [] } = how;
    await this.page.mouse.move(x, y);
    await sleep(60);
    for (const key of modifiers) {
      await this.page.keyboard.down(key);
    }
    await this.page.mouse.down({ button });
    await sleep(40);
    await this.page.mouse.up({ button });
    for (const key of modifiers) {
      await this.page.keyboard.up(key);
    }
  }

  async tap(x: number, y: number): Promise<void> {
    await this.click(x, y);
  }

  async doubleTap(x: number, y: number): Promise<void> {
    await this.page.mouse.move(x, y);
    await sleep(60);
    await this.page.mouse.dblclick(x, y, { delay: 40 });
  }

  async drag(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    pace: DragPace & { button?: 'left' | 'right' | 'middle'; modifiers?: Modifier[] } = {},
  ): Promise<void> {
    const { steps = 12, stepMs = 20, hold = 60, release = true, button = 'left', modifiers = [] } = pace;
    await this.page.mouse.move(x0, y0);
    await sleep(60);
    for (const key of modifiers) {
      await this.page.keyboard.down(key);
    }
    await this.page.mouse.down({ button });
    await sleep(hold);
    for (const point of along(x0, y0, x1, y1, steps)) {
      await this.page.mouse.move(point.x, point.y);
      await sleep(stepMs);
    }
    await sleep(60);
    if (release) {
      await this.page.mouse.up({ button });
    }
    for (const key of modifiers) {
      await this.page.keyboard.up(key);
    }
  }

  /** The wheel turned `notches` times over a spot; a positive `deltaY` is a turn toward the hand. */
  async wheel(x: number, y: number, deltaY: number, notches = 1): Promise<void> {
    await this.page.mouse.move(x, y);
    for (let i = 0; i < notches; i++) {
      await this.page.mouse.wheel(0, deltaY);
      await sleep(120);
    }
  }
}
