/**
 * What a pointer on the sketch canvas means to an armed drawing tool: where
 * it is, and where it clicked — read from pointer events, for a mouse, a pen
 * and a finger alike.
 *
 * Every drawing tool used to read these itself, from the mouse events a
 * browser derives from pointers: a rubber band from `mousemove`, a point from
 * a `mouseup` no further than 8 px from its `mousedown`. A finger gets those
 * events only as one burst after a tap, none while it is down: its rubber
 * band, its snap marker and its size readout all appeared and were committed
 * inside the same tap, unseen, and its drag never reached the tool at all —
 * the camera took it.
 *
 * One recogniser now turns the pointer stream into the two things the tools
 * consume ({@link ToolPointerSink}): a hover and a click.
 *
 * - A pointer that hovers — a mouse, a pen seen above the glass — keeps the
 *   model it has always had, event for event: every move is a hover, and a
 *   release within the tap slop of the press is a click. Click, move, click.
 * - A pointer that does not hover — a finger, a pen that has never been seen
 *   above the glass — is a hover for as long as it is down, and a click
 *   where it lifts. So the rubber band, the snap marker, the guides and the
 *   size readout live under the finger, and what the lift will commit is on
 *   screen before it does. "Press, slide to refine, lift to place", for every
 *   point of every tool.
 * - A press of such a pointer that leaves its tap slop while the tool waits
 *   for the first point of a shape is press-drag-release: the first point
 *   goes where the press landed, the second where the pointer lifts. A tap
 *   places one point, as a click does. Both come out of the one path above.
 * - The one exception is asked for by the user ({@link
 *   ToolPointerSink.liftOnlyPoints}): with the size kept open for typing, a
 *   lift over a size readout places nothing, and the readout is answered by
 *   its own buttons — the moment a mouse has between its move and its click.
 *
 * Whose press it is: an armed drawing tool takes a finger's press from the
 * camera. The press is claimed on the canvas in the capture phase
 * ({@link ClaimedPress}), so the camera's gate never learns the finger is
 * down. A second finger takes the stroke away with nothing placed and both
 * fingers go to the camera: two fingers always slide and pinch. A finger's
 * press that is the camera's from the start (pen mode) is never claimed.
 *
 * No scene and no snapping in here: events in, hovers and clicks out.
 */

import { isSecondaryTouch } from '../../input/drag-session';
import { kindLandsBlind } from '../../input/blind-pointer';
import { pointerCanHover } from '../../input/pointer-hover';
import { buttonBit, exceedsTapSlop, pointerKindOf, type PointerKind } from '../../input/pointer-kind';
import { ClaimedPress } from '../drag-move-handler/claimed-press';

/** Where a pointer of `kind` is on the canvas, client px, and the modifiers held with it. */
export interface ToolPointer {
  clientX: number;
  clientY: number;
  kind: PointerKind;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** A click: a mouse's press and release on one spot, a tap, or the lift of a finger that slid. */
export interface ToolClick extends ToolPointer {
  /**
   * The click is the lift of a press-drag-release: the same stroke placed
   * the shape's first point where it pressed. A tool whose click normally
   * sets one size of several takes the whole shape from such a click — a
   * rectangle dragged corner to corner is finished at the lift.
   */
  dragged: boolean;
}

export interface ToolPointerSink {
  /**
   * Whether a finger's drag draws. False for a tool that only takes taps (the
   * text tool's anchor): its drags stay the camera's.
   */
  readonly takesStrokes: boolean;
  /** A button of a pointer that hovers went down: what `mousedown` told the tools. */
  press(at: ToolPointer): void;
  /** The pointer is at `at`: what `mousemove` told the tools. */
  hover(at: ToolPointer): void;
  /** A click at `at`: what a `mouseup` within 8 px of its `mousedown` told the tools. */
  click(click: ToolClick): void;
  /**
   * Whether a press that has just become a drag places a point where it
   * landed: the tool is waiting for the first point of a shape.
   */
  dragStartsShape(): boolean;
  /**
   * Whether the lift of a finger, at the spot just hovered, is to place
   * nothing: the tool is showing a size the user asked to keep open for
   * typing. The finger then only pointed, as a mouse that moves and has not
   * clicked yet, and the size readout's own buttons place the shape.
   */
  liftOnlyPoints(): boolean;
  /**
   * A finger's stroke was taken away before it lifted — a second finger made
   * the gesture the camera's, or the browser cancelled the pointer. Nothing
   * is placed for it; `beganShape` says the stroke had placed a first point,
   * which goes too.
   */
  strokeAbandoned(beganShape: boolean): void;
}

/**
 * The one choice in here that is a matter of taste, and the product owner's
 * to make: what the DRAG of a pen that hovers does in an armed drawing tool.
 *
 * `false` (as shipped): such a pen is a mouse in every respect. It draws by
 * tap, move, tap, with the rubber band following it above the glass, and
 * its drag is the camera's: it slides the sketch.
 *
 * `true`: its press is a stroke, as a finger's and a hoverless pen's is.
 * Press-drag-release draws a shape in one stroke, a press that slides
 * places its point where it lifts, and tap, move, tap still works, the
 * rubber band still following the pen above the glass. Its drag no longer
 * slides the sketch (two fingers do, and its barrel button). This is the
 * row of the plan's table for a pen ("press-drag-release, or tap-tap with
 * hover preview").
 *
 * To flip it, change the `false` on the line below to `true`: nothing else
 * reads it, and both ways are covered by tests/tool-pointer-input.test.ts.
 */
export const toolPointerOptions = {
  hoveringPenDrawsByContact: false,
};

/**
 * Whether a pointer of `kind` draws by contact — its press is a stroke the
 * tool takes, and what it would do is shown while it is down. A finger and
 * a pen that has never been seen above the glass have no events before they
 * touch, so for them there is no other way; a pen that hovers does it by
 * choice ({@link toolPointerOptions}).
 */
export function drawsByContact(kind: PointerKind): boolean {
  return kindLandsBlind(kind) || (kind === 'pen' && toolPointerOptions.hoveringPenDrawsByContact);
}

function pointerOf(e: PointerEvent, kind: PointerKind): ToolPointer {
  return {
    clientX: e.clientX,
    clientY: e.clientY,
    kind,
    ctrlKey: e.ctrlKey,
    metaKey: e.metaKey,
    shiftKey: e.shiftKey,
  };
}

/** One finger's (or one hoverless pen's) press that the tool has claimed, until it lifts. */
interface Stroke {
  press: ClaimedPress | null;
  /** Where it landed. */
  at: ToolPointer;
  /** It became a drag while the tool waited for a first point, and placed that point at `at`. */
  beganShape: boolean;
}

export class ToolPointerInput {
  /**
   * Where the last button of a hovering pointer went down. Never cleared: a
   * release is measured against the last press the canvas saw, as the
   * `mouseup` test measured it against the last `mousedown`.
   */
  private downX = 0;
  private downY = 0;
  /** The buttons a hovering pointer last reported, to tell a button going down from one staying down. */
  private buttonsDown = 0;
  private stroke: Stroke | null = null;
  /** A contact press a tap-only tool is waiting to see lift. */
  private tap: { pointerId: number; x: number; y: number } | null = null;

  constructor(
    private readonly canvas: HTMLElement,
    private readonly sink: ToolPointerSink,
  ) {}

  attach(): void {
    // Capture phase: a stroke is claimed before the camera's gate, which
    // listens in the bubble phase, can hold the press for itself.
    this.canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
  }

  detach(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown, { capture: true });
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    // A tool put away under a finger: the finger places nothing when it lifts.
    const stroke = this.stroke;
    this.stroke = null;
    this.tap = null;
    stroke?.press?.release();
  }

  // -------------------------------------------------------------------------
  // Press
  // -------------------------------------------------------------------------

  private onPointerDown = (e: PointerEvent): void => {
    // Not a press to draw with: one handed on to the camera (a finger in pen
    // mode, a finger let go to a pinch), a pointer beside a stroke already in
    // hand (settled there: a second finger takes the stroke to the camera, a
    // palm under the pen gets nothing), or the second finger of a pinch.
    if (ClaimedPress.isSpokenFor(e, this.canvas)) {
      if (isSecondaryTouch(e)) {
        // Two fingers tapping together are no tap of a tool's.
        this.tap = null;
      }
      return;
    }
    const kind = pointerKindOf(e);
    if (!drawsByContact(kind)) {
      this.buttonsDown = e.buttons;
      this.pressed(e, kind);
      return;
    }
    // A pen's barrel button and its eraser draw nothing.
    if (e.button !== 0) {
      return;
    }
    if (this.sink.takesStrokes) {
      this.beginStroke(e, kind);
      return;
    }
    // A tap-only tool: the press shows where the tap would land, and stays
    // the camera's to drag with.
    this.tap = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
    this.sink.hover(pointerOf(e, kind));
  };

  private pressed(e: PointerEvent, kind: PointerKind): void {
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.sink.press(pointerOf(e, kind));
  }

  private beginStroke(e: PointerEvent, kind: PointerKind): void {
    const stroke: Stroke = { press: null, at: pointerOf(e, kind), beganShape: false };
    this.stroke = stroke;
    // Under the finger at once: the snap marker of a first point, the rubber
    // band to a next one.
    this.sink.hover(stroke.at);
    // The tool may have been put away by what the hover did.
    if (this.stroke !== stroke) {
      return;
    }
    stroke.press = ClaimedPress.claim(e, this.canvas, {
      // A mouse never comes here; a finger and a pen go by their tap slop.
      mouseDragPx: Number.POSITIVE_INFINITY,
      onDragStart: (move) => {
        // The press has left its slop while the tool waits for a first
        // point: press-drag-release. The point goes where the finger
        // landed, not where it has slid to by now.
        if (this.sink.dragStartsShape()) {
          stroke.beganShape = true;
          this.sink.click({ ...stroke.at, ...modifiersOf(move), dragged: false });
        }
      },
      onMove: (move) => this.sink.hover(pointerOf(move, kind)),
      onRelease: (up) => {
        if (this.stroke === stroke) {
          this.stroke = null;
        }
        const lift = pointerOf(up, kind);
        // The lift is where the point goes: the hover first, as a tap's
        // `mousemove` came before its `mouseup`, so the click reads the snap
        // and the size of the very spot it lands on.
        this.sink.hover(lift);
        if (!this.sink.liftOnlyPoints()) {
          this.sink.click({ ...lift, dragged: stroke.beganShape });
        }
      },
      onTakenAway: () => {
        if (this.stroke === stroke) {
          this.stroke = null;
        }
        this.sink.strokeAbandoned(stroke.beganShape);
      },
    });
  }

  // -------------------------------------------------------------------------
  // The pointer that hovers
  // -------------------------------------------------------------------------

  private onPointerMove = (e: PointerEvent): void => {
    const kind = pointerKindOf(e);
    // A contact's moves reach the tool through its stroke, or not at all (a
    // finger turning the view is not hovering over the sketch).
    if (drawsByContact(kind)) {
      // Except above the glass: a pen that hovers and draws by contact (see
      // `toolPointerOptions`) still shows where its next point would go.
      if (kind === 'pen' && e.buttons === 0 && pointerCanHover()) {
        this.sink.hover(pointerOf(e, kind));
      }
      return;
    }
    // A button changing while another is held arrives as a move that names
    // it: the press a `mousedown` reported, or the release a `mouseup` did.
    const before = this.buttonsDown;
    this.buttonsDown = e.buttons;
    if (e.button >= 0 && before !== 0) {
      const mask = buttonBit(e.button);
      if ((e.buttons & mask) !== 0 && (before & mask) === 0) {
        this.pressed(e, kind);
        return;
      }
      if ((e.buttons & mask) === 0 && (before & mask) !== 0 && e.buttons !== 0) {
        this.released(e, kind);
        return;
      }
    }
    this.sink.hover(pointerOf(e, kind));
  };

  private onPointerUp = (e: PointerEvent): void => {
    const kind = pointerKindOf(e);
    if (drawsByContact(kind)) {
      // A stroke's lift was heard by its own press. What is left is the tap
      // of a tap-only tool.
      const tap = this.tap;
      if (!tap || tap.pointerId !== e.pointerId) {
        return;
      }
      this.tap = null;
      if (exceedsTapSlop(e.clientX - tap.x, e.clientY - tap.y, kind)) {
        return;
      }
      const lift = pointerOf(e, kind);
      this.sink.hover(lift);
      if (!this.sink.liftOnlyPoints()) {
        this.sink.click({ ...lift, dragged: false });
      }
      return;
    }
    this.buttonsDown = e.buttons;
    this.released(e, kind);
  };

  private released(e: PointerEvent, kind: PointerKind): void {
    // The tools' own test, `dx² + dy² > 64`, by the slop of the pointer's kind.
    if (exceedsTapSlop(e.clientX - this.downX, e.clientY - this.downY, kind)) {
      return;
    }
    this.sink.click({ ...pointerOf(e, kind), dragged: false });
  }

  private onPointerCancel = (e: PointerEvent): void => {
    if (this.tap?.pointerId === e.pointerId) {
      this.tap = null;
    }
  };
}

function modifiersOf(e: PointerEvent): Pick<ToolPointer, 'ctrlKey' | 'metaKey' | 'shiftKey'> {
  return { ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey };
}
