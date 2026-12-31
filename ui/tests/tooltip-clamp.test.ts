// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipClamp } from '../src/ui/tooltip-clamp';
import { WorkspaceFrame } from '../src/workspace/workspace-frame';
import type { WorkspaceSpec } from '../src/workspace/workspace';

// A toolbar tooltip is centred under its button: a sentence under a button
// by the window's edge ran off it and was cut. It is moved sideways by what
// overhangs, measured as the pointer comes.

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** A wrapper centred on `center` whose tooltip lays out `width` wide. */
function tooltip(center: number, width: number) {
  const wrap = document.createElement('span');
  wrap.className = 'tooltip tooltip-bottom';
  wrap.dataset.tip = 'Undo the last edit of the drawing';
  document.body.appendChild(wrap);
  wrap.getBoundingClientRect = () => ({ left: center - 20, right: center + 20, width: 40, top: 56, bottom: 104, height: 48, x: center - 20, y: 56, toJSON: () => ({}) });
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) => (
    pseudo === '::before' ? { width: `${width}px`, boxSizing: 'border-box', paddingLeft: '8px', paddingRight: '8px' } as CSSStyleDeclaration : real(element, pseudo)
  ));
  return wrap;
}

describe('TooltipClamp', () => {
  it('moves a tooltip that would run off the left edge inside it, and one off the right edge back', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    // Undo, first on the bar: centred on 28, 230 wide, it would start at -87.
    const first = tooltip(28, 230);
    TooltipClamp.attach(first);
    expect('tipClamped' in first.dataset).toBe(true);
    first.dispatchEvent(new Event('pointerenter'));
    expect(first.style.getPropertyValue('--tt-shift')).toBe('95px');
    // The keyboard brings it too.
    const last = tooltip(1420, 200);
    TooltipClamp.attach(last);
    last.dispatchEvent(new Event('focusin'));
    expect(last.style.getPropertyValue('--tt-shift')).toBe('-88px');
  });

  it('leaves a tooltip that fits where daisyUI centres it', () => {
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true });
    const wrap = tooltip(700, 300);
    TooltipClamp.attach(wrap);
    wrap.dispatchEvent(new Event('pointerenter'));
    expect(wrap.style.getPropertyValue('--tt-shift')).toBe('0px');
    expect(TooltipClamp.shift(700, 300, 1440)).toBe(0);
    // Wider than the window: laid from its left edge.
    expect(TooltipClamp.shift(160, 400, 320)).toBe(48);
  });

  it('a workspace\'s toolbar cells are clamped, and styles.css moves the tooltip by the shift measured', () => {
    const spec: WorkspaceSpec = { id: 'paper', title: 'Paper', slot: 'full', commands: [{ id: 'undo', title: 'Undo the last edit of the drawing', label: 'Undo', icon: '<svg></svg>' }] };
    const frame = new WorkspaceFrame(document.body, spec, { toolbar: true });
    const wrap = frame.tools!.querySelector<HTMLElement>('[data-ref="undo"]')!.parentElement!;
    expect(wrap.className).toContain('tooltip tooltip-bottom');
    expect('tipClamped' in wrap.dataset).toBe(true);
    const css = readFileSync(resolve(import.meta.dirname, '../src/styles.css'), 'utf8');
    expect(css).toMatch(/\.tooltip-bottom\[data-tip-clamped\]\[data-tip\]::before\s*\{\s*transform:\s*translateX\(calc\(-50% \+ var\(--tt-shift, 0px\)\)\)/);
  });
});
