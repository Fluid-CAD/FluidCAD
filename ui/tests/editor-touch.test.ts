// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The code editor under touch: the pane is
 * not opened by itself, opening it does not focus the code (the on-screen
 * keyboard stays down), and it says once that a hardware keyboard is best.
 * With a mouse at the compact density none of it applies.
 */

const editor = {
  focus: vi.fn(),
  layout: vi.fn(),
  updateOptions: vi.fn(),
  onDidDispose: vi.fn(),
};

vi.mock('../src/editor/monaco-setup', () => ({
  setupMonaco: vi.fn(),
  EDITOR_OPTIONS: {},
  monaco: { editor: { create: () => editor } },
}));

import { EditorPane } from '../src/editor/editor-pane';
import {
  dismissKeyboardNote, editorUnderTouch, keyboardNoteDue, noteEditorAsked, opensOnArrival, resetEditorTouch,
} from '../src/editor/editor-touch';
import { LeftSlot } from '../src/ui/left-slot';

const root = document.documentElement;

/** The pointer in use becomes `pointerType`, as the tracker on the window hears it. */
function use(pointerType: 'mouse' | 'touch' | 'pen'): void {
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType }));
}

function pane(initialOpen = false) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const slot = new LeftSlot();
  const occupant = { close: () => {} };
  slot.register(occupant);
  const editorPane = new EditorPane({ container, slot, occupant, initialOpen });
  const note = () => container.querySelector<HTMLElement>('[data-ref="editor-touch-note"]');
  return { container, pane: editorPane, note };
}

beforeEach(() => {
  vi.stubGlobal('innerWidth', 1440);
  use('mouse');
  editor.focus.mockClear();
  resetEditorTouch();
  window.localStorage.removeItem('fluidcad-editor-touch-note');
});

afterEach(() => {
  vi.unstubAllGlobals();
  use('mouse');
  root.removeAttribute('data-density');
  root.style.removeProperty('--fluidcad-editor-width');
  root.classList.remove('fluidcad-editor-animating');
  window.localStorage.removeItem('fluidcad-editor-touch-note');
  document.body.innerHTML = '';
});

describe('"under touch"', () => {
  it('is a finger or a pen in use, or the comfortable density', () => {
    expect(editorUnderTouch()).toBe(false);
    use('touch');
    expect(editorUnderTouch()).toBe(true);
    use('pen');
    expect(editorUnderTouch()).toBe(true);
    use('mouse');
    expect(editorUnderTouch()).toBe(false);
    root.setAttribute('data-density', 'comfortable');
    expect(editorUnderTouch()).toBe(true);
    root.setAttribute('data-density', 'compact');
    expect(editorUnderTouch()).toBe(false);
  });
});

describe('whether the pane opens as the editor arrives', () => {
  it('is as asked with a mouse: the preference opens it', () => {
    expect(opensOnArrival(true)).toBe(true);
    expect(opensOnArrival(true, false)).toBe(true);
    expect(opensOnArrival(false)).toBe(false);
    expect(opensOnArrival(undefined)).toBe(false);
  });

  it('under touch is only for a press: the preference alone does not open it', () => {
    root.setAttribute('data-density', 'comfortable');
    expect(opensOnArrival(true)).toBe(false);
    // The rail's Code button was pressed before the editor had loaded.
    noteEditorAsked();
    expect(opensOnArrival(true)).toBe(true);
    expect(opensOnArrival(false)).toBe(false);
  });

  it('goes by the page when it says which it was', () => {
    use('touch');
    expect(opensOnArrival(true, true)).toBe(true);
    noteEditorAsked();
    expect(opensOnArrival(true, false)).toBe(false);
  });
});

describe('the editor pane', () => {
  it('focuses the code when a mouse opens it, and shows no note', () => {
    const h = pane();
    h.pane.setOpen(true);
    expect(editor.focus).toHaveBeenCalledTimes(1);
    expect(h.note()).toBeNull();
  });

  it('does not focus the code when a finger or a pen opens it', () => {
    for (const pointerType of ['touch', 'pen'] as const) {
      use(pointerType);
      const h = pane();
      h.pane.setOpen(true);
      expect(editor.focus, pointerType).not.toHaveBeenCalled();
      expect(h.pane.isOpen()).toBe(true);
    }
  });

  it('does not focus the code under the comfortable density, whatever the pointer', () => {
    root.setAttribute('data-density', 'comfortable');
    const h = pane(true);
    expect(h.pane.isOpen()).toBe(true);
    expect(editor.focus).not.toHaveBeenCalled();
  });

  it('says under touch that a hardware keyboard is best, above the code, until dismissed for good', () => {
    use('touch');
    const h = pane();
    h.pane.setOpen(true);
    const note = h.note()!;
    expect(note.textContent).toContain('hardware keyboard');
    expect(note.getAttribute('role')).toBe('note');
    // Above the code, inside the pane.
    expect(note.nextElementSibling!.className).toContain('flex-1');
    const dismiss = note.querySelector<HTMLButtonElement>('[data-ref="editor-touch-note-dismiss"]')!;
    expect(dismiss.getAttribute('aria-label')).toBe('Dismiss');

    // Closed and opened again: still one note.
    h.pane.setOpen(false);
    h.pane.setOpen(true);
    expect(h.container.querySelectorAll('[data-ref="editor-touch-note"]')).toHaveLength(1);

    h.note()!.querySelector<HTMLButtonElement>('button')!.click();
    expect(h.note()).toBeNull();
    expect(keyboardNoteDue()).toBe(false);
    // Nor in a pane built later (the next page of this origin).
    const later = pane();
    later.pane.setOpen(true);
    expect(later.note()).toBeNull();
  });

  it('takes the note away for a mouse that opens the pane after a finger did', () => {
    use('touch');
    const h = pane();
    h.pane.setOpen(true);
    expect(h.note()).not.toBeNull();
    h.pane.setOpen(false);
    use('mouse');
    h.pane.setOpen(true);
    expect(h.note()).toBeNull();
    expect(editor.focus).toHaveBeenCalledTimes(1);
  });
});

describe('the note\'s dismissal', () => {
  it('is due only under touch, and is kept on the device', () => {
    expect(keyboardNoteDue()).toBe(false);
    use('pen');
    expect(keyboardNoteDue()).toBe(true);
    dismissKeyboardNote();
    expect(keyboardNoteDue()).toBe(false);
    expect(window.localStorage.getItem('fluidcad-editor-touch-note')).toBe('1');
  });
});
