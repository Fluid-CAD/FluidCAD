// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { NoteEntryPopover } from '../src/ui/note-entry-popover';

// The small form a note is written in, where the note tool was clicked.

function mount() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const popover = new NoteEntryPopover(container);
  const card = () => container.querySelector<HTMLElement>('[data-ref="note-entry"]');
  const text = () => card()!.querySelector<HTMLTextAreaElement>('[data-ref="text"]')!;
  const key = (name: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
    text().dispatchEvent(event);
    return event;
  };
  return { container, popover, card, text, key };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('NoteEntryPopover', () => {
  it('opens at the click with the text to type in, and answers it on Enter', async () => {
    const { popover, card, text, key } = mount();
    const asked = popover.open({ clientX: 300, clientY: 200 });
    expect(popover.isOpen).toBe(true);
    expect(card()!.style.left).toBe('312px');
    expect(card()!.style.top).toBe('212px');
    expect(document.activeElement).toBe(text());
    text().value = 'BREAK ALL EDGES\n0.5 MAX\n';
    // Shift+Enter is a line break: the field's own.
    expect(key('Enter', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(popover.isOpen).toBe(true);
    expect(key('Enter').defaultPrevented).toBe(true);
    expect(await asked).toBe('BREAK ALL EDGES\n0.5 MAX');
    expect(card()).toBeNull();
  });

  it('answers nothing for an empty text, Escape, Cancel, and a press beside it', async () => {
    const { popover, card, key, container } = mount();
    let asked = popover.open({ clientX: 10, clientY: 10 });
    card()!.querySelector<HTMLButtonElement>('[data-ref="ok"]')!.click();
    expect(await asked).toBeNull();
    asked = popover.open({ clientX: 10, clientY: 10 }, 'DEBURR');
    key('Escape');
    expect(await asked).toBeNull();
    asked = popover.open({ clientX: 10, clientY: 10 }, 'DEBURR');
    card()!.querySelector<HTMLButtonElement>('[data-ref="cancel"]')!.click();
    expect(await asked).toBeNull();
    asked = popover.open({ clientX: 10, clientY: 10 }, 'DEBURR');
    container.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(await asked).toBeNull();
    expect(popover.isOpen).toBe(false);
  });

  it('keeps its keys from the sheet under it, and one form at a time', async () => {
    const { popover, key, container, text } = mount();
    const heard: string[] = [];
    container.addEventListener('keydown', event => heard.push(event.key));
    const first = popover.open({ clientX: 10, clientY: 10 });
    key('d');
    expect(heard).toEqual([]);
    const second = popover.open({ clientX: 20, clientY: 20 }, 'DEBURR');
    expect(await first).toBeNull();
    expect(container.querySelectorAll('[data-ref="note-entry"]')).toHaveLength(1);
    expect(text().value).toBe('DEBURR');
    popover.close('DEBURR');
    expect(await second).toBe('DEBURR');
  });
});
