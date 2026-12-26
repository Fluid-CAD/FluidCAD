// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TouchChips } from '../src/interactive/touch-chips';
import type { PointerKind } from '../src/input/pointer-kind';

// The on-screen twins of a tool's keys. A keyboard's user must never see
// them; a finger's or a pen's must, exactly while the keys would work.

function pointer(type: string, kind: PointerKind): PointerEvent {
  return new PointerEvent(type, { bubbles: true, pointerType: kind, pointerId: 1 });
}

const rows: TouchChips[] = [];

function makeRow() {
  const presses: string[] = [];
  const row = new TouchChips(document.body, [
    { id: 'snap', label: 'Snap', ariaLabel: 'Snap to the grid (holding Shift)', toggle: true, onPress: () => presses.push('snap') },
    { id: 'cancel', label: 'Cancel', ariaLabel: 'Cancel (Escape)', onPress: () => presses.push('cancel') },
  ], { label: 'Test keys' });
  rows.push(row);
  const hidden = () => row.element.classList.contains('hidden');
  return { row, presses, hidden };
}

beforeEach(() => {
  document.body.dispatchEvent(pointer('pointerdown', 'mouse'));
});

// The suite shares one window: leave it believing in a mouse.
afterEach(() => {
  for (const row of rows.splice(0)) row.dispose();
  document.body.dispatchEvent(pointer('pointerdown', 'mouse'));
});

describe('touch chips', () => {
  it('stay hidden under a mouse, needed or not', () => {
    const { row, hidden } = makeRow();
    expect(hidden()).toBe(true);
    row.setNeeded(true);
    expect(hidden()).toBe(true);
    expect(row.isShown).toBe(false);
  });

  it('show while needed AND a finger or a pen is the pointer in use, following it both ways', () => {
    const { row, hidden } = makeRow();
    let placed = 0;
    row.onShow = () => { placed += 1; };
    row.setNeeded(true);

    document.body.dispatchEvent(pointer('pointerdown', 'touch'));
    expect(hidden()).toBe(false);
    expect(placed).toBe(1);

    // The mouse moves: the keyboard is back under the hands.
    document.body.dispatchEvent(pointer('pointermove', 'mouse'));
    expect(hidden()).toBe(true);

    // A pen hovering in is enough, before it presses anything.
    document.body.dispatchEvent(pointer('pointermove', 'pen'));
    expect(hidden()).toBe(false);
    expect(placed).toBe(2);

    row.setNeeded(false);
    expect(hidden()).toBe(true);
    document.body.dispatchEvent(pointer('pointerdown', 'touch'));
    expect(hidden()).toBe(true);
  });

  it('are labelled buttons that run their key\'s code at a tap', () => {
    const { row, presses } = makeRow();
    const snap = row.chip('snap')!;
    const cancel = row.chip('cancel')!;
    expect(snap.tagName).toBe('BUTTON');
    expect(snap.type).toBe('button');
    expect(snap.getAttribute('aria-label')).toBe('Snap to the grid (holding Shift)');
    expect(cancel.getAttribute('aria-label')).toBe('Cancel (Escape)');
    expect(row.element.getAttribute('role')).toBe('toolbar');
    // 32 px tall at the least, whatever the size tokens make of the button,
    // and 44 under the comfortable density, where no chip is narrower than
    // it is tall either.
    for (const chip of [snap, cancel]) {
      expect(chip.className).toMatch(/(^| )h-8\b/);
      expect(chip.className).toMatch(/(^| )min-h-8\b/);
      for (const name of ['comfortable:h-11', 'comfortable:min-h-11', 'comfortable:min-w-11']) {
        expect(chip.classList.contains(name), name).toBe(true);
      }
    }

    snap.click();
    cancel.click();
    expect(presses).toEqual(['snap', 'cancel']);
  });

  it('a latching chip says whether it is on; a plain one has no pressed state', () => {
    const { row } = makeRow();
    const snap = row.chip('snap')!;
    expect(snap.getAttribute('aria-pressed')).toBe('false');
    expect(row.chip('cancel')!.hasAttribute('aria-pressed')).toBe(false);
    row.setPressed('snap', true);
    expect(snap.getAttribute('aria-pressed')).toBe('true');
    expect(snap.classList.contains('btn-primary')).toBe(true);
    row.setPressed('snap', false);
    expect(snap.getAttribute('aria-pressed')).toBe('false');
    expect(snap.classList.contains('btn-primary')).toBe(false);
  });

  it('a press takes no focus from the field beside it', () => {
    const { row } = makeRow();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    row.chip('snap')!.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it('renames a chip whose key means something else now, and still runs the same press', () => {
    const { row, presses } = makeRow();
    const cancel = row.chip('cancel')!;
    row.setLabel('cancel', 'Done', 'End the chain (Escape)');
    expect(cancel.textContent).toBe('Done');
    expect(cancel.getAttribute('aria-label')).toBe('End the chain (Escape)');
    expect(cancel.title).toBe('End the chain (Escape)');
    cancel.click();
    expect(presses).toEqual(['cancel']);
    // The label alone: what it says in full stays.
    row.setLabel('cancel', 'Cancel');
    expect(cancel.textContent).toBe('Cancel');
    expect(cancel.getAttribute('aria-label')).toBe('End the chain (Escape)');
  });

  it('leaves one chip out on request and stops following the pointer once disposed', () => {
    const { row, hidden } = makeRow();
    row.setChipShown('cancel', false);
    expect(row.chip('cancel')!.classList.contains('hidden')).toBe(true);
    row.setChipShown('cancel', true);
    expect(row.chip('cancel')!.classList.contains('hidden')).toBe(false);

    row.setNeeded(true);
    row.dispose();
    expect(row.element.isConnected).toBe(false);
    document.body.dispatchEvent(pointer('pointerdown', 'touch'));
    expect(hidden()).toBe(true);
  });
});
