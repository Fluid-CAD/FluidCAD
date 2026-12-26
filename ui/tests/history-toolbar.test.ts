// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HistoryToolbar } from '../src/ui/history-toolbar';
import { Navbar } from '../src/ui/navbar';

// Undo and Redo lead the bar, so when they show decides where every other
// tool stands. A page that hosts the editor has them from the start, greyed
// until the editor answers; any other page has them only while a host is
// announced.

beforeAll(() => {
  (globalThis as any).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as any).requestAnimationFrame ??= (cb: () => void) => setTimeout(cb, 0);
  (globalThis as any).cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

afterEach(() => {
  document.body.innerHTML = '';
});

function mount(opts?: { editorExpected: boolean }) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const navbar = new Navbar(container);
  const onUndo = vi.fn();
  const onRedo = vi.fn();
  const toolbar = new HistoryToolbar(navbar, { onUndo, onRedo }, opts);
  const group = navbar.getGroup('history')!;
  const button = (name: string) => group.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
  return {
    toolbar, onUndo, onRedo, button,
    shown: () => !group.classList.contains('hidden'),
    greyed: () => ['Undo', 'Redo'].map((name) => button(name).disabled),
    tip: (name: string) => button(name).closest<HTMLElement>('[data-tip]')!.dataset.tip,
  };
}

describe('Undo and Redo on a page that hosts the editor', () => {
  it('are on the bar from the start, greyed, and work once the editor answers', () => {
    const { toolbar, onUndo, onRedo, button, shown, greyed, tip } = mount({ editorExpected: true });
    expect(shown()).toBe(true);
    expect(greyed()).toEqual([true, true]);
    // What the shortcuts bind to: a greyed button leaves Ctrl+Z to the browser, and its tooltip names no key.
    expect(toolbar.isAvailable).toBe(false);
    expect(tip('Undo')).toBe('Undo (not ready)');
    button('Undo').click();
    expect(onUndo).not.toHaveBeenCalled();

    toolbar.setAvailable(true);
    expect(shown()).toBe(true);
    expect(greyed()).toEqual([false, false]);
    expect(toolbar.isAvailable).toBe(true);
    expect(tip('Undo')).toMatch(/^Undo \(.*Z\)$/);
    button('Undo').click();
    button('Redo').click();
    expect(onUndo).toHaveBeenCalledOnce();
    expect(onRedo).toHaveBeenCalledOnce();
  });

  it('are greyed again, in their place, when the host is gone, and come back with the next one', () => {
    const { toolbar, shown, greyed } = mount({ editorExpected: true });
    toolbar.setAvailable(true);
    toolbar.setAvailable(false);
    expect(shown()).toBe(true);
    expect(greyed()).toEqual([true, true]);
    expect(toolbar.isAvailable).toBe(false);
    toolbar.setAvailable(true);
    expect(greyed()).toEqual([false, false]);
  });

  it('leave the bar when the editor cannot be loaded, unless another page hosts one', () => {
    const { toolbar, shown, greyed } = mount({ editorExpected: true });
    toolbar.editorFailed();
    expect(shown()).toBe(false);
    toolbar.setAvailable(true);
    expect(shown()).toBe(true);
    expect(greyed()).toEqual([false, false]);
    toolbar.setAvailable(false);
    expect(shown()).toBe(false);

    const hosted = mount({ editorExpected: true });
    hosted.toolbar.setAvailable(true);
    hosted.toolbar.editorFailed();
    expect(hosted.shown()).toBe(true);
  });
});

describe('Undo and Redo on a page without an editor of its own', () => {
  it('show only while a host is announced', () => {
    const { toolbar, shown, greyed } = mount();
    expect(shown()).toBe(false);
    toolbar.setAvailable(true);
    expect(shown()).toBe(true);
    expect(greyed()).toEqual([false, false]);
    toolbar.setAvailable(false);
    expect(shown()).toBe(false);
  });
});
