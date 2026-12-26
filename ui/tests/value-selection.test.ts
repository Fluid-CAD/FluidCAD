// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointerKind } from '../src/input/pointer-kind';
import { ValueSelection } from '../src/ui/value-selection';

// "The value is selected, the next key replaces it", for a finger and a pen:
// the app's own state, because a selection of the browser's brings Android's
// text menu over the field. jsdom has neither the menu nor a keyboard; what is
// held here is that the browser is left without a selection, and that every
// way a keyboard has of typing behind the value ends in the value replaced.

function use(kind: PointerKind): void {
  window.dispatchEvent(new PointerEvent('pointermove', {
    bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: -5000, clientY: -5000,
  }));
}

const fields: { field: HTMLInputElement; selection: ValueSelection }[] = [];

function mount(value = '30') {
  const field = document.createElement('input');
  field.type = 'text';
  document.body.appendChild(field);
  const selection = new ValueSelection(field);
  fields.push({ field, selection });
  field.value = value;
  field.focus();
  const heard: string[] = [];
  field.addEventListener('input', () => heard.push(field.value));
  return { field, selection, heard, range: () => [field.selectionStart, field.selectionEnd], drawn: () => field.hasAttribute('data-value-selected') };
}

/** The field's text changes to `text`, the caret behind it, as a keyboard changes it. */
function typed(field: HTMLInputElement, text: string, inputType = 'insertText'): void {
  field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
  field.value = text;
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType }));
}

function key(field: HTMLInputElement, init: KeyboardEventInit, type: 'keydown' | 'keyup' = 'keydown'): void {
  field.dispatchEvent(new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }));
}

beforeEach(() => use('touch'));

afterEach(() => {
  for (const { field, selection } of fields.splice(0)) {
    selection.release();
    field.remove();
  }
  vi.restoreAllMocks();
  use('mouse');
});

describe('with a mouse in use', () => {
  it('is the browser\'s own selection and nothing else, typed over by the browser', () => {
    use('mouse');
    const m = mount();
    m.selection.selectAll();
    expect(m.range()).toEqual([0, 2]);
    expect(m.drawn()).toBe(false);
    expect(m.selection.held).toBe(false);
    // The browser replaced it; a value that begins with the old one stays whole.
    typed(m.field, '305');
    expect(m.field.value).toBe('305');
    expect(m.heard).toEqual(['305']);
  });
});

describe('with a finger or a pen in use', () => {
  it('leaves the browser a caret behind the value, and draws the selection itself', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mount('12.5');
      const select = vi.spyOn(m.field, 'select');
      m.selection.selectAll();
      expect(m.range(), kind).toEqual([4, 4]);
      expect(m.selection.held, kind).toBe(true);
      expect(m.drawn(), kind).toBe(true);
      expect(select, kind).not.toHaveBeenCalled();
      m.selection.continueAtEnd();
      expect([m.selection.held, m.drawn(), ...m.range()], kind).toEqual([false, false, 4, 4]);
    }
  });

  it('has nothing to select in an empty field', () => {
    const m = mount('');
    m.selection.selectAll();
    expect([m.selection.held, m.drawn()]).toEqual([false, false]);
    typed(m.field, '4');
    expect(m.field.value).toBe('4');
  });

  it('has the value replaced by what is typed behind it, before anybody hears of it', () => {
    // A keyboard that inserts the character; one that writes the word before
    // the caret again with the character added; text pasted.
    for (const [inputType, text] of [['insertText', '304'], ['insertCompositionText', '304'], ['insertFromPaste', '304']]) {
      const m = mount();
      m.selection.selectAll();
      typed(m.field, text, inputType);
      expect(m.field.value, inputType).toBe('4');
      expect(m.heard, inputType).toEqual(['4']);
      expect(m.drawn(), inputType).toBe(false);
      typed(m.field, '45', inputType);
      expect(m.field.value, inputType).toBe('45');
    }
  });

  it('is there for a keyboard that composes to write over, which must not find its text rewritten', () => {
    const m = mount();
    m.selection.selectAll();
    m.field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(m.range()).toEqual([0, 2]);
    // The browser writes over it, the whole word again with each character.
    for (const word of ['3', '30', '304']) {
      typed(m.field, word, 'insertCompositionText');
      expect(m.field.value).toBe(word);
    }
  });

  it('replaces a value by itself typed again, digit by digit', () => {
    const m = mount('3');
    m.selection.selectAll();
    typed(m.field, '33');
    expect(m.field.value).toBe('3');
    typed(m.field, '33');
    expect(m.field.value).toBe('33');
  });

  it('is cleared by a backspace', () => {
    const m = mount('125');
    m.selection.selectAll();
    typed(m.field, '12', 'deleteContentBackward');
    expect(m.field.value).toBe('');
    expect(m.heard).toEqual(['']);
  });

  it('takes a value set from elsewhere for what it is', () => {
    const m = mount('10');
    m.selection.selectAll();
    // A script's, or the browser's autofill: no `beforeinput` came before.
    m.field.value = '100';
    m.field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(m.field.value).toBe('100');
    expect(m.selection.held).toBe(false);
  });

  it('ends with a press on the field, with a caret moved into it, and with another value', () => {
    const pressed = mount();
    pressed.selection.selectAll();
    pressed.field.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }));
    expect([pressed.selection.held, pressed.drawn()]).toEqual([false, false]);

    const moved = mount();
    moved.selection.selectAll();
    moved.field.setSelectionRange(1, 1);
    expect(moved.selection.held).toBe(false);
    document.dispatchEvent(new Event('selectionchange'));
    expect(moved.drawn()).toBe(false);

    const changed = mount();
    changed.selection.selectAll();
    changed.field.value = '31';
    expect(changed.selection.held).toBe(false);
  });

  it('lends the browser\'s selection to a key of a real keyboard while it is down', () => {
    const m = mount();
    m.selection.selectAll();
    // Its default types over it, and what it typed stays whole.
    key(m.field, { key: '3' });
    expect(m.range()).toEqual([0, 2]);
    expect(m.drawn()).toBe(false);
    typed(m.field, '3');
    key(m.field, { key: '3' }, 'keyup');
    expect(m.field.value).toBe('3');
    expect(m.selection.held).toBe(false);

    // A copy leaves the value as it is, and it is the app's again.
    m.selection.selectAll();
    key(m.field, { key: 'Control', ctrlKey: true });
    expect(m.selection.held).toBe(true);
    key(m.field, { key: 'c', ctrlKey: true });
    expect(m.range()).toEqual([0, 1]);
    key(m.field, { key: 'c', ctrlKey: true }, 'keyup');
    expect([m.selection.held, ...m.range()]).toEqual([true, 1, 1]);

    // Not to the keys the owners answer, nor to an on-screen keyboard's, which says nothing.
    for (const init of [{ key: 'Enter' }, { key: 'Escape' }, { key: 'Tab' }, { key: 'ArrowDown' }, { key: 'Unidentified', keyCode: 229 }]) {
      key(m.field, init);
      expect(m.selection.held, init.key).toBe(true);
    }
  });

  it('becomes the browser\'s when a mouse comes into use, and the app\'s again with a finger', () => {
    const m = mount();
    m.selection.selectAll();
    use('mouse');
    expect([m.selection.held, m.drawn(), ...m.range()]).toEqual([false, false, 0, 2]);
    use('touch');
    expect([m.selection.held, m.drawn(), ...m.range()]).toEqual([true, true, 2, 2]);
    // Of a field that was left there is nothing to convert.
    m.field.blur();
    use('mouse');
    expect(m.drawn()).toBe(false);
  });

  it('listens to the page only while something is selected', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const m = mount();
    expect(add).not.toHaveBeenCalled();
    m.selection.selectAll();
    m.selection.selectAll();
    expect(add).toHaveBeenCalledTimes(1);
    m.selection.release();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
