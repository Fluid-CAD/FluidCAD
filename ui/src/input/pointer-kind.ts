/**
 * Which kind of pointer the user is working with — a mouse, a finger or a pen
 * — and the tolerances that follow from it.
 *
 * The kind is read from `pointerType`, event by event, never from a media
 * query or `maxTouchPoints`: those describe the device's PRIMARY pointer (an
 * iPad reports a coarse one with a Pencil in hand, a 2-in-1 flips as its
 * keyboard attaches), while one session mixes all three.
 *
 * It has to be remembered, not just read. The 3D view and the sketcher read
 * pointer events themselves (`viewer-gestures.ts`, `tool-pointer-input.ts`,
 * the drags through `drag-session.ts`): nothing on the canvas listens to the
 * `mousedown` / `mouseup` / `mousemove` a browser makes up after a finger's
 * or a pen's tap any more. But not everything that has to know the kind is
 * handed a pointer event:
 * - a `dblclick` (the canvas's, for a mouse's double click) and, outside
 *   Chromium, a `click` and a `contextmenu` are plain MouseEvents with no
 *   `pointerType`. What says who pressed is the `pointerdown` before them;
 * - the chrome still has listeners of compatibility mouse events — the
 *   dialogs' backdrops, the value editors' fields and buttons — and what
 *   they open asks which pointer is in use;
 * - so does whatever is done a moment after the event that asked for it,
 *   with no event in hand: a pick, a menu or a value editor placing itself,
 *   the answer to a long press ({@link notePointerKindInUse}).
 *
 * Dependency-free on purpose — every input seam (viewer picks, camera, sketch
 * tools, drags, menus) reads its slop, radius and timing from here.
 */

export type PointerKind = 'mouse' | 'touch' | 'pen';

type Listener = (kind: PointerKind) => void;

// A mouse until an event says otherwise: its values are the ones the app has
// always had.
let last: PointerKind = 'mouse';
const listeners = new Set<Listener>();
const installedOn = new WeakSet<EventTarget>();

function known(type: unknown): PointerKind | null {
  return type === 'mouse' || type === 'touch' || type === 'pen' ? type : null;
}

function note(e: Event): void {
  // An untyped pointer event (a synthetic one, a device the browser could
  // not classify) counts as a mouse.
  const kind = known((e as PointerEvent).pointerType) ?? 'mouse';
  if (kind === last) {
    return;
  }
  last = kind;
  for (const fn of [...listeners]) {
    fn(kind);
  }
}

/**
 * Start tracking on `target` (the window). Idempotent. Capture phase, so the
 * kind is already current when any handler of the same event — or of the
 * compatibility mouse events that follow it — runs, whatever stops
 * propagation further down.
 *
 * `pointerdown` is what names a finger: it has no events before contact.
 * `pointermove` names the pointers that hover — a pen above the glass and a
 * mouse — before their first press, so a hover pick already uses the radius
 * the click will, and a mouse picked up after a tap is a mouse again without
 * a click. (A tap's compatibility `mousemove` is a MouseEvent, not a pointer
 * event: it cannot pass for a mouse here.) `pointerup` settles a release made
 * while another pointer was moving: the mouse events of a tap follow it
 * directly.
 */
export function installPointerKindTracker(target: EventTarget | undefined = globalWindow()): () => void {
  if (!target || installedOn.has(target)) {
    return () => {};
  }
  installedOn.add(target);
  const options = { capture: true, passive: true } as const;
  target.addEventListener('pointerdown', note, options);
  target.addEventListener('pointermove', note, options);
  target.addEventListener('pointerup', note, options);
  return () => {
    installedOn.delete(target);
    target.removeEventListener('pointerdown', note, options);
    target.removeEventListener('pointermove', note, options);
    target.removeEventListener('pointerup', note, options);
  };
}

function globalWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

/** The kind of the pointer that last pressed, released or hovered. */
export function lastPointerKind(): PointerKind {
  // A module first loaded where no window existed installs late.
  installPointerKindTracker();
  return last;
}

/**
 * Say that a pointer of `kind` is the one acting now, for something done a
 * moment after its last event: a long press answers a press that is 400 ms
 * old, and whatever it calls — a pick, a menu that places itself by the
 * pointer in use — must find the pressing finger in use, whatever else has
 * moved on the page meanwhile.
 */
export function notePointerKindInUse(kind: PointerKind): void {
  if (kind === last) {
    return;
  }
  last = kind;
  for (const fn of [...listeners]) {
    fn(kind);
  }
}

/** Called whenever the kind in use changes. Returns the unsubscribe. */
export function onPointerKindChange(fn: Listener): () => void {
  installPointerKindTracker();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * The kind behind `e`: its own `pointerType` when it carries one (pointer
 * events, and in Chromium `click` and `contextmenu`), else the kind of the
 * pointer event before it — which is what a compatibility `mousedown`,
 * `mouseup` or `dblclick` comes from.
 */
export function pointerKindOf(e: object | null | undefined): PointerKind {
  return known((e as { pointerType?: unknown } | null | undefined)?.pointerType) ?? lastPointerKind();
}

// ---------------------------------------------------------------------------
// Tolerances
// ---------------------------------------------------------------------------

/**
 * What one kind of pointer is allowed. The mouse's values are the ones the
 * app had before fingers and pens were told apart; the others start from
 * Android's defaults (ViewConfiguration: 8 dp touch slop, 400 ms long press,
 * 300 ms double tap), CSS pixels being its dp.
 */
export interface PointerTolerances {
  /** A press that travels no further than this, CSS px, is a tap, not a drag. */
  tapSlopPx: number;
  /**
   * A press on something that is grabbed to be moved — a part, a gizmo
   * handle — is a drag once it has travelled this far, CSS px. A mouse holds
   * still and the press was aimed: half its tap slop, reached, not exceeded
   * (see {@link exceedsGrabSlop}). A finger and a pen get their whole tap
   * slop: neither holds still through a tap.
   */
  grabSlopPx: number;
  /**
   * Factor on a pick radius stated for the mouse (the `pickRadiusPx`
   * preference, a handle's grab radius). Modest on purpose: a pick radius
   * also decides what the tap does NOT reach — a vertex inside its radius
   * outranks the edge it ends, an edge inside its band the face beside it.
   */
  pickRadiusScale: number;
  /**
   * How far from the centre of a model edge's drawn line a 3D pick still
   * takes the edge, CSS px (the test is "nearer than": 4.5 takes a pick 4 px
   * off and refuses one 5 px off). Its own figure, not the scale above: the
   * mouse's band is much tighter than its other radii, and scaling it to
   * what a finger needs would triple them.
   */
  edgePickRadiusPx: number;
  /** A still press this long, ms, asks for the context menu. */
  longPressMs: number;
  /** Two taps within this many ms are a double tap. */
  doubleTapMs: number;
  /**
   * How far apart, CSS px, the two taps of a double tap may land. A second
   * tap aims at the first, but a finger's second landing is as loose as its
   * first; a mouse's double click is the browser's own `dblclick`, and this
   * figure is nominal for it.
   */
  doubleTapSlopPx: number;
}

const TOLERANCES: Record<PointerKind, PointerTolerances> = {
  // 8 px is the viewer's `dx² + dy² > 64` test; 4.5 px is what its fat-line
  // threshold of 8 comes to on a 1 px edge; 4 px is the grab both drags
  // had. A mouse has a right button and the browser's own `dblclick`: its
  // two timings and its double-tap slop are nominal, nothing reads them for
  // it.
  mouse: {
    tapSlopPx: 8, grabSlopPx: 4, pickRadiusScale: 1, edgePickRadiusPx: 4.5,
    longPressMs: 400, doubleTapMs: 500, doubleTapSlopPx: 8,
  },
  // A pen tip is fine but lands without a cursor wherever the hardware does
  // not report hover, and parallax puts it a few pixels off.
  pen: {
    tapSlopPx: 8, grabSlopPx: 8, pickRadiusScale: 1.25, edgePickRadiusPx: 8.5,
    longPressMs: 400, doubleTapMs: 300, doubleTapSlopPx: 16,
  },
  // A fingertip covers its target.
  touch: {
    tapSlopPx: 8, grabSlopPx: 8, pickRadiusScale: 1.5, edgePickRadiusPx: 12.5,
    longPressMs: 400, doubleTapMs: 300, doubleTapSlopPx: 24,
  },
};

/** Every tolerance of `kind` (the pointer in use when omitted). */
export function tolerancesFor(kind: PointerKind = lastPointerKind()): Readonly<PointerTolerances> {
  return TOLERANCES[kind];
}

export function tapSlopPx(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].tapSlopPx;
}

/** Whether a press that moved by (`dx`, `dy`) CSS px left the tap slop — a drag, not a tap. */
export function exceedsTapSlop(dx: number, dy: number, kind: PointerKind = lastPointerKind()): boolean {
  const slop = TOLERANCES[kind].tapSlopPx;
  return dx * dx + dy * dy > slop * slop;
}

export function grabSlopPx(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].grabSlopPx;
}

/**
 * Whether a press on something that is grabbed to be moved — a part, a gizmo
 * handle — has travelled far enough (`dx`, `dy`, CSS px) to be a drag.
 *
 * A mouse keeps its 4 px, reached, not exceeded: the test both drags had. A
 * finger and a pen get their whole tap slop, by the test every tap is judged
 * by: neither holds still through a tap, and a tap on an arrow that drifts
 * 5 px must open the arrow's value, not move the part by 5 px.
 */
export function exceedsGrabSlop(dx: number, dy: number, kind: PointerKind = lastPointerKind()): boolean {
  return kind === 'mouse'
    ? Math.hypot(dx, dy) >= TOLERANCES.mouse.grabSlopPx
    : exceedsTapSlop(dx, dy, kind);
}

export function pickRadiusScale(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].pickRadiusScale;
}

/** `mousePx`, a pick radius stated for the mouse, as `kind` gets it. */
export function scaledPickRadiusPx(mousePx: number, kind: PointerKind = lastPointerKind()): number {
  return mousePx * TOLERANCES[kind].pickRadiusScale;
}

export function edgePickRadiusPx(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].edgePickRadiusPx;
}

export function longPressMs(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].longPressMs;
}

export function doubleTapMs(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].doubleTapMs;
}

export function doubleTapSlopPx(kind: PointerKind = lastPointerKind()): number {
  return TOLERANCES[kind].doubleTapSlopPx;
}

/**
 * How long after a long press's lift a `contextmenu` from the browser still
 * belongs to it, ms. Windows sends it only then. One figure for everything
 * that times a long press itself (the 3D view's recogniser, the panel rows'
 * and the file tabs'): a `contextmenu` inside it is the answer the press
 * already has, not a second one.
 */
export const NATIVE_MENU_GRACE_MS = 700;

/**
 * The bit a pointer event's `buttons` has for the button its `button` names:
 * `button` 0, 1, 2 are the first, the middle and the second button, and
 * `buttons` has them as bits 1, 4 and 2.
 */
export function buttonBit(button: number): number {
  return button === 0 ? 1 : button === 1 ? 4 : button === 2 ? 2 : 1 << button;
}

/**
 * Whether a plain tap of `kind` adds to the selection (and takes a selected
 * entity back out) instead of replacing it. A finger and a pen have no Ctrl
 * key to hold; a tap on empty space is what clears.
 */
export function tapTogglesSelection(kind: PointerKind = lastPointerKind()): boolean {
  return kind !== 'mouse';
}

// Where a window exists from the start (the app, the embeds), the very first
// press is already seen.
installPointerKindTracker();
