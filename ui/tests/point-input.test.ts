// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { PointInput, PointCommit } from '../src/ui/point-input';
import { VariableInfo } from '../src/ui/expression-core';

// jsdom does not implement scrollIntoView; the dropdown calls it when a
// suggestion is highlighted.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => {};
});

const VARS: VariableInfo[] = [
  { name: 'width', initializer: '50' },
  { name: 'plate', initializer: 'extrude(10)', numeric: false },
];

type Harness = {
  input: PointInput;
  container: HTMLElement;
  x: HTMLInputElement;
  y: HTMLInputElement;
  commits: PointCommit[];
};

// The suite runs with isolate: false — destroy every pill so its
// viewportChrome subscription doesn't fire in later test files.
const mounted: Harness[] = [];
afterEach(() => {
  for (const h of mounted) {
    h.input.destroy();
    h.container.remove();
  }
  mounted.length = 0;
});

function mount(opts: {
  value?: [number, number];
  variables?: VariableInfo[];
  numericOnly?: boolean;
} = {}): Harness {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const input = new PointInput(container);
  const commits: PointCommit[] = [];
  input.show({
    value: opts.value ?? [10, 20],
    variables: opts.variables ?? VARS,
    numericOnly: opts.numericOnly,
    onCommit: (r) => commits.push(r),
  });
  const harness: Harness = {
    input,
    container,
    x: container.querySelector('.point-input-x')!,
    y: container.querySelector('.point-input-y')!,
    commits,
  };
  mounted.push(harness);
  return harness;
}

function type(field: HTMLInputElement, text: string): void {
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function key(field: HTMLInputElement, k: string): void {
  field.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
}

describe('PointInput readout', () => {
  it('shows the live cursor position in both fields', () => {
    const h = mount({ value: [10.004, 20.5] });
    expect(h.x.value).toBe('10');
    expect(h.y.value).toBe('20.5');
  });

  it('tracks the cursor until a field is typed into', () => {
    const h = mount({ value: [10, 20] });
    h.input.updateValue([33, 44]);
    expect(h.x.value).toBe('33');
    expect(h.y.value).toBe('44');

    type(h.x, '100');
    h.input.updateValue([55, 66]);
    expect(h.x.value).toBe('100');
    expect(h.y.value).toBe('66');
  });
});

describe('PointInput commit', () => {
  it('places an exact point when both axes are typed', () => {
    const h = mount();
    type(h.x, '100');
    key(h.x, 'Tab');
    type(h.y, '103');
    key(h.y, 'Enter');

    expect(h.commits).toHaveLength(1);
    expect(h.commits[0].xExpr).toBe('100');
    expect(h.commits[0].yExpr).toBe('103');
    expect(h.commits[0].value).toEqual([100, 103]);
    expect(h.commits[0].typed).toBe(true);
    expect(h.input.isVisible).toBe(false);
  });

  it('never rounds a typed value', () => {
    const h = mount({ value: [1.239, 2.341] });
    type(h.x, '123.456');
    key(h.x, 'Tab');
    key(h.y, 'Enter');

    const pick = h.commits[0];
    expect(pick.xExpr).toBe('123.456');
    // The untyped axis still comes from the cursor, rounded to drawing precision.
    expect(pick.yExpr).toBe('2.34');
  });

  it('places at the cursor when Enter is pressed with nothing typed', () => {
    const h = mount({ value: [7, 8] });
    h.x.focus();
    key(h.x, 'Enter');

    expect(h.commits).toHaveLength(1);
    expect(h.commits[0].value).toEqual([7, 8]);
    expect(h.commits[0].typed).toBe(false);
  });
});

describe('PointInput axis lock', () => {
  it('pins one axis and leaves the other on the cursor', () => {
    const h = mount({ value: [10, 20] });
    type(h.x, '100');
    key(h.x, 'Tab');

    // Pinning alone must not commit — the click does.
    expect(h.commits).toHaveLength(0);
    expect(h.input.getLocks()).toEqual({ x: 100, y: null });

    const pick = h.input.resolvePick([42, 97.126]);
    expect(pick.xExpr).toBe('100');
    expect(pick.yExpr).toBe('97.13');
    expect(pick.value).toEqual([100, 97.13]);
  });

  it('pins via Enter and moves focus to the free axis', () => {
    const h = mount();
    type(h.x, '100');
    key(h.x, 'Enter');

    expect(h.commits).toHaveLength(0);
    expect(document.activeElement).toBe(h.y);
    expect(h.input.getLocks().x).toBe(100);
  });

  it('resolves an arithmetic expression over variables for the lock', () => {
    const h = mount();
    type(h.x, 'width / 2');
    key(h.x, 'Tab');

    expect(h.input.getLocks().x).toBe(25);
    const pick = h.input.resolvePick([1, 2]);
    expect(pick.xExpr).toBe('width / 2');
    expect(pick.value).toEqual([25, 2]);
  });

  it('reports no lock for an axis whose value is not statically resolvable', () => {
    const h = mount();
    // `plate` holds a feature result, so the expression has no numeric value.
    type(h.x, 'plate * 2');
    key(h.x, 'Tab');

    // The expression is still committed, it just cannot drive a guide line.
    expect(h.input.getLocks().x).toBeNull();
    expect(h.input.resolvePick([1, 2]).xExpr).toBe('plate * 2');
  });
});

describe('PointInput variables', () => {
  it('uses an existing variable as the coordinate expression', () => {
    const h = mount();
    type(h.x, 'width');
    key(h.x, 'Tab');

    const pick = h.input.resolvePick([1, 2]);
    expect(pick.xExpr).toBe('width');
    expect(pick.newVariables).toEqual([]);
    expect(h.input.getLocks().x).toBe(50);
  });

  it('accepts the highlighted suggestion and advances on Tab', () => {
    const h = mount();
    type(h.x, 'wid');
    key(h.x, 'Tab');

    expect(h.x.value).toBe('width');
    expect(h.input.getLocks().x).toBe(50);
    expect(document.activeElement).toBe(h.y);
  });

  it('hides non-numeric bindings from the suggestions', () => {
    const h = mount();
    type(h.x, 'pla');
    // `plate` holds a feature result, not a value — it stays out of the list
    // even though it matches. Only the "declare pla" offer is left.
    expect(h.container.querySelector('.point-dropdown')!.textContent).not.toContain('plate');
  });

  it('chips the new-variable offer by the pill\'s own P toggle', () => {
    const h = mount();
    type(h.x, 'cx');
    const chips = () => Array.from(h.container.querySelectorAll('.point-dropdown [data-idx]'))
      .map((row) => row.firstElementChild?.textContent);
    // The pill's toggle opens off: the offer to declare `cx` is a plain variable.
    expect(chips()).toEqual(['V']);

    h.container.querySelector('.point-param-btn')!
      .dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(chips()).toEqual(['P']);
  });

  it('hides the P toggle while the dropdown matches the bare name', () => {
    const h = mount();
    const toggle = h.container.querySelector('.point-param-wrap')!;
    // `w` is fresh, but `width` is on offer for it.
    type(h.x, 'w');
    expect(toggle.classList.contains('hidden')).toBe(true);

    type(h.x, 'cx');
    expect(toggle.classList.contains('hidden')).toBe(false);
  });

  it('answers with P for the field typed into, not for the one just left', () => {
    const h = mount();
    const toggle = h.container.querySelector('.point-param-wrap')!;
    type(h.x, 'cx = 5');
    expect(toggle.classList.contains('hidden')).toBe(false);
    key(h.x, 'Tab');
    expect(document.activeElement).toBe(h.y);
    expect(toggle.classList.contains('hidden')).toBe(true);
  });

  it('takes P away once the name it would declare turns out to exist', () => {
    const h = mount({ variables: [] });
    const toggle = h.container.querySelector('.point-param-wrap')!;
    type(h.x, 'depth');
    expect(toggle.classList.contains('hidden')).toBe(false);
    h.input.setVariables([{ name: 'depth', initializer: '3' }]);
    expect(toggle.classList.contains('hidden')).toBe(true);
  });

  it('declares a new variable per axis', () => {
    const h = mount();
    type(h.x, 'cx = 100');
    key(h.x, 'Tab');
    type(h.y, 'cy = 103');
    key(h.y, 'Enter');

    const pick = h.commits[0];
    expect(pick.xExpr).toBe('cx');
    expect(pick.yExpr).toBe('cy');
    expect(pick.newVariables).toEqual([
      { name: 'cx', initializer: '100' },
      { name: 'cy', initializer: '103' },
    ]);
  });

  it('refuses a name that is already defined and keeps the pill open', () => {
    const h = mount();
    type(h.x, 'width = 10');
    key(h.x, 'Enter');

    expect(h.commits).toHaveLength(0);
    expect(h.input.isVisible).toBe(true);
    expect(h.container.querySelector('.point-error')!.textContent)
      .toContain("'width' is already defined");
  });

  it('rejects non-numeric text when numericOnly is set', () => {
    const h = mount({ numericOnly: true });
    type(h.x, 'width');
    key(h.x, 'Enter');

    expect(h.commits).toHaveLength(0);
    expect(h.container.querySelector('.point-error')!.textContent)
      .toContain('numeric');
  });
});

describe('PointInput keyboard entry', () => {
  it('opens the X field on a digit and seeds it with that keystroke', () => {
    const h = mount();
    const consumed = h.input.handleTriggerKey(
      new KeyboardEvent('keydown', { key: '1', cancelable: true }),
    );

    expect(consumed).toBe(true);
    expect(document.activeElement).toBe(h.x);
    expect(h.x.value).toBe('1');
  });

  // Coordinates are expressions, so a variable name has to be typeable
  // straight in — not only digits.
  it.each(['-', '.', 'w', 'c'])('opens on %s', (k) => {
    const h = mount();
    expect(h.input.handleTriggerKey(new KeyboardEvent('keydown', { key: k, cancelable: true })))
      .toBe(true);
    expect(h.x.value).toBe(k);
  });

  it('leaves Space and the bare modifiers alone', () => {
    // Space cycles the polyline mode; the modifiers drive ortho overrides.
    for (const key of [' ', 'Shift', 'Control', 'Meta', 'Alt']) {
      const h = mount();
      expect(h.input.handleTriggerKey(new KeyboardEvent('keydown', { key }))).toBe(false);
    }
  });

  it('ignores modifier chords, repeats and non-printable keys', () => {
    const h = mount();
    const ignored = [
      new KeyboardEvent('keydown', { key: '1', ctrlKey: true }),
      new KeyboardEvent('keydown', { key: '1', repeat: true }),
      new KeyboardEvent('keydown', { key: 'Enter' }),
      new KeyboardEvent('keydown', { key: 'ArrowLeft' }),
      new KeyboardEvent('keydown', { key: 'F2' }),
    ];
    for (const e of ignored) {
      expect(h.input.handleTriggerKey(e)).toBe(false);
    }
    expect(document.activeElement).not.toBe(h.x);
  });

  it('yields to another focused field', () => {
    const h = mount();
    const other = document.createElement('input');
    document.body.appendChild(other);
    const e = new KeyboardEvent('keydown', { key: '1', cancelable: true });
    Object.defineProperty(e, 'target', { value: other });

    expect(h.input.handleTriggerKey(e)).toBe(false);
  });
});

describe('PointInput escape', () => {
  it('drops typing and locks on the first press, then declines the second', () => {
    const h = mount({ value: [10, 20] });
    type(h.x, '100');
    key(h.x, 'Tab');

    expect(h.input.handleEscape()).toBe(true);
    expect(h.input.getLocks()).toEqual({ x: null, y: null });
    expect(h.input.isVisible).toBe(true);
    expect(h.x.value).toBe('10');

    // Clean pill: the tool gets the Escape instead.
    expect(h.input.handleEscape()).toBe(false);
  });
});

describe('PointInput late variable list', () => {
  // The tool's scope read queues behind a recompute (a parameter edit just
  // triggered one), so the pill opens with no list and the read lands while
  // the user is already typing a name.
  it('completes a name typed before the variables arrived', () => {
    const h = mount({ variables: [] });
    type(h.x, 'wi');
    const rows = () => Array.from(h.container.querySelectorAll('[data-idx]'), (el) => el.textContent);
    expect(rows().some((r) => r?.includes('width'))).toBe(false);

    h.input.setVariables(VARS);

    expect(rows().some((r) => r?.includes('width'))).toBe(true);
  });

  it('is inert while the pill is hidden', () => {
    const h = mount({ variables: [] });
    h.input.hide();
    h.input.setVariables(VARS);
    expect(h.container.querySelectorAll('[data-idx]')).toHaveLength(0);
  });
});

// The status row keeps to the scene in tablet mode (bottom-right-row.ts): the
// pill has P only while it can be used, and nothing in it moves when P comes.
// jsdom lays nothing out: these keep the classes that do it.
describe('PointInput in tablet mode', () => {
  const wrapOf = (h: Harness) => h.container.querySelector('.point-param-wrap')!;
  /** The width a field has in tablet mode while it keeps P's room, or null. */
  const room = (field: HTMLInputElement) => [...field.classList].find((name) => name.startsWith('tablet:w-')) ?? null;
  const TOUCH_ROOM = 'tablet:w-[calc(5rem+0.375rem+2.75rem)]';
  const MOUSE_ROOM = 'tablet:w-[calc(3.5rem+0.375rem+2rem)]';

  function use(kind: 'mouse' | 'touch'): void {
    for (const name of ['pointerdown', 'pointerup']) {
      window.dispatchEvent(new PointerEvent(name, {
        bubbles: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: -5000, clientY: -5000,
      }));
    }
  }

  afterEach(() => use('mouse'));

  it('hides P by a class that wins over the wrap\'s own display', () => {
    const h = mount();
    expect(wrapOf(h).classList.contains('tablet:hidden')).toBe(true);
    type(h.x, 'cx = 5');
    expect(wrapOf(h).classList.contains('tablet:hidden')).toBe(false);
    type(h.x, '5');
    expect(wrapOf(h).classList.contains('tablet:hidden')).toBe(true);
  });

  it('keeps P\'s room in the field typed into, and puts P there', () => {
    use('touch');
    const h = mount();
    // A live readout keeps none.
    expect([room(h.x), room(h.y)]).toEqual([null, null]);

    type(h.x, '-123.45');
    expect([room(h.x), room(h.y)]).toEqual([TOUCH_ROOM, null]);
    type(h.x, 'cx = 5');
    expect([room(h.x), room(h.y)]).toEqual([null, null]);
    // Between the X field and the Y label.
    expect(wrapOf(h).classList.contains('tablet:order-1')).toBe(true);
    expect(wrapOf(h).classList.contains('tablet:order-2')).toBe(false);

    type(h.y, '7');
    expect([room(h.x), room(h.y)]).toEqual([null, TOUCH_ROOM]);
    type(h.y, 'cy = 7');
    expect([room(h.x), room(h.y)]).toEqual([null, null]);
    // After the Y field, before cancel and confirm.
    expect(wrapOf(h).classList.contains('tablet:order-2')).toBe(true);
    expect(wrapOf(h).classList.contains('tablet:order-1')).toBe(false);
    const second = [...h.container.querySelectorAll('.point-wrapper > *')].filter((el) => el.classList.contains('tablet:order-2'));
    expect(second.map((el) => el.classList.contains('point-param-wrap') ? 'P' : (el as HTMLElement).dataset.entryAction ?? el.textContent ?? ''))
      .toEqual(['Y', '', 'P', 'cancel', 'confirm']);
  });

  it('sizes the room for the pointer in use, and keeps none where P never comes', () => {
    const h = mount();
    type(h.x, '5');
    expect(room(h.x)).toBe(MOUSE_ROOM);
    use('touch');
    expect(room(h.x)).toBe(TOUCH_ROOM);
    key(h.x, 'Escape');
    expect(room(h.x)).toBeNull();

    const numbers = mount({ numericOnly: true });
    type(numbers.x, '5');
    expect(room(numbers.x)).toBeNull();
  });

  it('says on the pill what a hand is doing with it, for the row to make room by', () => {
    const h = mount();
    const pill = h.container.querySelector<HTMLElement>('[data-ref="point-input"]')!;
    type(h.x, '5');
    // A mouse has none of the pill's buttons and needs no room for them.
    expect(pill.dataset.byHand).toBeUndefined();
    use('touch');
    expect(pill.dataset.byHand).toBe('typing');
    key(h.x, 'Escape');
    expect(pill.dataset.byHand).toBe('readout');
    h.input.hide();
    expect(pill.dataset.byHand).toBeUndefined();
  });
});
