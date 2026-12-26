// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PointerKind } from '../src/input/pointer-kind';
import { ParamDeclareMode, VariableInfo } from '../src/ui/expression-core';
import { CommitResult, ExpressionInput, ValueEntryIntent } from '../src/ui/expression-input';
import { DimensionInput } from '../src/ui/dimension-input';
import { ExpressionField } from '../src/ui/expression-field';
import { PointCommit, PointInput } from '../src/ui/point-input';
import {
  Box, LIFTED_CONTACT_MEMORY_MS, contactPoints, followContact, placeClearOfContact, recentContactPoints,
  setValueEntryBottomInset,
} from '../src/ui/value-entry-touch';

// The value editors over the scene, for a hand with no keyboard under it: a
// finger or a pen gets Enter and Escape as buttons, a field that waits to be
// tapped, and an editor it can see past its hand. A mouse gets none of it —
// every "mouse" assertion below is the behaviour the editors had before.

// jsdom does not implement scrollIntoView; the dropdown calls it when a
// suggestion is highlighted.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

const VARS: VariableInfo[] = [
  { name: 'width', initializer: '50' },
  { name: 'wall', initializer: '2' },
];

/**
 * Make `kind` the pointer in use: a press and its release, on nothing — or
 * the press alone, or a move above the glass. Far outside the window, where
 * no editor is and nothing an earlier test file left listening takes it for
 * a press on something of its own.
 */
function use(kind: PointerKind, type: 'tap' | 'pointerdown' | 'pointermove' = 'tap'): void {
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

/** Lift the pointer a test left down. */
function lift(kind: PointerKind): void {
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: kind, pointerId: 7 }));
}

function key(target: EventTarget, name: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function type(field: HTMLInputElement, text: string): void {
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** A tap on `el` as the browser delivers it: the pointer events, then the mouse events made from them. */
function tap(el: Element, kind: PointerKind = 'touch'): { mousedown: MouseEvent } {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true }));
  el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true }));
  const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  el.dispatchEvent(mousedown);
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return { mousedown };
}

/** Give `el` a laid-out size, which jsdom does not compute. */
function size(el: HTMLElement, width: number, height: number): void {
  Object.defineProperty(el, 'offsetWidth', { configurable: true, value: width });
  Object.defineProperty(el, 'offsetHeight', { configurable: true, value: height });
}

function box(el: HTMLElement, width: number, height: number): Box {
  const left = parseFloat(el.style.left);
  const top = parseFloat(el.style.top);
  return { left, top, right: left + width, bottom: top + height };
}

function distance(x: number, y: number, b: Box): number {
  return Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
}

const WINDOW: Box = { left: 0, top: 0, right: 1024, bottom: 768 };
const containers: HTMLElement[] = [];
const cleanups: (() => void)[] = [];

function makeContainer(): HTMLElement {
  const container = document.createElement('div');
  // The viewport container fills the window in the app; jsdom lays nothing out.
  container.getBoundingClientRect = () => ({
    ...WINDOW, x: 0, y: 0, width: 1024, height: 768, toJSON: () => ({}),
  });
  document.body.appendChild(container);
  containers.push(container);
  return container;
}

beforeEach(() => {
  ParamDeclareMode.set(true);
  // The suite shares one window and one set of modules: a file before this
  // one may have left a finger on the glass. A fresh primary press clears it.
  use('pen');
  use('mouse');
});

// The suite shares one window: every editor closes (its listeners with it)
// and the window is left believing in a mouse.
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const container of containers.splice(0)) container.remove();
  setValueEntryBottomInset(0);
  lift('touch');
  lift('pen');
  use('mouse');
});

// ---------------------------------------------------------------------------

describe('placement clear of a finger or a pen', () => {
  const editor = { width: 200, height: 40 };

  function placed(x: number, y: number, kind: 'touch' | 'pen', bounds: Box = WINDOW, bottomInset?: number): Box {
    const at = placeClearOfContact({ x, y, ...editor, bounds, kind, bottomInset });
    return { left: at.left, top: at.top, right: at.left + editor.width, bottom: at.top + editor.height };
  }

  function inside(b: Box, bounds: Box): boolean {
    return b.left >= bounds.left && b.top >= bounds.top && b.right <= bounds.right && b.bottom <= bounds.bottom;
  }

  it('goes above the contact point, centred on it, where a hand never is', () => {
    const b = placed(500, 400, 'touch');
    expect(b.bottom).toBeLessThan(400);
    expect((b.left + b.right) / 2).toBe(500);
    // Far enough up to be seen over a fingertip; a pen tip covers less.
    expect(400 - b.bottom).toBeGreaterThanOrEqual(40);
    expect(400 - placed(500, 400, 'pen').bottom).toBeGreaterThanOrEqual(20);
    expect(400 - placed(500, 400, 'pen').bottom).toBeLessThan(400 - b.bottom);
  });

  it('is never under the contact point and never out of bounds, wherever the contact is', () => {
    for (const kind of ['touch', 'pen'] as const) {
      for (let x = 0; x <= 1024; x += 64) {
        for (let y = 0; y <= 768; y += 48) {
          const b = placed(x, y, kind);
          expect(inside(b, WINDOW), `${kind} at ${x},${y} in bounds`).toBe(true);
          expect(distance(x, y, b), `${kind} at ${x},${y} clear`).toBeGreaterThanOrEqual(kind === 'touch' ? 28 : 12);
        }
      }
    }
  });

  it('goes beside the contact at the top edge — the side with more room — and not below, under the hand', () => {
    const left = placed(800, 20, 'touch');
    expect(left.right).toBeLessThan(800);
    expect(left.top).toBeLessThan(20 + 28);
    const right = placed(100, 20, 'touch');
    expect(right.left).toBeGreaterThan(100);
  });

  it('goes below only where neither above nor beside fits', () => {
    const narrow: Box = { left: 0, top: 0, right: 240, bottom: 768 };
    const b = placed(120, 20, 'touch', narrow);
    expect(b.top).toBeGreaterThan(20);
    expect(inside(b, narrow)).toBe(true);
  });

  it('stays above a bottom inset: the on-screen keyboard a later helper reports', () => {
    const b = placed(500, 700, 'touch', WINDOW, 300);
    expect(b.bottom).toBeLessThanOrEqual(768 - 300);
  });

  it('keeps clear of a contact that is not at the point it is anchored to', () => {
    // The gizmo's value is anchored to the gizmo; the finger is on its arrow, right above.
    const finger = { x: 500, y: 330 };
    const at = placeClearOfContact({ x: 500, y: 400, ...editor, bounds: WINDOW, kind: 'touch', avoid: [finger] });
    const b = { left: at.left, top: at.top, right: at.left + editor.width, bottom: at.top + editor.height };
    expect(distance(finger.x, finger.y, b)).toBeGreaterThanOrEqual(28);
    expect(distance(500, 400, b)).toBeGreaterThanOrEqual(28);
    expect(inside(b, WINDOW)).toBe(true);
  });

  it('follows a pointer that is down and waits for one that is not', () => {
    const base = { ...editor, bounds: WINDOW, kind: 'pen' as const };
    const first = followContact({ ...base, x: 500, y: 400, current: null, pressed: false });
    // A pen above the glass comes towards the editor to tap it: it stays.
    expect(followContact({ ...base, x: 500, y: 380, current: first, pressed: false })).toEqual(first);
    expect(followContact({ ...base, x: 520, y: first.top + 45, current: first, pressed: false })).toEqual(first);
    // The same pen, drawing: the editor keeps clear of it.
    const drawn = followContact({ ...base, x: 500, y: 380, current: first, pressed: true });
    expect(drawn.top).toBe(first.top - 20);
    // And far away, hovering: the editor comes after it, still above it.
    const far = followContact({ ...base, x: 500, y: 700, current: first, pressed: false });
    expect(far.top).toBeGreaterThan(first.top);
    expect(far.top + editor.height).toBeLessThanOrEqual(700);
  });
});

// ---------------------------------------------------------------------------

type Mounted = {
  input: ExpressionInput;
  container: HTMLElement;
  el: HTMLElement;
  wrapper: HTMLElement;
  field: HTMLInputElement;
  confirm: HTMLButtonElement;
  cancel: HTMLButtonElement;
  commits: CommitResult[];
  hides: number;
  open(at?: { clientX?: number; clientY?: number; centered?: boolean; intent?: ValueEntryIntent; value?: string }): void;
  rows(): HTMLElement[];
};

function mountExpression(): Mounted {
  const container = makeContainer();
  const input = new ExpressionInput(container);
  const el = container.firstElementChild as HTMLElement;
  const wrapper = container.querySelector<HTMLElement>('.expression-wrapper')!;
  size(wrapper, 200, 40);
  size(el, 200, 40);
  const mounted: Mounted = {
    input,
    container,
    el,
    wrapper,
    field: container.querySelector<HTMLInputElement>('.expression-input')!,
    confirm: container.querySelector<HTMLButtonElement>('[data-entry-action="confirm"]')!,
    cancel: container.querySelector<HTMLButtonElement>('[data-entry-action="cancel"]')!,
    commits: [],
    hides: 0,
    open: (at = {}) => input.show({
      label: 'D',
      value: at.value ?? '25',
      clientX: at.clientX ?? 500,
      clientY: at.clientY ?? 400,
      centered: at.centered,
      intent: at.intent,
      variables: VARS,
      onCommit: (result) => { mounted.commits.push(result); },
      onHide: () => { mounted.hides += 1; },
    }),
    rows: () => Array.from(container.querySelectorAll<HTMLElement>('.expression-dropdown [data-idx]')),
  };
  cleanups.push(() => input.hide());
  return mounted;
}

describe('expression input: confirm and cancel buttons', () => {
  it('are not shown to a mouse', () => {
    const m = mountExpression();
    m.open();
    expect(m.confirm.classList.contains('hidden')).toBe(true);
    expect(m.cancel.classList.contains('hidden')).toBe(true);
  });

  it('are shown to a finger and to a pen, following the pointer in use both ways', () => {
    const m = mountExpression();
    m.open();
    use('touch');
    expect(m.confirm.classList.contains('hidden')).toBe(false);
    expect(m.cancel.classList.contains('hidden')).toBe(false);
    // The mouse moves: the keyboard is back under the hands.
    use('mouse', 'pointermove');
    expect(m.confirm.classList.contains('hidden')).toBe(true);
    // A pen hovering in is enough, before it presses anything.
    use('pen', 'pointermove');
    expect(m.confirm.classList.contains('hidden')).toBe(false);
    expect(m.cancel.classList.contains('hidden')).toBe(false);
  });

  it('are shown from the start when the input opens under a finger', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    expect(m.confirm.classList.contains('hidden')).toBe(false);
  });

  it('are labelled, and 32 px to press, 44 under the comfortable density', () => {
    const m = mountExpression();
    for (const button of [m.confirm, m.cancel]) {
      expect(button.getAttribute('aria-label')).toBeTruthy();
      expect(button.type).toBe('button');
      expect(button.classList.contains('h-8')).toBe(true);
      expect(button.classList.contains('min-h-8')).toBe(true);
      expect(button.classList.contains('min-w-8')).toBe(true);
      // Both ways, and by the minimum too: nothing squeezes it under its size.
      for (const name of ['comfortable:h-11', 'comfortable:min-h-11', 'comfortable:w-11', 'comfortable:min-w-11']) {
        expect(button.classList.contains(name), name).toBe(true);
      }
      // No size of this density is said without naming it: compact is as it was.
      expect([...button.classList].filter((name) => /(^|:)(min-)?[hw]-11$/.test(name) && !name.startsWith('comfortable:'))).toEqual([]);
    }
    expect(m.confirm.getAttribute('aria-label')).toContain('Confirm');
    expect(m.cancel.getAttribute('aria-label')).toContain('Cancel');
  });

  it('confirm does what Enter does: a typed value', () => {
    const byKey = mountExpression();
    byKey.open();
    type(byKey.field, '42');
    key(byKey.field, 'Enter');

    use('touch');
    const byTap = mountExpression();
    byTap.open();
    type(byTap.field, '42');
    tap(byTap.confirm);

    expect(byTap.commits).toEqual(byKey.commits);
    expect(byTap.commits).toEqual([{ expression: '42' }]);
    expect(byTap.input.isVisible).toBe(false);
    expect(byTap.hides).toBe(1);
  });

  it('confirm does what Enter does: the highlighted suggestion, the untouched readout, a refused value', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    type(m.field, 'wi');
    tap(m.confirm);
    expect(m.commits).toEqual([{ expression: 'width' }]);

    // The live value, never typed over.
    m.open({ value: '31.5' });
    tap(m.confirm);
    expect(m.commits[1]).toEqual({ expression: '31.5' });

    // A value the input refuses stays open with its error, uncommitted.
    m.open();
    type(m.field, 'width = 3');
    tap(m.confirm);
    expect(m.commits).toHaveLength(2);
    expect(m.input.isVisible).toBe(true);
    expect(m.field.value).toBe('width = 3');
    expect(m.container.querySelector('.expression-error')!.classList.contains('hidden')).toBe(false);
  });

  it('cancel does what Escape does: closes without a commit, and the key goes on to the owner', () => {
    const seen: string[] = [];
    const listen = (e: KeyboardEvent) => { seen.push(e.key); };
    window.addEventListener('keydown', listen);
    cleanups.push(() => window.removeEventListener('keydown', listen));

    const byKey = mountExpression();
    byKey.open();
    type(byKey.field, '42');
    key(byKey.field, 'Escape');
    expect(seen).toEqual(['Escape']);
    expect([byKey.input.isVisible, byKey.commits.length, byKey.hides]).toEqual([false, 0, 1]);

    use('touch');
    const byTap = mountExpression();
    byTap.open();
    type(byTap.field, '42');
    tap(byTap.cancel);
    // The owners finish their half of a cancel from this keydown.
    expect(seen).toEqual(['Escape', 'Escape']);
    expect([byTap.input.isVisible, byTap.commits.length, byTap.hides]).toEqual([false, 0, 1]);
  });

  it('a press on a button takes no focus from the field, so no blur runs before its click', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    type(m.field, '42');
    const blurred = vi.fn();
    m.field.addEventListener('blur', blurred);
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    m.confirm.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(blurred).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(m.field);
    expect(m.confirm.tabIndex).toBe(-1);
  });

  it('a press on a button does not reach the canvas listeners behind the editor', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    const reached: string[] = [];
    for (const name of ['mousedown', 'mouseup', 'click']) {
      m.container.addEventListener(name, () => reached.push(name));
    }
    tap(m.cancel);
    expect(reached).toEqual([]);
  });
});

describe('expression input: focus', () => {
  it('takes the focus when a mouse opens it, however it is opened', () => {
    const m = mountExpression();
    const select = vi.spyOn(m.field, 'select');
    m.open();
    expect(document.activeElement).toBe(m.field);
    expect(select).toHaveBeenCalled();
    m.input.hide();
    m.open({ intent: 'readout' });
    expect(document.activeElement).toBe(m.field);
  });

  it('does not take the focus as a live readout under a finger or a pen', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mountExpression();
      const focus = vi.spyOn(m.field, 'focus');
      const select = vi.spyOn(m.field, 'select');
      m.open();
      m.input.updateValue(31.456);
      m.input.updatePosition(520, 410);
      m.input.seedExpression('width / 2');
      expect(document.activeElement, kind).not.toBe(m.field);
      expect(focus, kind).not.toHaveBeenCalled();
      // A selection made from script can take the focus with it.
      expect(select, kind).not.toHaveBeenCalled();
      // The readout still reads out.
      expect(m.field.value).toBe('width / 2');
      expect(m.input.isVisible).toBe(true);
    }
  });

  it('takes the focus under a finger or a pen when the user asked to edit the value', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mountExpression();
      m.open({ intent: 'edit' });
      expect(document.activeElement, kind).toBe(m.field);
    }
  });

  it('a tap on the readout is what edits it: the value is selected for typing to replace', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    const select = vi.spyOn(m.field, 'select');
    tap(m.field);
    expect(document.activeElement).toBe(m.field);
    expect(m.field.hasAttribute('data-value-selected')).toBe(true);
    // The next tap goes on behind the value.
    tap(m.field);
    expect(m.field.hasAttribute('data-value-selected')).toBe(false);
    // Never the browser's selection: a finger would find the system's text menu on it.
    expect(select).not.toHaveBeenCalled();
  });

  it('a mouse click in the field selects nothing it did not before', () => {
    const m = mountExpression();
    m.open();
    const select = vi.spyOn(m.field, 'select');
    m.field.blur();
    tap(m.field, 'mouse');
    expect(select).not.toHaveBeenCalled();
  });

  it('a keyboard attached to the tablet still types into a readout left unfocused', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    const shortcuts = vi.fn();
    window.addEventListener('keydown', shortcuts);
    cleanups.push(() => window.removeEventListener('keydown', shortcuts));

    key(document.body, 'Shift');
    expect(document.activeElement).not.toBe(m.field);
    key(document.body, '4');
    // The field has the focus inside the keydown: the key's character lands in it.
    expect(document.activeElement).toBe(m.field);
    // ...and the key is not also a tool shortcut.
    expect(shortcuts).toHaveBeenCalledTimes(1);
  });

  it('with that keyboard, Enter on the unfocused readout commits and Escape closes, as in the field', () => {
    use('touch');
    const m = mountExpression();
    m.open({ value: '31.5' });
    key(document.body, 'Enter');
    expect(m.commits).toEqual([{ expression: '31.5' }]);

    m.open();
    const escapes = vi.fn();
    window.addEventListener('keydown', escapes);
    cleanups.push(() => window.removeEventListener('keydown', escapes));
    key(document.body, 'Escape');
    expect(m.input.isVisible).toBe(false);
    expect(escapes).toHaveBeenCalledTimes(1);
  });

  it('hears those keys where the field would: after a capture-phase listener, which has a key before any field', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    // The assembly Move tool takes its axis letters this way.
    const owner = (e: KeyboardEvent) => e.stopPropagation();
    document.addEventListener('keydown', owner, true);
    cleanups.push(() => document.removeEventListener('keydown', owner, true));
    key(document.body, 'y');
    expect(document.activeElement).not.toBe(m.field);
  });

  it('takes no keys once its container has left the page', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    m.container.remove();
    const shortcuts = vi.fn();
    window.addEventListener('keydown', shortcuts);
    cleanups.push(() => window.removeEventListener('keydown', shortcuts));
    key(document.body, 'y');
    expect(shortcuts).toHaveBeenCalledTimes(1);
  });

  it('leaves the keys alone once closed, and never takes them from a mouse or from another field', () => {
    const m = mountExpression();
    m.open();
    m.field.blur();
    key(document.body, '4');
    expect(document.activeElement).not.toBe(m.field);

    use('touch');
    const other = document.createElement('input');
    m.container.appendChild(other);
    other.focus();
    key(other, '4');
    expect(document.activeElement).toBe(other);

    other.blur();
    m.input.hide();
    key(document.body, '4');
    expect(document.activeElement).not.toBe(m.field);
  });
});

describe('expression input: a tap elsewhere', () => {
  it('neither discards nor commits a typed value: the input stays open until its own buttons answer', () => {
    use('touch');
    const m = mountExpression();
    m.open({ intent: 'edit' });
    type(m.field, '50');

    // The tap lands on the canvas: the field loses the focus (and the keyboard).
    const press = new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 7 });
    m.container.dispatchEvent(press);
    m.field.blur();
    lift('touch');

    expect(m.input.isVisible).toBe(true);
    expect(m.field.value).toBe('50');
    expect(m.commits).toEqual([]);
    expect(m.hides).toBe(0);
    // A live value arriving late does not overwrite it either.
    m.input.updateValue(12);
    expect(m.field.value).toBe('50');

    tap(m.confirm);
    expect(m.commits).toEqual([{ expression: '50' }]);
  });

  it('tells an owner that dismisses on an outside press to leave a typed value be — for a finger and a pen only', () => {
    const m = mountExpression();
    m.open();
    const press = (kind: PointerKind) => new PointerEvent('pointerdown', { pointerType: kind });

    // Nothing typed: the owner dismisses as it always has.
    expect(m.input.keepsTypedValueOn(press('touch'))).toBe(false);

    type(m.field, '50');
    expect(m.input.keepsTypedValueOn(press('touch'))).toBe(true);
    expect(m.input.keepsTypedValueOn(press('pen'))).toBe(true);
    expect(m.input.keepsTypedValueOn(press('mouse'))).toBe(false);

    // An event with no pointer type of its own (a mousedown, a click) is the
    // pointer in use.
    expect(m.input.keepsTypedValueOn(new MouseEvent('mousedown'))).toBe(false);
    use('pen');
    expect(m.input.keepsTypedValueOn(new MouseEvent('mousedown'))).toBe(true);

    m.input.hide();
    expect(m.input.keepsTypedValueOn(press('touch'))).toBe(false);
  });

  it('with a mouse, changes nothing: hide() from the owner still discards', () => {
    const m = mountExpression();
    m.open();
    type(m.field, '50');
    m.input.hide();
    expect(m.commits).toEqual([]);
    expect(m.input.isVisible).toBe(false);
  });
});

describe('expression input: placement', () => {
  it('is where it always was for a mouse: 16 px right and 36 px above, or centred on the point', () => {
    const m = mountExpression();
    m.open({ clientX: 500, clientY: 400 });
    expect([m.el.style.left, m.el.style.top]).toEqual(['516px', '364px']);
    m.input.updatePosition(10, 10);
    expect([m.el.style.left, m.el.style.top]).toEqual(['26px', '-26px']);
    m.input.hide();
    m.open({ clientX: 500, clientY: 400, centered: true });
    expect([m.el.style.left, m.el.style.top]).toEqual(['400px', '380px']);
    // Even while typing: a mouse's input follows the cursor.
    type(m.field, '5');
    m.input.updatePosition(600, 400);
    expect(m.el.style.left).toBe('500px');
  });

  it('is never under a finger or a pen, and always in view', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mountExpression();
      for (const centered of [false, true]) {
        for (const [x, y] of [[500, 400], [5, 5], [1020, 5], [5, 760], [1020, 760], [500, 10], [500, 765]]) {
          m.input.hide();
          m.open({ clientX: x, clientY: y, centered });
          const b = box(m.el, 200, 40);
          const where = `${kind} ${centered ? 'centred ' : ''}at ${x},${y}`;
          expect(distance(x, y, b), where).toBeGreaterThanOrEqual(12);
          expect(b.left, where).toBeGreaterThanOrEqual(0);
          expect(b.top, where).toBeGreaterThanOrEqual(0);
          expect(b.right, where).toBeLessThanOrEqual(1024);
          expect(b.bottom, where).toBeLessThanOrEqual(768);
        }
      }
    }
  });

  it('leaves the bars at the top of the app alone, for as long as there is room under them', () => {
    use('touch');
    const m = mountExpression();
    const topAt = (y: number) => {
      m.input.hide();
      m.open({ clientX: 500, clientY: y });
      return box(m.el, 200, 40).top;
    };
    expect(topAt(130)).toBeGreaterThanOrEqual(104);
    // A page with no bars has the whole scene for it.
    m.el.parentElement!.style.setProperty('--fluidcad-chrome-top', '0px');
    expect(topAt(130)).toBeLessThan(104);
    m.el.parentElement!.style.removeProperty('--fluidcad-chrome-top');
    // Nearly all of the window is under the device's keyboard.
    setValueEntryBottomInset(768 - 140);
    expect(topAt(130)).toBeLessThan(100);
    setValueEntryBottomInset(0);
  });

  it('opens above the finger that placed a dimension, not centred under it', () => {
    use('touch');
    const m = mountExpression();
    m.open({ clientX: 430, clientY: 560, centered: true });
    expect(box(m.el, 200, 40).bottom).toBeLessThan(560 - 28);
  });

  // The owner anchors the editor to what the value belongs to (a dimension's
  // label, a gizmo); the finger that asked for it tapped somewhere else, and
  // has lifted by the time the editor opens.
  describe('opened for a tap that has just lifted', () => {
    /** A tap at a point: down, a little drift, and the lift where it ended. */
    function tapAt(kind: 'touch' | 'pen', x: number, y: number): void {
      const fire = (name: string, clientX: number, clientY: number) => window.dispatchEvent(new PointerEvent(name, {
        bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX, clientY,
        buttons: name === 'pointerup' ? 0 : 1,
      }));
      fire('pointerdown', x - 2, y - 2);
      fire('pointermove', x - 1, y - 1);
      fire('pointerup', x, y);
    }

    beforeEach(() => {
      vi.useFakeTimers();
      // Whatever was tapped before these tests, on the clock they now run by: forgotten.
      use('touch');
      vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
      use('mouse');
    });

    afterEach(() => {
      // Past the memory of whatever these tests tapped, for the tests after them.
      vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
      vi.useRealTimers();
    });

    it('remembers where the finger or the pen left the glass, for a moment', () => {
      for (const kind of ['touch', 'pen'] as const) {
        tapAt(kind, 500, 330);
        expect(contactPoints()).toEqual([]);
        expect(recentContactPoints()).toEqual([{ x: 500, y: 330 }]);
        vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS);
        expect(recentContactPoints()).toEqual([{ x: 500, y: 330 }]);
        vi.advanceTimersByTime(1);
        expect(recentContactPoints()).toEqual([]);
      }
    });

    it('remembers a pen that rose above the glass without a lift being heard, and a cancelled finger where it last was', () => {
      const fire = (name: string, kind: 'touch' | 'pen', x: number, y: number, buttons: number) =>
        window.dispatchEvent(new PointerEvent(name, {
          bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: x, clientY: y, buttons,
        }));
      fire('pointerdown', 'pen', 300, 200, 1);
      fire('pointermove', 'pen', 310, 200, 1);
      fire('pointermove', 'pen', 340, 180, 0);
      expect(recentContactPoints()).toEqual([{ x: 310, y: 200 }]);

      fire('pointerdown', 'touch', 600, 500, 1);
      fire('pointermove', 'touch', 620, 500, 1);
      fire('pointercancel', 'touch', 0, 0, 0);
      expect(recentContactPoints()).toEqual([{ x: 620, y: 500 }]);
    });

    it('a mouse leaves no such memory', () => {
      const fire = (name: string) => window.dispatchEvent(new PointerEvent(name, {
        bubbles: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, clientX: 500, clientY: 330,
      }));
      fire('pointerdown');
      fire('pointerup');
      expect(recentContactPoints()).toEqual([]);
    });

    it('does not open over the spot just tapped when it is anchored elsewhere', () => {
      for (const kind of ['touch', 'pen'] as const) {
        const keepOut = kind === 'touch' ? 28 : 12;
        // Anchored at (500, 400), its place is right above: over a tap at (500, 340).
        use(kind);
        const untapped = mountExpression();
        untapped.open({ clientX: 500, clientY: 400, centered: true });
        expect(distance(500, 340, box(untapped.el, 200, 40)), kind).toBe(0);
        untapped.input.hide();

        tapAt(kind, 500, 340);
        const m = mountExpression();
        m.open({ clientX: 500, clientY: 400, centered: true });
        const b = box(m.el, 200, 40);
        expect(distance(500, 340, b), kind).toBeGreaterThanOrEqual(keepOut);
        expect(distance(500, 400, b), kind).toBeGreaterThanOrEqual(keepOut);
        expect(b.left).toBeGreaterThanOrEqual(0);
        expect(b.right).toBeLessThanOrEqual(1024);
        m.input.hide();
        vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
      }
    });

    it('opens where it always did when anchored at the tap itself: the sketch tools\' own anchor', () => {
      use('touch');
      const plain = mountExpression();
      plain.open({ clientX: 430, clientY: 560, centered: true });
      const expected = [plain.el.style.left, plain.el.style.top];
      plain.input.hide();

      tapAt('touch', 430, 560);
      const m = mountExpression();
      m.open({ clientX: 430, clientY: 560, centered: true });
      expect([m.el.style.left, m.el.style.top]).toEqual(expected);
    });

    it('forgets the tap after a moment, and never moves an editor that is already open because of one', () => {
      tapAt('touch', 500, 340);
      vi.advanceTimersByTime(LIFTED_CONTACT_MEMORY_MS + 1);
      const m = mountExpression();
      m.open({ clientX: 500, clientY: 400, centered: true });
      const opened = [m.el.style.left, m.el.style.top];
      expect(distance(500, 340, box(m.el, 200, 40))).toBe(0);
      // A tap beside it while it is open: it waits there to be reached.
      tapAt('touch', 560, 330);
      m.input.updatePosition(500, 400);
      expect([m.el.style.left, m.el.style.top]).toEqual(opened);
    });

    it('is where it always was for a mouse that takes over after the tap', () => {
      tapAt('touch', 510, 370);
      use('mouse', 'pointermove');
      const m = mountExpression();
      m.open({ clientX: 500, clientY: 400 });
      expect([m.el.style.left, m.el.style.top]).toEqual(['516px', '364px']);
    });
  });

  it('follows a finger that is down, and holds still while the field is being edited', () => {
    use('touch', 'pointerdown');
    const m = mountExpression();
    m.open({ clientX: 500, clientY: 400 });
    const opened = box(m.el, 200, 40);
    m.input.updatePosition(500, 300);
    expect(box(m.el, 200, 40).top).toBe(opened.top - 100);

    // Typed into: a palm landing elsewhere must not take the field away.
    const before = [m.el.style.left, m.el.style.top];
    type(m.field, '5');
    m.input.updatePosition(100, 100);
    expect([m.el.style.left, m.el.style.top]).toEqual(before);
  });

  it('waits for a pen above the glass that comes to tap it', () => {
    use('pen', 'pointermove');
    const m = mountExpression();
    m.open({ clientX: 500, clientY: 400 });
    const before = [m.el.style.left, m.el.style.top];
    m.input.updatePosition(500, 385);
    m.input.updatePosition(505, 372);
    expect([m.el.style.left, m.el.style.top]).toEqual(before);
  });

  it('keeps out from under a bottom inset told to it while open', () => {
    use('touch');
    const m = mountExpression();
    m.open({ clientX: 500, clientY: 700 });
    expect(box(m.el, 200, 40).bottom).toBeGreaterThan(468);
    setValueEntryBottomInset(300);
    expect(box(m.el, 200, 40).bottom).toBeLessThanOrEqual(468);
  });

  it('returns to the mouse placement when a mouse takes over', () => {
    use('touch');
    const m = mountExpression();
    m.open({ clientX: 500, clientY: 400 });
    expect(m.el.style.left).not.toBe('516px');
    use('mouse', 'pointermove');
    expect([m.el.style.left, m.el.style.top]).toEqual(['516px', '364px']);
  });
});

describe('expression input: the field and its suggestions', () => {
  it('is a text field that asks for no capitals, no corrections and a Done key', () => {
    const m = mountExpression();
    expect(m.field.type).toBe('text');
    expect(m.field.getAttribute('enterkeyhint')).toBe('done');
    expect(m.field.getAttribute('autocapitalize')).toBe('off');
    expect(m.field.getAttribute('autocorrect')).toBe('off');
    expect(m.field.getAttribute('autocomplete')).toBe('off');
    expect(m.field.getAttribute('spellcheck')).toBe('false');
    // Expressions and names are typed here, and the iOS decimal keypad has no minus.
    expect(m.field.hasAttribute('inputmode')).toBe(false);
  });

  it('has the size it always had for a mouse, and a 16 px font in a wider field for a finger or a pen', () => {
    const m = mountExpression();
    m.open();
    expect(m.field.classList.contains('text-sm')).toBe(true);
    expect(m.field.classList.contains('w-24')).toBe(true);
    expect(m.field.classList.contains('bg-transparent')).toBe(true);
    expect(m.field.classList.contains('text-[16px]')).toBe(false);

    use('pen');
    expect(m.field.classList.contains('text-[16px]')).toBe(true);
    expect(m.field.classList.contains('text-sm')).toBe(false);
    expect(m.field.classList.contains('w-32')).toBe(true);
    expect(m.field.classList.contains('w-24')).toBe(false);
    expect(m.field.classList.contains('h-8')).toBe(true);
    // As tall as the buttons beside it at either density.
    expect(m.field.classList.contains('comfortable:h-11')).toBe(true);

    use('mouse');
    expect(m.field.classList.contains('text-sm')).toBe(true);
    expect(m.field.classList.contains('w-24')).toBe(true);
    expect(m.field.classList.contains('text-[16px]')).toBe(false);
    expect(m.field.classList.contains('h-8')).toBe(false);
    expect(m.field.classList.contains('comfortable:h-11')).toBe(false);
  });

  it('a tap on a suggestion accepts it — Tab without the key — and the field stays open', () => {
    use('touch');
    const m = mountExpression();
    m.open();
    type(m.field, 'w');
    expect(m.rows().map((row) => row.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining('width'), expect.stringContaining('wall')]),
    );
    const wall = m.rows().find((row) => row.textContent!.includes('wall'))!;
    expect(wall.classList.contains('min-h-8')).toBe(true);
    expect(wall.classList.contains('comfortable:min-h-11')).toBe(true);

    m.field.blur();
    const { mousedown } = tap(wall);
    expect(mousedown.defaultPrevented).toBe(true);
    expect(m.field.value).toBe('wall');
    expect(m.commits).toEqual([]);
    expect(m.input.isVisible).toBe(true);
    expect(document.activeElement).toBe(m.field);

    // The rest of the expression, then the confirm button.
    type(m.field, 'wall * 2');
    tap(m.confirm);
    expect(m.commits).toEqual([{ expression: 'wall * 2' }]);
  });

  it('a mouse click on a suggestion commits it, as it always has, on a row of the old height', () => {
    const m = mountExpression();
    m.open();
    type(m.field, 'w');
    const wall = m.rows().find((row) => row.textContent!.includes('wall'))!;
    expect(wall.classList.contains('min-h-8')).toBe(false);
    tap(wall, 'mouse');
    expect(m.commits).toEqual([{ expression: 'wall' }]);
    expect(m.input.isVisible).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('dimension input', () => {
  function mountDimension() {
    const container = makeContainer();
    const input = new DimensionInput(container);
    cleanups.push(() => input.hide());
    const commits: number[] = [];
    const el = container.firstElementChild as HTMLElement;
    size(container.querySelector<HTMLElement>('.dimension-wrapper')!, 160, 40);
    return {
      input,
      el,
      commits,
      field: container.querySelector<HTMLInputElement>('.dimension-input')!,
      confirm: container.querySelector<HTMLButtonElement>('[data-entry-action="confirm"]')!,
      cancel: container.querySelector<HTMLButtonElement>('[data-entry-action="cancel"]')!,
      open: (intent?: 'readout' | 'edit') => input.show(
        'Distance', 40, 500, 400, (value) => { commits.push(value); }, intent ? { intent } : undefined,
      ),
    };
  }

  it('is unchanged for a mouse: no buttons, the old place, the old size, the focus', () => {
    const m = mountDimension();
    m.open();
    expect(m.confirm.classList.contains('hidden')).toBe(true);
    expect(m.cancel.classList.contains('hidden')).toBe(true);
    expect([m.el.style.left, m.el.style.top]).toEqual(['516px', '364px']);
    expect(m.field.classList.contains('w-16')).toBe(true);
    expect(m.field.classList.contains('text-sm')).toBe(true);
    expect(document.activeElement).toBe(m.field);
    expect(m.field.hasAttribute('inputmode')).toBe(false);
  });

  it('shows a finger and a pen its buttons and a 16 px field, clear of the contact', () => {
    for (const kind of ['touch', 'pen'] as const) {
      use(kind);
      const m = mountDimension();
      m.open();
      expect(m.confirm.classList.contains('hidden'), kind).toBe(false);
      expect(m.cancel.classList.contains('hidden'), kind).toBe(false);
      expect(m.field.classList.contains('text-[16px]'), kind).toBe(true);
      expect(m.field.getAttribute('enterkeyhint')).toBe('done');
      // Its own numpad types (value-keypad.test.ts): the device's keyboard stays down.
      expect(m.field.getAttribute('inputmode')).toBe('none');
      expect(distance(500, 400, box(m.el, 160, 40)), kind).toBeGreaterThanOrEqual(12);
    }
  });

  it('asks a question only typing answers, so it takes the focus under a finger too — unless opened as a readout', () => {
    use('touch');
    const asked = mountDimension();
    asked.open();
    expect(document.activeElement).toBe(asked.field);
    asked.input.hide();

    const readout = mountDimension();
    readout.open('readout');
    expect(document.activeElement).not.toBe(readout.field);
  });

  it('confirm does what Enter does', () => {
    use('touch');
    const m = mountDimension();
    m.open();
    type(m.field, '120.5');
    tap(m.confirm);
    key(m.field, 'Enter');
    expect(m.commits).toEqual([120.5, 120.5]);

    // Nothing to commit in a value that is not a positive number.
    type(m.field, '-3');
    tap(m.confirm);
    expect(m.commits).toHaveLength(2);
  });

  it('cancel gives the keys back, as Escape does, and sends the owner the Escape that closes the input', () => {
    use('touch');
    const m = mountDimension();
    m.open();
    type(m.field, '120.5');
    const escapes: EventTarget[] = [];
    const listen = (e: KeyboardEvent) => {
      if (e.key === 'Escape') escapes.push(e.target!);
    };
    window.addEventListener('keydown', listen);
    cleanups.push(() => window.removeEventListener('keydown', listen));

    tap(m.cancel);
    expect(document.activeElement).not.toBe(m.field);
    expect(escapes).toEqual([document.body]);
    expect(m.commits).toEqual([]);
    // The field resumes live updates.
    m.input.updateValue(77);
    expect(m.field.value).toBe('77');
  });

  it('keeps a typed value against an outside tap of a finger or a pen, never of a mouse', () => {
    const m = mountDimension();
    m.open();
    type(m.field, '50');
    expect(m.input.keepsTypedValueOn(new PointerEvent('pointerdown', { pointerType: 'pen' }))).toBe(true);
    expect(m.input.keepsTypedValueOn(new PointerEvent('pointerdown', { pointerType: 'mouse' }))).toBe(false);
    expect(m.input.containsElement(m.confirm)).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe('coordinate pill', () => {
  function mountPill(numericOnly = false) {
    const container = makeContainer();
    const input = new PointInput(container);
    cleanups.push(() => input.destroy());
    const commits: PointCommit[] = [];
    input.show({ value: [10, 20], variables: VARS, numericOnly, onCommit: (result) => { commits.push(result); } });
    return {
      input,
      container,
      commits,
      x: container.querySelector<HTMLInputElement>('.point-input-x')!,
      y: container.querySelector<HTMLInputElement>('.point-input-y')!,
      open: container.querySelector<HTMLButtonElement>('[data-entry-action="open"]')!,
      confirm: container.querySelector<HTMLButtonElement>('[data-entry-action="confirm"]')!,
      cancel: container.querySelector<HTMLButtonElement>('[data-entry-action="cancel"]')!,
      rows: () => Array.from(container.querySelectorAll<HTMLElement>('.point-dropdown [data-idx]')),
    };
  }

  const shown = (button: HTMLElement) => !button.classList.contains('hidden');

  it('is unchanged for a mouse: no buttons, the old field size, no focus until a key', () => {
    const m = mountPill();
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([false, false, false]);
    expect(m.x.classList.contains('w-14')).toBe(true);
    expect(m.x.classList.contains('text-sm')).toBe(true);
    expect(m.input.isFocused).toBe(false);
    type(m.x, '5');
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([false, false, false]);
  });

  it('shows a finger or a pen the key that opens it, where a keyboard types one', () => {
    const m = mountPill();
    use('pen', 'pointermove');
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([true, false, false]);
    expect(m.open.getAttribute('aria-label')).toBe('Type the coordinates');
    expect(m.open.classList.contains('min-h-8')).toBe(true);
    expect(m.open.classList.contains('comfortable:min-h-11')).toBe(true);

    tap(m.open, 'pen');
    // What Tab does: X has the focus, with the live value selected.
    expect(document.activeElement).toBe(m.x);
    expect(m.x.hasAttribute('data-value-selected')).toBe(true);
    expect(m.x.selectionStart).toBe(m.x.selectionEnd);
    expect(m.input.isFocused).toBe(true);
    expect(m.x.value).toBe('10');
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([false, true, true]);

    use('mouse', 'pointermove');
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([false, false, false]);
  });

  it('confirm is Enter: it pins X and moves to Y, then commits the point', () => {
    use('touch');
    const m = mountPill();
    tap(m.open);
    // From before the first character: Android starts its keyboard afresh when this changes.
    expect(m.x.getAttribute('enterkeyhint')).toBe('next');
    type(m.x, '100');
    expect(m.x.getAttribute('enterkeyhint')).toBe('next');
    tap(m.confirm);
    expect(document.activeElement).toBe(m.y);
    expect(m.input.getLocks()).toEqual({ x: 100, y: null });
    expect(m.commits).toEqual([]);

    type(m.y, '103');
    expect(m.y.getAttribute('enterkeyhint')).toBe('done');
    tap(m.confirm);
    expect(m.commits).toHaveLength(1);
    expect(m.commits[0].value).toEqual([100, 103]);
    expect(m.commits[0].typed).toBe(true);
    expect(m.input.isVisible).toBe(false);
  });

  it('confirm with nothing typed places the live point, as Enter does', () => {
    use('touch');
    const m = mountPill();
    tap(m.open);
    tap(m.confirm);
    expect(m.commits).toHaveLength(1);
    expect(m.commits[0].value).toEqual([10, 20]);
    expect(m.commits[0].typed).toBe(false);
  });

  it('a tap on the other field moves there as Tab does: the axis left is pinned', () => {
    use('touch');
    const m = mountPill();
    tap(m.open);
    type(m.x, '100');
    m.y.focus(); // the tap on Y
    expect(m.input.getLocks()).toEqual({ x: 100, y: null });
    type(m.y, '103');
    tap(m.confirm);
    expect(m.commits).toHaveLength(1);
    expect(m.commits[0].value).toEqual([100, 103]);
  });

  it('a tap on the other field leaves a value that does not classify where it is, with its error', () => {
    use('touch');
    const m = mountPill(true);
    tap(m.open);
    type(m.x, 'abc');
    m.y.focus();
    expect(document.activeElement).toBe(m.x);
    expect(m.container.querySelector('.point-error')!.classList.contains('hidden')).toBe(false);
  });

  it('with a mouse a click on the other field pins nothing, as before', () => {
    const m = mountPill();
    type(m.x, '100');
    m.y.focus();
    expect(m.input.getLocks()).toEqual({ x: null, y: null });
  });

  it('cancel is Escape: the pill is a live readout again, and the key goes on to the tool', () => {
    use('touch');
    const m = mountPill();
    const escapes = vi.fn();
    window.addEventListener('keydown', escapes);
    cleanups.push(() => window.removeEventListener('keydown', escapes));
    tap(m.open);
    type(m.x, '100');
    tap(m.cancel);
    expect(escapes).toHaveBeenCalledTimes(1);
    expect(m.input.hasInput).toBe(false);
    expect(m.input.isFocused).toBe(false);
    expect(m.x.value).toBe('10');
    expect(m.input.isVisible).toBe(true);
    expect([shown(m.open), shown(m.confirm), shown(m.cancel)]).toEqual([true, false, false]);
  });

  it('a tap on a suggestion fills the name in and pins nothing; the mouse click pins, as before', () => {
    use('touch');
    const byTap = mountPill();
    tap(byTap.open);
    type(byTap.x, 'wi');
    const row = byTap.rows().find((r) => r.textContent!.includes('width'))!;
    expect(row.classList.contains('min-h-8')).toBe(true);
    tap(row);
    expect(byTap.x.value).toBe('width');
    expect(byTap.input.getLocks()).toEqual({ x: null, y: null });
    expect(document.activeElement).toBe(byTap.x);
    byTap.input.destroy();

    use('mouse');
    const byClick = mountPill();
    type(byClick.x, 'wi');
    tap(byClick.rows().find((r) => r.textContent!.includes('width'))!, 'mouse');
    expect(byClick.input.getLocks()).toEqual({ x: 50, y: null });
  });

  it('has fields that ask for no capitals and no corrections, 16 px for a finger', () => {
    use('touch');
    const m = mountPill();
    for (const field of [m.x, m.y]) {
      expect(field.type).toBe('text');
      expect(field.getAttribute('autocapitalize')).toBe('off');
      expect(field.getAttribute('autocorrect')).toBe('off');
      expect(field.getAttribute('autocomplete')).toBe('off');
      expect(field.getAttribute('spellcheck')).toBe('false');
      expect(field.hasAttribute('inputmode')).toBe(false);
      expect(field.classList.contains('text-[16px]')).toBe(true);
      expect(field.classList.contains('w-20')).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------

describe('dialog expression field', () => {
  function mountField() {
    const el = document.createElement('input');
    el.type = 'number';
    el.className = 'input input-sm';
    el.value = '25';
    const container = makeContainer();
    container.appendChild(el);
    const field = new ExpressionField(el);
    field.setVariables(VARS);
    cleanups.push(() => field.destroy());
    return { el, field };
  }

  it('asks for no capitals, no corrections and a Done key, and stays a text field', () => {
    const { el } = mountField();
    expect(el.type).toBe('text');
    expect(el.getAttribute('enterkeyhint')).toBe('done');
    expect(el.getAttribute('autocapitalize')).toBe('off');
    expect(el.getAttribute('autocorrect')).toBe('off');
    expect(el.hasAttribute('inputmode')).toBe(false);
  });

  it('has a 16 px font by the time a finger or a pen gives it the focus, and the dialog\'s own for a mouse', () => {
    const { el } = mountField();
    el.focus();
    expect(el.style.fontSize).toBe('');
    el.blur();

    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', pointerId: 7 }));
    expect(el.style.fontSize).toBe('16px');
    lift('touch');
    el.blur();

    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', pointerId: 1 }));
    expect(el.style.fontSize).toBe('');
  });

  it('a tap on a suggestion fills it in, on a row 32 px tall', () => {
    use('touch');
    const { el } = mountField();
    type(el, 'wi');
    const row = Array.from(document.body.querySelectorAll<HTMLElement>('[data-idx]'))
      .find((r) => r.textContent!.includes('width'))!;
    expect(row.classList.contains('min-h-8')).toBe(true);
    tap(row);
    expect(el.value).toBe('width');
  });
});

// The P beside a field (`param()`): 20 px for a mouse, 32 for a finger, and
// under the comfortable density 32 and 44. One size class of each kind at a
// time, so the stylesheet's order never decides between two.
describe('the parameter toggle beside a field', () => {
  const sizes = (button: HTMLElement) => [...button.classList].filter((name) => /(^|:)(w|h|size)-\d+$/.test(name)).sort();

  it('is sized for the pointer in use at either density, by one class each', async () => {
    const { sizeEntryToggle } = await import('../src/ui/value-entry-touch');
    const button = document.createElement('button');
    button.className = 'w-5 h-5 comfortable:size-8 rounded';
    sizeEntryToggle(button, true);
    expect(sizes(button)).toEqual(['comfortable:size-11', 'h-8', 'w-8']);
    sizeEntryToggle(button, false);
    expect(sizes(button)).toEqual(['comfortable:size-8', 'h-5', 'w-5']);
    // One that was written without the density's size gets it too.
    const bare = document.createElement('button');
    bare.className = 'w-5 h-5';
    sizeEntryToggle(bare, false);
    expect(sizes(bare)).toEqual(['comfortable:size-8', 'h-5', 'w-5']);
  });

  it('the coordinate pill is a chip of the status row: 44 px under the comfortable density, with nothing around its fields', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    new PointInput(container);
    const wrapper = container.querySelector<HTMLElement>('.point-wrapper')!;
    expect(wrapper.classList.contains('comfortable:h-11')).toBe(true);
    expect(wrapper.classList.contains('comfortable:py-0')).toBe(true);
    // Compact, it keeps the padding it had.
    expect(wrapper.classList.contains('py-1')).toBe(true);
    container.remove();
  });
});
