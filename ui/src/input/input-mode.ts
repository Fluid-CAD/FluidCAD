/**
 * Who does what on the 3D canvas when a pen and fingers share it.
 *
 * Every pen-first CAD tool divides the work the same way: the pen acts on
 * geometry, the fingers move the view. That is "pen mode" here. It switches
 * on at the first pen contact — the moment the app learns a pen is in the
 * hand — and stays on until the user switches it off with the button the
 * viewport shows for it from then on; nothing is guessed after that, and a
 * pen touching again does not switch it back on behind the user's back.
 *
 * While pen mode is on:
 * - the pen selects with a tap, drags what it presses (a handle, a part) and
 *   turns the view with a drag that nothing claimed;
 * - a finger on the canvas only navigates: one finger turns the view (slides
 *   it in a locked sketch), two slide and pinch. Its tap selects nothing,
 *   which also keeps the palm of the writing hand out of the selection.
 *
 * With pen mode off a finger does everything, as it does where no pen has
 * ever been seen. A mouse is never affected by the mode.
 *
 * The user's switch is a preference with three values ({@link
 * PenModePreference}). `auto`, where they have never touched the switch, is
 * the behaviour above: on from the first pen contact of the session. `on`
 * and `off` are what they said, and stand across sessions: saved with the
 * other preferences (`penMode`, by the app, see main.ts) and kept here for
 * the next page of this origin, which has to know before the saved
 * preferences arrive (and where no server holds any).
 *
 * The hand that holds the pen also rests on the glass. What the mode does
 * about it is decided here and applied by the camera gate (camera-gate.ts),
 * the one place a finger's press on the canvas goes while the mode is on:
 * - this module knows where the pen is — in contact, in range above the
 *   glass, just gone ({@link onPenArrive}, {@link penJustLeft});
 * - and what a contact too wide for a fingertip looks like
 *   ({@link looksLikePalm}).
 * None of it applies while the mode is off, and none of it to a mouse.
 *
 * Dependency-free: state, the listeners that feed it, and its subscribers.
 */

type Listener = () => void;

/** The user's choice for pen mode: none yet (`auto`), or said outright. */
export type PenModePreference = 'auto' | 'on' | 'off';

/** Any value as a preference; `auto` for whatever is not one. */
export function parsePenModePreference(value: unknown): PenModePreference {
  return value === 'on' || value === 'off' ? value : 'auto';
}

/**
 * How long after a pen lifts or leaves range a finger landing alone on the
 * canvas is still taken for the hand that held it, ms. The palm often lifts
 * and lands again as the pen lifts; a finger that means to turn the view
 * comes later, or comes again.
 */
export const PALM_GUARD_AFTER_PEN_MS = 400;

/**
 * A touch contact at least this large across, CSS px, is not a fingertip.
 * A fingertip's patch is 8 to 12 mm, 40 to 75 px on a tablet's 0.16 to
 * 0.19 mm pixel, and a thumb laid flat reaches about 90; the edge of a
 * resting hand starts well beyond that. Set high on purpose: a contact
 * wrongly taken for a palm is a finger that cannot turn the view, while a
 * palm that passes for a finger is still caught by where the pen is. The
 * sizes platforms report where they measure nothing (1 x 1 by the
 * specification, 23 x 23 from Chromium) are far below it.
 */
export const PALM_CONTACT_MIN_PX = 100;

/** On the `<html>` of a page that is the app, and not a document with a viewer in it (as `ui/density.ts`). */
const APP_ATTR = 'data-fluidcad-app';
/** The user's switch, kept for the next page of this origin: `on` or `off`, absent while it is `auto`. */
const KEPT_KEY = 'fluidcad-pen-mode';

let seen = false;
let on = false;
let choice: PenModePreference = 'auto';
/** The pens in contact right now, by pointer id. */
const down = new Set<number>();
/** The pens in contact or in range above the glass, by pointer id. */
const near = new Set<number>();
/** When a pen last lifted or left range, on `performance.now()`'s clock. */
let goneAt = Number.NEGATIVE_INFINITY;
const listeners = new Set<Listener>();
const arrivalListeners = new Set<Listener>();
const installedOn = new WeakSet<EventTarget>();

function publish(): void {
  for (const fn of [...listeners]) {
    fn();
  }
}

function announceArrival(): void {
  for (const fn of [...arrivalListeners]) {
    fn();
  }
}

function notePress(e: Event): void {
  const press = e as PointerEvent;
  if (press.pointerType !== 'pen') {
    return;
  }
  down.add(press.pointerId);
  near.add(press.pointerId);
  if (!seen) {
    // The first pen contact of the session: the one moment the mode is set
    // without being asked — unless the user has said which way they want it.
    seen = true;
    if (choice === 'auto') {
      on = true;
    }
    publish();
  }
  // After the mode is settled: whoever hears of the arrival acts by it.
  announceArrival();
}

/** A pen above the glass: the first move of one that was not there is its arrival. */
function noteMove(e: Event): void {
  const move = e as PointerEvent;
  if (move.pointerType !== 'pen' || near.has(move.pointerId)) {
    return;
  }
  near.add(move.pointerId);
  if (move.buttons === 0) {
    announceArrival();
  }
}

function noteRelease(e: Event): void {
  const release = e as PointerEvent;
  if (release.pointerType !== 'pen') {
    return;
  }
  down.delete(release.pointerId);
  goneAt = performance.now();
  if (release.type === 'pointercancel') {
    // A cancel is also how a pen that left range mid-stroke is reported.
    near.delete(release.pointerId);
  }
}

/**
 * A pen leaving range: the `pointerout` that goes nowhere (to no other
 * element). One that reports no hover sends it after every lift.
 */
function noteLeave(e: Event): void {
  const leave = e as PointerEvent;
  if (leave.pointerType !== 'pen' || leave.relatedTarget !== null || !near.has(leave.pointerId)) {
    return;
  }
  near.delete(leave.pointerId);
  down.delete(leave.pointerId);
  goneAt = performance.now();
}

/**
 * Start listening on `target` (the window). Idempotent. Capture phase: the
 * mode is already the pen's when any handler of the pen's first press runs.
 */
export function installInputMode(target: EventTarget | undefined = globalWindow()): () => void {
  if (!target || installedOn.has(target)) {
    return () => {};
  }
  installedOn.add(target);
  const options = { capture: true, passive: true } as const;
  target.addEventListener('pointerdown', notePress, options);
  target.addEventListener('pointermove', noteMove, options);
  target.addEventListener('pointerup', noteRelease, options);
  target.addEventListener('pointercancel', noteRelease, options);
  target.addEventListener('pointerout', noteLeave, options);
  return () => {
    installedOn.delete(target);
    target.removeEventListener('pointerdown', notePress, options);
    target.removeEventListener('pointermove', noteMove, options);
    target.removeEventListener('pointerup', noteRelease, options);
    target.removeEventListener('pointercancel', noteRelease, options);
    target.removeEventListener('pointerout', noteLeave, options);
  };
}

function globalWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window;
}

/**
 * Whether the mode has a button: a pen has touched the screen this session,
 * or the mode is on because the user left it on. A mode that keeps fingers
 * from selecting has to be seen, and reversible, from the first moment it
 * applies.
 */
export function penSeen(): boolean {
  installInputMode();
  return seen || on;
}

/** Whether pen mode is on: the pen acts, fingers navigate. */
export function penModeOn(): boolean {
  installInputMode();
  return on;
}

/**
 * The user's switch. Stands until they flip it again, on the pages after
 * this one too: it is kept for the next page of this origin, and saving it
 * with the other preferences (`penMode`) is for whoever subscribes
 * ({@link onInputModeChange}, {@link penModePreference}).
 */
export function setPenMode(next: boolean): void {
  setPenModePreference(next ? 'on' : 'off');
}

/** The user's choice: `auto` until they have touched the switch. */
export function penModePreference(): PenModePreference {
  installInputMode();
  return choice;
}

/**
 * Take `preference` as the user's choice and apply it: `on` and `off` as
 * said, `auto` by whether a pen has been seen this session.
 */
export function setPenModePreference(preference: PenModePreference): void {
  installInputMode();
  const next = preference === 'auto' ? seen : preference === 'on';
  // Subscribers hear of the mode changing, as they always have; a choice
  // that leaves it as it is (On said while it was on by itself) moves nothing.
  const changed = on !== next;
  choice = preference;
  on = next;
  keep(preference);
  if (changed) {
    publish();
  }
}

/**
 * Begin as a page that has just loaded does: from the choice the last page
 * of this origin kept, on the app's own pages. (A viewer embedded in someone
 * else's page keeps nothing in their storage: there the choice lasts for the
 * session.) Called as this module loads; exported for the tests.
 */
export function resumeKeptPenMode(): void {
  const kept = parsePenModePreference(readKept());
  if (kept === 'auto' || choice !== 'auto') {
    return;
  }
  choice = kept;
  const next = kept === 'on';
  if (on !== next) {
    on = next;
    publish();
  }
}

function keepsChoice(): boolean {
  return typeof document !== 'undefined' && document.documentElement.hasAttribute(APP_ATTR);
}

function readKept(): string | null {
  if (!keepsChoice()) {
    return null;
  }
  try {
    return window.localStorage.getItem(KEPT_KEY);
  } catch {
    // Storage refused (a private window, a sandboxed frame): as if never set.
    return null;
  }
}

function keep(preference: PenModePreference): void {
  if (!keepsChoice()) {
    return;
  }
  try {
    if (preference === 'auto') {
      window.localStorage.removeItem(KEPT_KEY);
    } else {
      window.localStorage.setItem(KEPT_KEY, preference);
    }
  } catch {
    // Nothing is kept: the next page begins from the saved preferences alone.
  }
}

/**
 * Whether a finger on the canvas moves the view and does nothing else — no
 * pick, no menu, no grab of a handle or a part.
 */
export function fingersOnlyNavigate(): boolean {
  return penModeOn();
}

/**
 * Whether a pen is in contact with the screen right now. A finger landing
 * meanwhile is, as far as anyone can tell, the hand that holds the pen.
 */
export function penIsDown(): boolean {
  installInputMode();
  return down.size > 0;
}

/**
 * Whether a pen lifted or left range less than {@link
 * PALM_GUARD_AFTER_PEN_MS} ago, and none has come back into contact since.
 * A finger landing alone meanwhile is most likely the hand that held it.
 */
export function penJustLeft(now: number = performance.now()): boolean {
  installInputMode();
  return down.size === 0 && now - goneAt < PALM_GUARD_AFTER_PEN_MS;
}

/**
 * Whether a touch contact is too wide to be a fingertip ({@link
 * PALM_CONTACT_MIN_PX}), going by the size the platform reports for it.
 * Where it reports none (the 1 x 1 the specification asks for then), or
 * for anything that is not a touch, this says no.
 */
export function looksLikePalm(e: Pick<PointerEvent, 'pointerType' | 'width' | 'height'>): boolean {
  if (e.pointerType !== 'touch') {
    return false;
  }
  const across = Math.max(e.width || 0, e.height || 0);
  return across >= PALM_CONTACT_MIN_PX;
}

/**
 * Called when a pen arrives: comes into range above the glass (its first
 * hover move — a pen already there and moving on is not arriving), or
 * touches down. Called in the capture phase of that event on the window,
 * so before anything on the page handles the pen's press. Returns the
 * unsubscribe.
 */
export function onPenArrive(fn: Listener): () => void {
  installInputMode();
  arrivalListeners.add(fn);
  return () => {
    arrivalListeners.delete(fn);
  };
}

/** Called when a pen is first seen and whenever pen mode is switched. Returns the unsubscribe. */
export function onInputModeChange(fn: Listener): () => void {
  installInputMode();
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * Forget the pen: none seen, no choice made or kept, mode off, none down or
 * near. For tests: the suite shares one window and one copy of this module.
 */
export function resetInputMode(): void {
  const changed = seen || on;
  seen = false;
  on = false;
  choice = 'auto';
  keep('auto');
  down.clear();
  near.clear();
  goneAt = Number.NEGATIVE_INFINITY;
  if (changed) {
    publish();
  }
}

// Where a window exists from the start (the app, the embeds), the very first
// pen contact is already seen, and the page begins on the choice the last
// one kept.
installInputMode();
resumeKeptPenMode();
