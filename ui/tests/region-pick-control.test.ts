// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RegionPickControl } from '../src/interactive/create-feature/region-pick-control';
import { SketchSlotControl } from '../src/interactive/create-feature/sketch-slot';
import './dom-reset';

// The region row under a profile slot: a hint that a region can be clicked
// while the regions answer the pointer, the pick count with its ✕ once
// anything is picked, and nothing at all while there is neither.

function make() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const control = new RegionPickControl(host);
  return { host, control };
}

function text(host: HTMLElement): string {
  return [...host.querySelectorAll<HTMLElement>('span, button')]
    .filter(el => el.children.length === 0 && !el.closest('.hidden'))
    .map(el => el.textContent?.trim())
    .filter(t => t)
    .join(' ');
}

describe('RegionPickControl', () => {
  it('shows nothing until the regions answer the pointer or a pick exists', () => {
    const { host, control } = make();
    expect(host.classList.contains('hidden')).toBe(true);
    control.setState({ count: 0, live: true });
    expect(host.classList.contains('hidden')).toBe(false);
    expect(text(host)).toBe('Click a region to build only it');
  });

  it('counts the picks with a ✕ in place of the hint', () => {
    const { host, control } = make();
    control.setState({ count: 2, live: true });
    expect(text(host)).toBe('2 regions ✕');
    control.setState({ count: 1, live: true });
    expect(text(host)).toBe('1 region ✕');
  });

  it('keeps the count reachable while the regions cannot be clicked', () => {
    const { host, control } = make();
    control.setState({ count: 3, live: false });
    expect(host.classList.contains('hidden')).toBe(false);
    expect(text(host)).toBe('3 regions ✕');
  });

  it('reports the ✕', () => {
    const { host, control } = make();
    let cleared = 0;
    control.onClear = () => cleared++;
    control.setState({ count: 1, live: true });
    host.querySelector('button')!.click();
    expect(cleared).toBe(1);
  });
});

describe('SketchSlotControl regions row', () => {
  it('mounts the row only for the slots that opt in', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const plain = new SketchSlotControl(host);
    expect(plain.regions).toBeNull();

    const withRegions = document.createElement('div');
    document.body.appendChild(withRegions);
    const slot = new SketchSlotControl(withRegions, { regions: true });
    expect(slot.regions).not.toBeNull();
    slot.regions!.setState({ count: 0, live: true });
    expect(withRegions.textContent).toContain('Click a region');
  });
});
