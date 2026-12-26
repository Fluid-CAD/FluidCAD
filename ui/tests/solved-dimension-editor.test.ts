// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Double-clicking a dimension opens its value input on the statement's own
// expression. Committed unchanged, that expression rewrites as it stands —
// never as a fresh declaration, however stale the variable list is — and the
// scope read that follows the open lands in the open input, not the next.

vi.mock('../src/api', () => ({
  getDimensionExpression: vi.fn(),
  updateDimensionExpression: vi.fn(),
}));

import { getDimensionExpression, updateDimensionExpression } from '../src/api';
import { SolvedDimensionEditor } from '../src/interactive/solved-dimension-editor';
import { ParamDeclareMode } from '../src/ui/expression-core';
import type { VariableInfo } from '../src/ui/expression-input';

const LOC = { filePath: '/ws/m.fluid.js', line: 9, column: 4 };

function constraint(value = 3) {
  return {
    kind: 'distance',
    value,
    obj: { id: 'c1', sourceLocation: LOC },
    spec: { kind: 'distance' },
  } as never;
}

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

function mount(variables: Deferred<VariableInfo[]>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const editor = new SolvedDimensionEditor(container, () => variables.promise, () => 4);
  const input = () => container.querySelector<HTMLInputElement>('input')!;
  const enter = () => input().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  const paramBtn = () => container.querySelector<HTMLButtonElement>('.expression-param-btn')!;
  return { editor, input, enter, paramBtn };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  ParamDeclareMode.set(true);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('SolvedDimensionEditor', () => {
  it('rewrites the seeded expression as it stands, with no declaration, even before the scope read lands', async () => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: 'wall' });
    const variables = deferred<VariableInfo[]>();
    const { editor, input, enter, paramBtn } = mount(variables);
    expect(editor.show(constraint(), 0, 0)).toBe(true);
    await flush();
    expect(input().value).toBe('wall');
    // Nothing to declare: the P toggle stays out of the way.
    expect(paramBtn().classList.contains('hidden')).toBe(true);

    enter();
    expect(vi.mocked(updateDimensionExpression)).toHaveBeenCalledWith('wall', LOC, 4, undefined, 0, 'distance');
  });

  it('pushes the scope read into the open input, so a just-declared name counts as known', async () => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: 'wall' });
    const variables = deferred<VariableInfo[]>();
    const { editor, input, enter, paramBtn } = mount(variables);
    editor.show(constraint(), 0, 0);
    await flush();
    variables.resolve([{ name: 'wall', initializer: "param('wall', 3)" }]);
    await flush();

    // Retyping the same name — no longer the untouched seed — still resolves
    // to the known variable rather than a declaration.
    input().value = 'wall';
    input().dispatchEvent(new Event('input'));
    expect(paramBtn().classList.contains('hidden')).toBe(true);
    enter();
    expect(vi.mocked(updateDimensionExpression)).toHaveBeenCalledWith('wall', LOC, 4, undefined, 0, 'distance');
  });

  it('still declares a genuinely new name typed over the seed', async () => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: 'wall' });
    const variables = deferred<VariableInfo[]>();
    variables.resolve([{ name: 'wall', initializer: "param('wall', 3)" }]);
    const { editor, input, enter } = mount(variables);
    editor.show(constraint(), 0, 0);
    await flush();

    input().value = 'lip';
    input().dispatchEvent(new Event('input'));
    enter();
    expect(vi.mocked(updateDimensionExpression)).toHaveBeenCalledWith(
      'lip', LOC, 4, { name: 'lip', initializer: "param('lip', 3)" }, 0, 'distance',
    );
  });

  // An ellipse's semi-radius is `radius(el, value, 'x' | 'y')`: the axis
  // string is the last non-array argument, so the scalar sits one earlier
  // (the axis'd-distance rule), and the pill reads RX / RY.
  it('opens an ellipse radius on the scalar before its axis argument', async () => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: 'w / 2' });
    const variables = deferred<VariableInfo[]>();
    const { editor, input, enter } = mount(variables);
    const rx = {
      obj: { id: 'r1', sourceLocation: LOC },
      kind: 'radius',
      spec: { kind: 'radius', a: { entity: 0 }, value: 20, axis: 'x' },
      value: 20,
      status: 'ok',
    } as never;
    expect(SolvedDimensionEditor.constraintTarget(rx)).toMatchObject({ label: 'RX', dimOffset: 1, dimCall: 'radius' });
    expect(editor.show(rx, 0, 0)).toBe(true);
    expect(input().value).toBe('20');
    expect(vi.mocked(getDimensionExpression)).toHaveBeenCalledWith(LOC.line, 1, 'radius');
    await flush();
    expect(input().value).toBe('w / 2');

    enter();
    expect(vi.mocked(updateDimensionExpression)).toHaveBeenCalledWith('w / 2', LOC, 4, undefined, 1, 'radius');
  });
});

// The editor under a finger or a pen. It is opened by asking for a
// dimension's value, so it takes the focus (and the on-screen keyboard) for
// them too; and a value they have typed is answered by the input's own two
// buttons, not lost to a tap beside it. A mouse's editor is as it was.
describe('SolvedDimensionEditor — a finger, a pen and a mouse', () => {
  function pointerDown(kind: 'mouse' | 'touch' | 'pen', target: EventTarget = document.body): void {
    target.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerType: kind, pointerId: 7, isPrimary: true, clientX: -5000, clientY: -5000,
    }));
  }

  function typeInto(field: HTMLInputElement, text: string): void {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // The suite shares one window: leave it believing in a mouse.
  afterEach(() => {
    pointerDown('mouse', window);
  });

  it.each(['mouse', 'touch', 'pen'] as const)('opens focused for a %s: the value was asked for', async (kind) => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: null as never });
    const { editor, input } = mount(deferred<VariableInfo[]>());
    pointerDown(kind, window);
    editor.show(constraint(), 0, 0);
    await flush();
    expect(document.activeElement).toBe(input());
    editor.hide();
  });

  it.each(['touch', 'pen'] as const)('keeps a typed value open through a %s tap outside, and closes an untouched one', async (kind) => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: null as never });
    const { editor, input } = mount(deferred<VariableInfo[]>());
    pointerDown(kind, window);
    editor.show(constraint(), 0, 0);
    await flush();
    typeInto(input(), '12');
    pointerDown(kind);
    expect(editor.isVisible).toBe(true);
    expect(input().value).toBe('12');
    editor.hide();

    // Nothing typed: the tap outside dismisses, as it did.
    editor.show(constraint(), 0, 0);
    await flush();
    pointerDown(kind);
    expect(editor.isVisible).toBe(false);
  });

  it('closes on a mouse press outside, typed value or not, and stays open for a press inside', async () => {
    vi.mocked(getDimensionExpression).mockResolvedValue({ expression: null as never });
    const { editor, input } = mount(deferred<VariableInfo[]>());
    pointerDown('mouse', window);
    editor.show(constraint(), 0, 0);
    await flush();
    typeInto(input(), '12');
    pointerDown('mouse', input());
    expect(editor.isVisible).toBe(true);
    pointerDown('mouse');
    expect(editor.isVisible).toBe(false);
  });
});
