// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import './dom-reset';
import { DragReadout } from '../src/ui/drag-readout';

// The assembly's bottom pill: a drag's joint value, a refused write's red
// flash — and a tool's standing line (the Move tool's prompt and offsets),
// which a flash covers for its duration and then gives back.

const readouts: DragReadout[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const readout of readouts.splice(0)) readout.dispose();
});

function makeReadout(): { readout: DragReadout; pill: () => HTMLElement; text: () => string } {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const readout = new DragReadout(container);
  readouts.push(readout);
  const pill = () => container.firstElementChild as HTMLElement;
  return { readout, pill, text: () => pill().textContent ?? '' };
}

describe('drag readout', () => {
  it('shows a tool\'s line until hidden', () => {
    const { readout, pill, text } = makeReadout();
    readout.showText('Move', 'Click a vertex of the part to move.');
    expect(pill().classList.contains('hidden')).toBe(false);
    expect(text()).toBe('MoveClick a vertex of the part to move.');
    readout.hide();
    expect(pill().classList.contains('hidden')).toBe(true);
  });

  it('gives the latest line back when a flash runs out', () => {
    vi.useFakeTimers();
    const { readout, pill, text } = makeReadout();
    readout.showText('Move', 'first');
    readout.flashError('base is grounded');
    expect(text()).toBe('base is grounded');
    // Lines arriving under the flash wait for it.
    readout.showText('Move', 'second');
    expect(text()).toBe('base is grounded');
    vi.advanceTimersByTime(2600);
    expect(text()).toBe('Movesecond');
    expect(pill().classList.contains('hidden')).toBe(false);
    expect(pill().classList.contains('border-red-500/70')).toBe(false);
  });

  it('hides after a flash with no line to give back', () => {
    vi.useFakeTimers();
    const { readout, pill } = makeReadout();
    readout.showText('Move', 'prompt');
    readout.hide();
    readout.flashError('refused');
    vi.advanceTimersByTime(2600);
    expect(pill().classList.contains('hidden')).toBe(true);
  });
});
