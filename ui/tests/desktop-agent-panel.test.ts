// @vitest-environment jsdom

// The panel in the place of the agent's, where there can be none.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopAgentPanel } from '../src/ui/desktop-agent-panel';
import { LeftSlot } from '../src/ui/left-slot';

describe('the Agent panel of a page without an agent', () => {
  afterEach(() => document.body.replaceChildren());

  it('says where there is one, and takes turns in the left slot', () => {
    const slot = new LeftSlot();
    const changed = vi.fn();
    const opened: string[] = [];
    const panel = new DesktopAgentPanel(document.body, slot, (url) => opened.push(url), changed);
    const element = document.querySelector<HTMLElement>('[data-role="desktop-agent-panel"]')!;
    expect(element.classList.contains('hidden')).toBe(true);
    panel.toggle();
    expect(panel.isOpen()).toBe(true);
    expect(element.textContent).toContain('only in the desktop version');
    element.querySelector<HTMLElement>('[data-ref="desktop"]')!.click();
    expect(opened).toEqual(['https://fluidcad.io/docs/installation']);

    const other = { close: vi.fn() };
    slot.register(other);
    slot.take(other, { el: document.createElement('div'), minWidth: 100 });
    expect(panel.isOpen()).toBe(false);
    expect(element.classList.contains('hidden')).toBe(true);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});
