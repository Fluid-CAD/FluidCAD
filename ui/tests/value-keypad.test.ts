// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointerKind } from '../src/input/pointer-kind';
import { ParamDeclareMode, VariableInfo } from '../src/ui/expression-core';
import { CommitResult, ExpressionInput, ExpressionInputOptions } from '../src/ui/expression-input';
import { DimensionInput } from '../src/ui/dimension-input';
import { GizmoValueInput } from '../src/interactive/gizmo/gizmo-value-input';
import { Box, LIFTED_CONTACT_MEMORY_MS, setValueEntryBottomInset } from '../src/ui/value-entry-touch';

// The numpad of the floating value inputs. jsdom has no keyboard to raise:
// what says that none is asked for is the field's `inputmode`, which has to
// be "none" by the time the field gets the focus, and until the keyboard key
// is pressed.

const VARS: VariableInfo[] = [
  { name: 'width', initializer: '50' },
  { name: 'wall', initializer: '2' },
];

const ROW_HEIGHT = 52;
const PAD_HEIGHT = 196;
const PANEL_WIDTH = 288;

/** Make `kind` the pointer in use, far outside the window. */
function use(kind: PointerKind, type: 'tap' | 'pointermove' = 'tap'): void {
  const fire = (name: string) => window.dispatchEvent(new PointerEvent(name, {
    bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: -5000, clientY: -5000,
    buttons: name === 'pointerdown' ? 1 : 0,
  }));
  if (type === 'tap') {
    fire('pointerdown');
    fire('pointerup');
  } else {
    fire(type);
  }
}

function press(el: Element, name: string, kind: PointerKind = 'touch', pointerId = 7): void {
  el.dispatchEvent(new PointerEvent(name, {
    bubbles: true, cancelable: true, pointerType: kind, pointerId, isPrimary: pointerId === 7,
    clientX: -5000, clientY: -5000, buttons: name === 'pointerdown' ? 1 : 0,
  }));
}

/** A tap on `el` as the browser delivers it; its mousedown gives a field the focus, unless prevented. */
function tap(el: HTMLElement, kind: PointerKind = 'touch'): { mousedown: MouseEvent } {
  press(el, 'pointerdown', kind);
  press(el, 'pointerup', kind);
  const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  el.dispatchEvent(mousedown);
  if (!mousedown.defaultPrevented) {
    if (el instanceof HTMLInputElement) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    } else {
      (document.activeElement as HTMLElement | null)?.blur();
    }
  }
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { mousedown };
}

function key(target: EventTarget, name: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
}

/** What a keyboard types, over the browser's selection, or at its caret. */
function typeText(field: HTMLInputElement, text: string): void {
  field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data: text }));
  field.setRangeText(text, field.selectionStart!, field.selectionEnd!, 'end');
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
}

/**
 * Whether the value is selected for the next key to replace, as it is for a
 * finger and a pen: said and drawn by the app. The browser is left with a
 * caret behind the value: a selection of its own would bring the system's
 * text menu.
 */
function selectedByHand(field: HTMLInputElement): boolean {
  if (!field.hasAttribute('data-value-selected')) {
    return false;
  }
  const end = field.value.length;
  expect([field.selectionStart, field.selectionEnd]).toEqual([end, end]);
  return true;
}

/** A touch on the field as Chrome on Android reports it: on the row, which the field lets it through to. */
function touchField(field: HTMLInputElement, options: { held?: number; to?: [number, number] } = {}): { prevented: boolean } {
  const row = field.parentElement!;
  field.getBoundingClientRect = () => ({ left: 100, top: 100, right: 200, bottom: 144, x: 100, y: 100, width: 100, height: 44, toJSON: () => ({}) });
  const send = (type: string, [clientX, clientY]: [number, number]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.assign(event, { changedTouches: [{ identifier: 3, clientX, clientY }] });
    row.dispatchEvent(event);
    return event;
  };
  const pointer = (type: string) => row.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: 150, clientY: 120,
  }));
  pointer('pointerdown');
  const start = send('touchstart', [150, 120]);
  if (options.held) {
    vi.advanceTimersByTime(options.held);
  }
  pointer('pointerup');
  send('touchend', options.to ?? [150, 120]);
  return { prevented: start.defaultPrevented };
}

const hidden = (el: Element) => el.closest('.hidden') !== null;

let scene: Box = { left: 0, top: 0, right: 820, bottom: 1080 };
const containers: HTMLElement[] = [];
const cleanups: (() => void)[] = [];

beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  ParamDeclareMode.set(true);
  scene = { left: 0, top: 0, right: 820, bottom: 1080 };
  vi.stubGlobal('innerWidth', 820);
  vi.stubGlobal('innerHeight', 1080);
  use('pen');
  use('mouse');
});

afterEach(() => {
  vi.useRealTimers();
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const container of containers.splice(0)) container.remove();
  setValueEntryBottomInset(0);
  use('mouse');
  vi.unstubAllGlobals();
});

function mountIn<T>(make: (container: HTMLElement) => T, panelClass: string) {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({
    ...scene, x: scene.left, y: scene.top, width: scene.right - scene.left, height: scene.bottom - scene.top, toJSON: () => ({}),
  });
  document.body.appendChild(container);
  containers.push(container);
  const input = make(container);
  const el = container.firstElementChild as HTMLElement;
  const panel = container.querySelector<HTMLElement>(panelClass)!;
  const pad = container.querySelector<HTMLElement>('[data-ref="value-keypad"]')!;
  // The layout jsdom does not compute: a row, and the numpad under it while it shows.
  const height = () => ROW_HEIGHT + (hidden(pad) ? 0 : PAD_HEIGHT);
  for (const box of [el, panel]) {
    Object.defineProperty(box, 'offsetWidth', { configurable: true, get: () => PANEL_WIDTH });
    Object.defineProperty(box, 'offsetHeight', { configurable: true, get: height });
  }
  const button = (name: string) => container.querySelector<HTMLButtonElement>(`[data-keypad-key="${name}"]`)!;
  return {
    container,
    input,
    el,
    pad,
    field: container.querySelector('input')!,
    keyOf: button,
    keys: (...names: string[]) => names.forEach((name) => tap(button(name))),
    confirm: container.querySelector<HTMLButtonElement>('[data-entry-action="confirm"]')!,
    cancel: container.querySelector<HTMLButtonElement>('[data-entry-action="cancel"]')!,
    back: container.querySelector<HTMLButtonElement>('[data-entry-action="numpad"]')!,
    box: (): Box => {
      const left = scene.left + parseFloat(el.style.left);
      const top = scene.top + parseFloat(el.style.top);
      return { left, top, right: left + PANEL_WIDTH, bottom: top + height() };
    },
  };
}

function mount() {
  const m = mountIn((container) => new ExpressionInput(container), '.expression-wrapper');
  cleanups.push(() => m.input.hide());
  const commits: CommitResult[] = [];
  const hides = vi.fn();
  return {
    ...m,
    commits,
    hides,
    error: m.container.querySelector<HTMLElement>('.expression-error')!,
    list: m.container.querySelector<HTMLElement>('.expression-dropdown')!,
    open: (options: Partial<ExpressionInputOptions> = {}) => m.input.show({
      label: 'D', value: '25', clientX: 400, clientY: 600, variables: VARS,
      onCommit: (result) => { commits.push(result); }, onHide: hides, ...options,
    }),
  };
}

function mountDimension() {
  const m = mountIn((container) => new DimensionInput(container), '.dimension-wrapper');
  cleanups.push(() => m.input.hide());
  const commits: number[] = [];
  return {
    ...m,
    commits,
    open: (intent?: 'readout' | 'edit') => m.input.show(
      'Distance', 40, 400, 600, (value) => { commits.push(value); }, intent ? { intent } : undefined,
    ),
  };
}

// ---------------------------------------------------------------------------

describe('when the numpad shows', () => {
  it('never for a mouse, whose field has no inputmode either', () => {
    const m = mount();
    for (const intent of ['edit', 'readout'] as const) {
      m.open({ intent });
      expect(document.activeElement).toBe(m.field);
      expect(hidden(m.pad)).toBe(true);
      expect(hidden(m.back)).toBe(true);
      expect(m.field.hasAttribute('inputmode')).toBe(false);
      tap(m.field, 'mouse');
      expect(hidden(m.pad)).toBe(true);
      m.input.hide();
    }
    const d = mountDimension();
    d.open();
    expect(hidden(d.pad)).toBe(true);
    expect(d.field.hasAttribute('inputmode')).toBe(false);
  });

  it('at once for an edit, whose field takes the focus asking for no keyboard', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mount();
      const modes: (string | null)[] = [];
      m.field.addEventListener('focus', () => modes.push(m.field.getAttribute('inputmode')));
      m.open({ intent: 'edit' });
      expect(hidden(m.pad), kind).toBe(false);
      expect(document.activeElement, kind).toBe(m.field);
      // Already there as the focus lands: a keyboard would not wait for it.
      expect(modes, kind).toEqual(['none']);
      expect(selectedByHand(m.field), kind).toBe(true);
    }
  });

  it('not on a readout that follows the finger, but at the tap that edits it', () => {
    use('touch');
    const m = mount();
    m.open();
    m.input.updateValue(31.5);
    m.input.updatePosition(420, 640);
    expect(hidden(m.pad)).toBe(true);
    // Ready before the tap: it is the tap's focus that would raise a keyboard.
    expect(m.field.getAttribute('inputmode')).toBe('none');

    tap(m.field);
    expect(hidden(m.pad)).toBe(false);
    expect(document.activeElement).toBe(m.field);
    expect(m.field.getAttribute('inputmode')).toBe('none');
    // Selected, for the first key to replace.
    expect(selectedByHand(m.field)).toBe(true);
    m.keys('7');
    expect([m.field.value, m.field.selectionStart, selectedByHand(m.field)]).toEqual(['7', 1, false]);
  });

  it('after a press on the readout that ends in no click (a pen\'s long press), once no click can follow', () => {
    vi.useFakeTimers();
    use('touch');
    const m = mount();
    m.open();
    press(m.field, 'pointerdown');
    vi.advanceTimersByTime(1000);
    // Held: the editor must not move under the finger.
    expect(hidden(m.pad)).toBe(true);
    press(m.field, 'pointerup');
    vi.advanceTimersByTime(100);
    expect(hidden(m.pad)).toBe(true);
    vi.advanceTimersByTime(400);
    expect(hidden(m.pad)).toBe(false);
  });

  it('goes with the focus while nothing is typed, and the readout follows the drawing again', () => {
    use('touch');
    const m = mount();
    m.open();
    tap(m.field);
    m.field.blur();
    expect(hidden(m.pad)).toBe(true);
    expect(m.input.isVisible).toBe(true);
    expect(m.commits).toEqual([]);
    tap(m.field);
    expect(hidden(m.pad)).toBe(false);
  });

  it('stays with a typed value that lost the focus, and its keys go on where the caret was', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    m.keys('4', '5');
    m.field.setSelectionRange(1, 1);
    m.field.blur();
    expect(hidden(m.pad)).toBe(false);
    m.keys('0');
    expect(m.field.value).toBe('405');
    expect(document.activeElement).toBe(m.field);
  });

  it('follows the pointer in use: gone with a mouse, back with a finger, the value kept', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    m.keys('7');
    use('mouse', 'pointermove');
    expect(hidden(m.pad)).toBe(true);
    expect(m.field.hasAttribute('inputmode')).toBe(false);
    expect(m.field.value).toBe('7');
    use('touch');
    expect(hidden(m.pad)).toBe(false);
    expect(m.field.getAttribute('inputmode')).toBe('none');
    expect(m.field.value).toBe('7');
  });

  it('has a solid surface under it, and the row alone the see-through one it always had', () => {
    const size = mount();
    const distance = mountDimension();
    for (const [m, open] of [
      [size, () => size.open({ intent: 'edit' })],
      [distance, () => distance.open('edit')],
    ] as const) {
      const panel = m.pad.parentElement!;
      const surface = () => ['panel-bg', 'bg-base-100'].filter((name) => panel.classList.contains(name));
      use('mouse');
      open();
      expect(surface()).toEqual(['panel-bg']);
      use('touch');
      expect(hidden(m.pad)).toBe(false);
      expect(surface()).toEqual(['bg-base-100']);
      // Left with nothing typed, it is a readout again.
      m.field.blur();
      expect(hidden(m.pad)).toBe(true);
      expect(surface()).toEqual(['panel-bg']);
      tap(m.field);
      expect(surface()).toEqual(['bg-base-100']);
      use('mouse', 'pointermove');
      expect(surface()).toEqual(['panel-bg']);
      m.input.hide();
    }
  });

  it('is in the gizmo\'s value input too, with its keyboard key', () => {
    use('touch');
    const values: number[] = [];
    const m = mountIn((container) => new GizmoValueInput(container), '.expression-wrapper');
    cleanups.push(() => m.input.hide());
    m.input.show({
      label: 'X', unit: 'mm', clientX: 400, clientY: 600, variables: VARS, initial: 0, intent: 'edit',
      onValue: (value) => { values.push(value); },
    });
    expect(hidden(m.pad)).toBe(false);
    expect(hidden(m.keyOf('keyboard'))).toBe(false);
    m.keys('-', '1', '2', '.', '5');
    tap(m.confirm);
    expect(values).toEqual([-12.5]);
  });
});

// ---------------------------------------------------------------------------

describe('a finger on the field', () => {
  it('never reaches the browser\'s text field while the numpad is what types, and does with the device\'s keyboard', () => {
    const m = mount();
    m.open();
    // A mouse has the field to itself.
    expect(m.field.classList.contains('pointer-events-none')).toBe(false);
    m.input.hide();
    use('touch');
    m.open();
    expect(m.field.classList.contains('pointer-events-none')).toBe(true);
    // Prevented, a touch is neither a click nor a long press of the browser's.
    expect(touchField(m.field).prevented).toBe(true);
    expect(hidden(m.pad)).toBe(false);
    expect(document.activeElement).toBe(m.field);
    expect(selectedByHand(m.field)).toBe(true);

    tap(m.keyOf('keyboard'));
    // Its long press selects text there, to copy it or to paste over it.
    expect(m.field.classList.contains('pointer-events-none')).toBe(false);
    expect(touchField(m.field).prevented).toBe(false);
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    m.field.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
    tap(m.back);
    expect(m.field.classList.contains('pointer-events-none')).toBe(true);
    use('mouse');
    expect(m.field.classList.contains('pointer-events-none')).toBe(false);
  });

  it('changes between replacing the value and going on behind it, tap by tap', () => {
    use('touch');
    const m = mount();
    m.open();
    touchField(m.field);
    expect(selectedByHand(m.field)).toBe(true);
    touchField(m.field);
    expect(selectedByHand(m.field)).toBe(false);
    m.keys('5');
    expect(m.field.value).toBe('255');
    touchField(m.field);
    expect(selectedByHand(m.field)).toBe(true);
    m.keys('backspace');
    expect(m.field.value).toBe('');
    // Nothing to select, and the numpad stays.
    touchField(m.field);
    expect(selectedByHand(m.field)).toBe(false);
    expect(hidden(m.pad)).toBe(false);
  });

  it('held down does nothing once the numpad is open, and opens it on a readout; dragged off, it is no tap', () => {
    vi.useFakeTimers();
    use('touch');
    const m = mount();
    m.open();
    touchField(m.field, { to: [190, 120] });
    expect(hidden(m.pad)).toBe(true);
    touchField(m.field, { held: 900 });
    expect(hidden(m.pad)).toBe(false);
    expect(selectedByHand(m.field)).toBe(true);
    touchField(m.field, { held: 900 });
    expect(selectedByHand(m.field)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(selectedByHand(m.field)).toBe(true);
    expect(hidden(m.pad)).toBe(false);
  });

  it('beside the field is not on it: the row\'s own padding opens nothing', () => {
    use('touch');
    const m = mount();
    m.open();
    m.field.getBoundingClientRect = () => ({ left: 100, top: 100, right: 200, bottom: 144, x: 100, y: 100, width: 100, height: 44, toJSON: () => ({}) });
    const click = (clientX: number) => m.field.parentElement!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY: 120 }));
    click(60);
    expect(hidden(m.pad)).toBe(true);
    click(150);
    expect(hidden(m.pad)).toBe(false);
  });

  it('back from the keyboard, text the browser had selected is the app\'s to replace, or a caret behind the value', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    tap(m.keyOf('keyboard'));
    typeText(m.field, 'wall');
    m.field.setSelectionRange(0, 4);
    tap(m.back);
    expect(selectedByHand(m.field)).toBe(true);
    tap(m.keyOf('keyboard'));
    press(m.field, 'pointerdown');
    m.field.setSelectionRange(1, 3);
    tap(m.back);
    expect([m.field.selectionStart, m.field.selectionEnd, selectedByHand(m.field)]).toEqual([4, 4, false]);
  });

  it('on a key that is held down leaves the focus in the field and the numpad open', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    m.keys('backspace');
    // Chrome on Android focuses a button it is held on.
    m.keyOf('backspace').focus();
    expect(document.activeElement).toBe(m.field);
    expect(hidden(m.pad)).toBe(false);
  });

  it('has the device\'s keyboard put away by the 123 button, on a field whose keyboard is the app\'s to call', () => {
    const hide = vi.fn();
    Object.defineProperty(navigator, 'virtualKeyboard', { configurable: true, value: { hide } });
    cleanups.push(() => { delete (navigator as { virtualKeyboard?: unknown }).virtualKeyboard; });
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    tap(m.keyOf('keyboard'));
    expect(m.field.hasAttribute('virtualkeyboardpolicy')).toBe(false);
    expect(hide).not.toHaveBeenCalled();
    tap(m.back);
    expect(m.field.getAttribute('virtualkeyboardpolicy')).toBe('manual');
    expect(hide).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------

describe('the keys', () => {
  it('replace the selected value first, then insert at the caret', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    m.keys('4', '.', '5');
    expect(m.field.value).toBe('4.5');
    m.field.setSelectionRange(0, 0);
    m.keys('-', '1');
    expect(m.field.value).toBe('-14.5');
    expect([m.field.selectionStart, m.field.selectionEnd]).toEqual([2, 2]);
    // The minus of a keyboard, not the sign the key shows.
    expect(m.field.value.charCodeAt(0)).toBe(0x2d);
    tap(m.confirm);
    expect(m.commits).toEqual([{ expression: '-14.5' }]);
  });

  it('delete the selection, then one character before the caret, and nothing from an empty field', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit', value: '125' });
    const inputs = vi.fn();
    m.field.addEventListener('input', inputs);
    m.keys('backspace');
    expect(m.field.value).toBe('');
    m.keys('backspace');
    expect(inputs).toHaveBeenCalledTimes(1);
    m.keys('1', '2', '3');
    m.field.setSelectionRange(2, 2);
    m.keys('backspace');
    expect(m.field.value).toBe('13');
    expect(m.field.selectionStart).toBe(1);
  });

  it('go through the field\'s input event: typing is seen, the error clears, live values wait', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit', validate: (value) => (value === '0' ? 'Must not be zero' : null) });
    expect(m.input.isTyping).toBe(false);
    m.keys('0');
    expect(m.input.isTyping).toBe(true);
    m.input.updateValue(99);
    expect(m.field.value).toBe('0');
    tap(m.confirm);
    expect(hidden(m.error)).toBe(false);
    m.keys('5');
    expect(hidden(m.error)).toBe(true);
    // Emptied, the field takes the live value again.
    m.keys('backspace', 'backspace');
    expect(m.input.isTyping).toBe(false);
    m.input.updateValue(99);
    expect(m.field.value).toBe('99');
  });

  it('keep the suggestions and the parameter toggle up to date', () => {
    use('touch');
    const m = mount();
    const toggle = m.container.querySelector('.expression-param-btn')!;
    m.open({ intent: 'edit' });
    typeText(m.field, 'wall / 2');
    m.keys('backspace', 'backspace', 'backspace', 'backspace');
    expect(m.field.value).toBe('wall');
    expect(m.list.textContent).toContain('wall');
    m.keys('7');
    expect(m.field.value).toBe('wall7');
    expect(hidden(toggle)).toBe(false);
  });

  it('press once per tap, at the press; two thumbs that overlap both count; a click alone is a screen reader\'s', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    press(m.keyOf('1'), 'pointerdown');
    expect(m.field.value).toBe('1');
    // The second lands before the first lifts: the browser makes no click of either.
    press(m.keyOf('2'), 'pointerdown', 'touch', 8);
    press(m.keyOf('1'), 'pointerup');
    press(m.keyOf('2'), 'pointerup', 'touch', 8);
    expect(m.field.value).toBe('12');
    m.keys('3', '3');
    expect(m.field.value).toBe('1233');
    m.keyOf('4').click();
    expect(m.field.value).toBe('12334');
  });

  it('take no focus and let nothing through to the scene, in the gaps between them either', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    const names = ['pointerdown', 'pointermove', 'pointerup', 'mousedown', 'mousemove', 'mouseup', 'click', 'dblclick', 'contextmenu'];
    const reached: string[] = [];
    for (const name of names) {
      m.container.addEventListener(name, () => reached.push(name));
    }
    const blurred = vi.fn();
    m.field.addEventListener('blur', blurred);
    for (const target of [m.keyOf('5'), m.pad]) {
      expect(tap(target).mousedown.defaultPrevented).toBe(true);
      for (const name of names) {
        target.dispatchEvent(new MouseEvent(name, { bubbles: true, cancelable: true }));
      }
    }
    expect(reached).toEqual([]);
    expect(blurred).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(m.field);
  });

  it('are named, out of the Tab order, and 36 px to press, 44 under the comfortable density', () => {
    const m = mount();
    const keys = Array.from(m.pad.querySelectorAll<HTMLButtonElement>('[data-keypad-key]'));
    expect(keys.map((k) => k.dataset.keypadKey)).toEqual([
      '7', '8', '9', 'backspace', '4', '5', '6', '-', '1', '2', '3', 'keyboard', '0', '.',
    ]);
    for (const button of keys) {
      expect(button.getAttribute('aria-label')).toBeTruthy();
      expect(button.type).toBe('button');
      expect(button.tabIndex).toBe(-1);
      for (const name of ['min-h-9', 'min-w-9', 'comfortable:min-h-11', 'comfortable:min-w-11', 'touch-manipulation']) {
        expect(button.classList.contains(name), `${button.dataset.keypadKey} ${name}`).toBe(true);
      }
    }
  });
});

// ---------------------------------------------------------------------------

describe('the device\'s keyboard', () => {
  it('is asked for by its key alone, inside the tap, with the caret kept and nothing closed', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    m.keys('4', '5');
    tap(m.field);
    expect(m.field.getAttribute('inputmode')).toBe('none');
    m.field.setSelectionRange(1, 1);

    const seen: string[] = [];
    m.field.addEventListener('blur', () => seen.push('blur'));
    // By now the mode is lifted: this is the focus that raises the keyboard.
    m.field.addEventListener('focus', () => seen.push(`focus ${m.field.getAttribute('inputmode')}`));
    m.keyOf('keyboard').click();
    expect(seen).toEqual(['blur', 'focus null']);
    expect(hidden(m.pad)).toBe(true);
    expect(hidden(m.back)).toBe(false);
    expect(document.activeElement).toBe(m.field);
    expect([m.field.selectionStart, m.field.selectionEnd]).toEqual([1, 1]);
    expect(m.field.value).toBe('45');
    expect(m.input.isVisible).toBe(true);
    expect(m.commits).toEqual([]);
    expect(m.hides).not.toHaveBeenCalled();
  });

  it('asked for before anything is typed, leaves the value selected and the input open', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    tap(m.keyOf('keyboard'));
    // The blur of the switch is not the user leaving the field.
    expect(m.field.hasAttribute('inputmode')).toBe(false);
    expect(selectedByHand(m.field)).toBe(true);
    typeText(m.field, 'width');
    expect(m.field.value).toBe('width');
    tap(m.confirm);
    expect(m.commits).toEqual([{ expression: 'width' }]);
  });

  it('gives way to the numpad again at the 123 button', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    tap(m.keyOf('keyboard'));
    typeText(m.field, 'width * ');
    expect(m.back.getAttribute('aria-label')).toBeTruthy();
    expect(m.back.textContent).toBe('123');
    tap(m.back);
    expect(hidden(m.pad)).toBe(false);
    expect(hidden(m.back)).toBe(true);
    expect(m.field.getAttribute('inputmode')).toBe('none');
    expect(document.activeElement).toBe(m.field);
    m.keys('2');
    expect(m.field.value).toBe('width * 2');
  });

  it('is not asked for again by the next opening, or by another value for the open input', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    tap(m.keyOf('keyboard'));
    m.input.hide();
    m.open({ intent: 'edit' });
    expect(hidden(m.pad)).toBe(false);
    expect(hidden(m.back)).toBe(true);
    expect(m.field.getAttribute('inputmode')).toBe('none');

    // Re-targeted while the keyboard is up: the field takes the focus anew, asking for none.
    for (const intent of ['edit', 'readout'] as const) {
      tap(m.keyOf('keyboard'));
      const modes: (string | null)[] = [];
      const listen = () => modes.push(m.field.getAttribute('inputmode'));
      m.field.addEventListener('focus', listen);
      m.open({ intent, value: '80' });
      m.field.removeEventListener('focus', listen);
      expect(modes, intent).toEqual(['none']);
      expect(hidden(m.pad), intent).toBe(false);
      expect(hidden(m.back), intent).toBe(true);
      expect(selectedByHand(m.field), intent).toBe(true);
      expect(m.input.isTyping, intent).toBe(false);
    }

    m.input.hide();
    m.open({ intent: 'readout' });
    expect(hidden(m.pad)).toBe(true);
    expect(hidden(m.back)).toBe(true);
  });

  it('is not offered by a field of numbers only, whose keys fill the pad without it', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit', numericOnly: true });
    expect(hidden(m.pad)).toBe(false);
    expect(hidden(m.keyOf('keyboard'))).toBe(true);
    expect(m.keyOf('backspace').classList.contains('row-span-2')).toBe(true);
    expect(m.keyOf('-').classList.contains('row-span-2')).toBe(true);
    // The same input, opened for a field that takes arithmetic or names.
    for (const arithmeticOnly of [true, false]) {
      m.open({ intent: 'edit', arithmeticOnly });
      expect(hidden(m.keyOf('keyboard'))).toBe(false);
      expect(m.keyOf('backspace').classList.contains('row-span-2')).toBe(false);
      expect(m.keyOf('-').classList.contains('row-span-2')).toBe(false);
    }
  });
});

describe('a keyboard attached to the tablet', () => {
  it('types into the field in either state: Enter commits, Escape closes', () => {
    use('touch');
    for (const switched of [false, true]) {
      const m = mount();
      m.open({ intent: 'edit' });
      if (switched) {
        tap(m.keyOf('keyboard'));
      }
      typeText(m.field, '12');
      key(m.field, 'Enter');
      expect(m.commits).toEqual([{ expression: '12' }]);
      m.open({ intent: 'edit' });
      key(m.field, 'Escape');
      expect(m.input.isVisible).toBe(false);
      expect(m.commits).toHaveLength(1);
    }
  });

  it('has the arrows and Tab for the suggestions while the numpad is open', () => {
    use('touch');
    const m = mount();
    m.open({ intent: 'edit' });
    typeText(m.field, 'w');
    const highlighted = m.list.innerHTML;
    key(m.field, 'ArrowDown');
    expect(m.list.innerHTML).not.toBe(highlighted);
    key(m.field, 'ArrowUp');
    key(m.field, 'Tab');
    expect(['width', 'wall']).toContain(m.field.value);
  });

  it('types into an untapped readout without bringing the numpad, which a tap still does', () => {
    use('touch');
    const m = mount();
    m.open();
    key(document.body, '4');
    expect(document.activeElement).toBe(m.field);
    expect(hidden(m.pad)).toBe(true);
    typeText(m.field, '4');
    tap(m.field);
    expect(hidden(m.pad)).toBe(false);
    m.keys('2');
    expect(m.field.value).toBe('42');
  });
});

// ---------------------------------------------------------------------------

describe('where the taller editor goes', () => {
  const inside = (b: Box) => b.left >= scene.left && b.top >= scene.top && b.right <= scene.right && b.bottom <= scene.bottom;
  const distance = (x: number, y: number, b: Box) => Math.hypot(
    Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom),
  );

  beforeEach(() => {
    vi.useFakeTimers();
    // Whatever was tapped last is forgotten: the editors here answer to their anchors alone.
    vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
  });

  it('is whole in the scene and clear of the contact, opened for an edit or tapped, on a tablet and in a narrow window', () => {
    use('touch');
    vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
    for (const [width, height] of [[820, 1180], [1180, 820], [390, 844]]) {
      scene = { left: 0, top: 100, right: width, bottom: height };
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      const m = mount();
      for (const tapped of [false, true]) {
        for (let x = 5; x < width; x += 77) {
          for (let y = 105; y < height; y += 73) {
            m.input.hide();
            m.open({ clientX: x, clientY: y, intent: tapped ? 'readout' : 'edit' });
            if (tapped) {
              tap(m.field);
            }
            const where = `${width}x${height} ${tapped ? 'tapped' : 'edit'} at ${x},${y}`;
            expect(hidden(m.pad), where).toBe(false);
            expect(inside(m.box()), where).toBe(true);
            expect(distance(x, y, m.box()), where).toBeGreaterThanOrEqual(28);
          }
        }
      }
    }
  });

  it('grows up from the readout, which sits just above the finger\'s point, instead of over that point', () => {
    use('touch');
    vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
    const m = mount();
    m.open({ clientX: 400, clientY: 600 });
    const readout = m.box();
    tap(m.field);
    expect(m.box()).toEqual({ ...readout, top: readout.top - PAD_HEIGHT });
  });

  it('stays where it is through the switch to the keyboard and back, and out from under that keyboard', () => {
    use('touch');
    vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
    const m = mount();
    m.open({ clientX: 400, clientY: 900, intent: 'edit' });
    const { left, top } = m.box();
    tap(m.keyOf('keyboard'));
    expect(m.box()).toMatchObject({ left, top });
    tap(m.back);
    expect(m.box()).toMatchObject({ left, top });
    tap(m.keyOf('keyboard'));
    setValueEntryBottomInset(500);
    expect(m.box().bottom).toBeLessThanOrEqual(1080 - 500);
  });

  it('does not move while keys are pressed: a list or an error with no room below goes above', () => {
    use('touch');
    vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
    const m = mount();
    const hanging = m.container.querySelector<HTMLElement>('.expression-hanging')!;
    Object.defineProperty(hanging, 'offsetHeight', {
      configurable: true, get: () => (hidden(m.list) ? 0 : 120) + (hidden(m.error) ? 0 : 30),
    });
    const above = () => hanging.classList.contains('bottom-full');

    // Near the bottom edge: the numpad fits, and nothing below it.
    m.open({ clientX: 400, clientY: 1075, intent: 'edit' });
    const low = m.box();
    typeText(m.field, 'wall / 2');
    m.keys('backspace', 'backspace', 'backspace', 'backspace');
    expect(hidden(m.list)).toBe(false);
    expect(above()).toBe(true);
    expect(m.box()).toEqual(low);
    m.keys('7', 'backspace');
    // A palm elsewhere does not move it either.
    m.input.updatePosition(100, 100);
    expect(m.box()).toEqual(low);

    // With room below, below: where a list is looked for.
    m.open({ clientX: 400, clientY: 600, intent: 'edit' });
    const high = m.box();
    typeText(m.field, 'wall');
    expect(hidden(m.list)).toBe(false);
    expect(above()).toBe(false);
    expect(m.box()).toEqual(high);
  });
});

// ---------------------------------------------------------------------------

describe('the calibration distance', () => {
  it('opens on the numpad, which types a number and has no keyboard to offer', () => {
    use('touch');
    const m = mountDimension();
    m.open();
    expect(hidden(m.pad)).toBe(false);
    expect(m.field.getAttribute('inputmode')).toBe('none');
    expect(hidden(m.keyOf('keyboard'))).toBe(true);
    m.keys('1', '2', '0', '.', '5');
    expect(m.field.value).toBe('120.5');
    m.input.updateValue(77);
    expect(m.field.value).toBe('120.5');
    tap(m.confirm);
    expect(m.commits).toEqual([120.5]);
  });

  it('as a readout waits for its tap, which selects the value; Escape gives the keys back and takes the numpad', () => {
    use('pen');
    const m = mountDimension();
    m.open('readout');
    expect(hidden(m.pad)).toBe(true);
    tap(m.field, 'pen');
    expect(hidden(m.pad)).toBe(false);
    m.keys('8');
    expect(m.field.value).toBe('8');
    key(m.field, 'Escape');
    expect(document.activeElement).not.toBe(m.field);
    expect(hidden(m.pad)).toBe(true);
    expect(m.input.isVisible).toBe(true);
  });
});
