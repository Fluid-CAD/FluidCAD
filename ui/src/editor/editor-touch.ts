import { lastPointerKind } from '../input/pointer-kind';
import { currentDensity } from '../ui/density';

/**
 * What the code editor does differently under touch (the touch and pen
 * plan, decision 5).
 *
 * The editor is Monaco, which does not support touch devices: a finger
 * places the caret and scrolls, and cannot select. It is left as it is. What
 * changes is how it arrives, so that a tablet user who never asked for it
 * never meets it, and one who did is not ambushed by the keyboard:
 *
 * - the pane does not open by itself at startup, whatever the "open at
 *   startup" preference says ({@link opensOnArrival});
 * - opening it does not put the focus in the code, so the on-screen keyboard
 *   stays down until the code itself is tapped (`EditorPane.setOpen`, and
 *   `EditorSurface.gotoSource`);
 * - the pane says once, in a note that can be dismissed for good, that code
 *   is best edited with a hardware keyboard (`EditorPane`).
 *
 * "Under touch" is the pointer in use being a finger or a pen, or the
 * comfortable density (ui/density.ts), which is what a device with a touch
 * screen gets. Under a mouse at the compact density nothing here applies and
 * the editor is exactly what it was.
 *
 * Kept apart from the editor proper, and free of Monaco: the page reads this
 * before the editor has been fetched.
 */

/** Whether the editor is being used on a touch screen: see the module comment. */
export function editorUnderTouch(): boolean {
  return lastPointerKind() !== 'mouse' || currentDensity() === 'comfortable';
}

let asked = false;

/**
 * The user pressed for the code pane (the panel rail's Code button). Noted
 * here because the press can come before the editor has loaded: the page
 * then asks for the pane to be open on arrival, the same way it does for the
 * "open at startup" preference, and under touch only the first of the two
 * is honoured.
 */
export function noteEditorAsked(): void {
  asked = true;
}

/**
 * Whether the pane opens as the editor arrives. `initialOpen` is what the
 * page asked for: the user's own press, or the "open at startup" preference.
 * A mouse gets it as asked. Under touch the pane opens only for a press:
 * `askedFor` when the page says which it was, else whether the rail's Code
 * button was pressed ({@link noteEditorAsked}).
 */
export function opensOnArrival(initialOpen: boolean | undefined, askedFor?: boolean): boolean {
  if (initialOpen !== true) {
    return false;
  }
  if (!editorUnderTouch()) {
    return true;
  }
  return askedFor ?? asked;
}

/** Where the note's dismissal is kept: for good, on this device. */
const NOTE_DISMISSED_KEY = 'fluidcad-editor-touch-note';

/** Whether the pane still owes its note about a hardware keyboard: under touch, until it is dismissed. */
export function keyboardNoteDue(): boolean {
  if (!editorUnderTouch()) {
    return false;
  }
  try {
    return window.localStorage.getItem(NOTE_DISMISSED_KEY) !== '1';
  } catch {
    // Storage refused (a private window): the note shows, and its dismissal
    // lasts as long as the page.
    return true;
  }
}

/** The note was dismissed: it does not come back. */
export function dismissKeyboardNote(): void {
  try {
    window.localStorage.setItem(NOTE_DISMISSED_KEY, '1');
  } catch {
    // Nothing is kept; the pane remembers for the length of the page.
  }
}

/** Forget the press and nothing else; for the tests. */
export function resetEditorTouch(): void {
  asked = false;
}
